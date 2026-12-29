/** Canonical agreement metadata and byte-identical PDF originals. */
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { z } from 'zod'
import { reportSchema } from './agreement-context.ts'
import { agreementSearchTerms } from './agreement-search.ts'
import type { AgreementSearchLimits, AgreementSearchResult, AgreementTextSource } from './agreement-search.ts'
import type { AgreementReport } from './agreement-context.ts'
import { localPdfTextSchema } from './pdf-text-record.ts'
import type { LocalPdfText } from './pdf-text-record.ts'
import {
  agreementFileName, canonicalJsonFiles, ensureVault, findPartnershipFolder,
  partnerMetadataDirectory, renderAgreementExtraction, stableIdSuffix,
  VaultIndex, vaultPaths, writePrivateBytes, writePrivateJson,
} from './vault-storage.ts'

const agreementMetadata = z.object({
  id: z.uuid(), partnerId: z.string().min(1), name: z.string().min(1).max(200),
  createdAt: z.iso.datetime(), bytes: z.number().int().nonnegative(), report: reportSchema.nullable(),
  localText: localPdfTextSchema.nullable().default(null),
}).strict()
type AgreementMetadata = z.infer<typeof agreementMetadata>
type AgreementSummary = Omit<AgreementMetadata, 'partnerId' | 'report' | 'localText'> & { report?: AgreementReport }
type AgreementOriginal = Pick<AgreementMetadata, 'id' | 'name' | 'createdAt'> & { base64: string }

/** Decode and validate PDF upload bytes against the configured size limit.
 * @param base64 - Remote-transport PDF bytes.
 * @param maxBytes - Maximum decoded size.
 * @returns Decoded bytes of a canonical-base64 PDF.
 */
export function decodePdfUpload(base64: string, maxBytes: number): Buffer {
  if (base64.length > Math.ceil(maxBytes / 3) * 4) throw new Error(`PDF exceeds the configured upload limit of ${maxBytes} bytes.`)
  const bytes = Buffer.from(base64, 'base64')
  if (bytes.length > maxBytes) throw new Error(`PDF exceeds the configured upload limit of ${maxBytes} bytes.`)
  if (
    bytes.subarray(0, 5).toString() !== '%PDF-'
    || bytes.toString('base64') !== base64
  ) throw new Error('Choose a PDF original with valid base64 encoding.')
  return bytes
}

/** Page text the search index holds for one record: the retained local text, or the pages of a report saved before local text was retained.
 * @param item - Canonical agreement metadata.
 * @returns Indexed text source, or null when the record has no page text.
 */
function textSource(item: AgreementMetadata): AgreementTextSource | null {
  const base = { partnerId: item.partnerId, documentId: item.id, documentName: item.name }
  const { localText, report } = item
  if (localText) {
    return { ...base, originalDigest: localText.originalDigest, extractorVersion: localText.extractorVersion, pages: localText.pages }
  }
  if (report && report.pages.length > 0) return { ...base, originalDigest: null, extractorVersion: null, pages: report.pages }
  return null
}

/** Stores PDF bytes visibly and structured metadata under `.partnerds`. */
export class AgreementFiles {
  private readonly paths
  private readonly index
  /** @param root - Absolute Partnerds root.
   * @param maxBytes - Maximum decoded PDF upload size.
   * @param boundaryCharacters - Characters taken from each side of a page break for page-boundary search passages.
   */
  constructor(root: string, private readonly maxBytes: number, private readonly boundaryCharacters: number) {
    this.paths = vaultPaths(root); this.index = new VaultIndex(this.paths)
  }
  private metadataPath(partner: string, id: string): string {
    return join(partnerMetadataDirectory(this.paths.agreements, partner), `${z.uuid().parse(id)}.json`)
  }
  private async folder(partner: string): Promise<string> {
    const folder = await findPartnershipFolder(this.paths, partner)
    if (!folder) throw new Error('Partnership folder not found.')
    return folder
  }
  private async metadata(partner: string, id: string): Promise<AgreementMetadata> {
    const parsed = agreementMetadata.parse(JSON.parse(await readFile(this.metadataPath(partner, id), 'utf8')))
    if (parsed.partnerId !== partner) throw new Error('Agreement does not belong to this partnership.')
    return parsed
  }
  private async pdfPath(item: AgreementMetadata): Promise<string> { return join(await this.folder(item.partnerId), 'Agreements', agreementFileName(item.name, item.id, '.pdf')) }

  /** Validate canonical metadata and originals, regenerate reports, and reconcile the agreement rows and agreement text search rows. */
  async ready(): Promise<void> {
    await ensureVault(this.paths.root)
    const rows: { id: string; partnerId: string; name: string; path: string; json: string }[] = []
    const text: AgreementTextSource[] = []
    for (const file of await canonicalJsonFiles(this.paths.agreements)) {
      const item = agreementMetadata.parse(JSON.parse(file.json))
      if (file.partnerKey !== stableIdSuffix(item.partnerId)) {
        throw new Error('Agreement partnership path does not match its canonical record.')
      }
      const pdf = await this.pdfPath(item)
      const bytes = await readFile(pdf)
      if (bytes.length !== item.bytes || bytes.subarray(0, 5).toString() !== '%PDF-') throw new Error(`Agreement original is missing or changed: ${item.name}`)
      if (item.report) await renderAgreementExtraction(await this.folder(item.partnerId), item.name, item.id, item.report)
      rows.push({
        id: item.id, partnerId: item.partnerId, name: item.name,
        path: relative(this.paths.root, pdf), json: JSON.stringify(item),
      })
      const source = textSource(item)
      if (source) text.push(source)
    }
    await this.index.reconcileAgreements(rows, text, this.boundaryCharacters)
  }

  /** Read the persisted processing result, if one exists.
   * @param partner - Owning partnership id.
   * @param id - Agreement id.
   * @returns Validated processing result or null before processing.
   */
  async report(partner: string, id: string): Promise<AgreementReport | null> { return (await this.metadata(partner, id)).report }

  /** Read local page text independently of the latest model attempt.
   * @param partner - Owning partnership id.
   * @param id - Agreement id.
   * @returns Persisted local text, or null for an unprocessed or older record.
   */
  async localText(partner: string, id: string): Promise<LocalPdfText | null> {
    return (await this.metadata(partner, id)).localText
  }

  /** Persist local text before invoking a model; leave facts and original bytes unchanged.
   * @param partner - Owning partnership id.
   * @param id - Agreement id.
   * @param text - Local extraction with original identity and extractor version.
   */
  async saveLocalText(partner: string, id: string, text: LocalPdfText): Promise<void> {
    const current = await this.metadata(partner, id)
    await writePrivateJson(this.metadataPath(partner, id), { ...current, localText: localPdfTextSchema.parse(text) })
    await this.ready()
  }

  /** Save derived extraction data without altering the original PDF.
   * @param partner - Owning partnership id.
   * @param id - Agreement id.
   * @param report - Validated extraction or failure result.
   */
  async saveReport(partner: string, id: string, report: AgreementReport): Promise<void> {
    const current = await this.metadata(partner, id)
    const next = { ...current, report: reportSchema.parse(report) }
    await writePrivateJson(this.metadataPath(partner, id), next)
    await renderAgreementExtraction(await this.folder(partner), current.name, id, next.report)
    await this.ready()
  }

  /** List agreement metadata without transporting original bytes.
   * @param partner - Owning partnership id.
   * @returns Agreement summaries and any processing reports.
   */
  async list(partner: string): Promise<AgreementSummary[]> {
    await this.ready()
    const directory = partnerMetadataDirectory(this.paths.agreements, partner)
    const entries = await readdir(directory).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
      throw error
    })
    return Promise.all(entries.filter(entry => entry.endsWith('.json')).map(async (entry) => {
      const item = agreementMetadata.parse(JSON.parse(await readFile(join(directory, entry), 'utf8')))
      if (item.partnerId !== partner) throw new Error('Agreement does not belong to this partnership.')
      return { id: item.id, name: item.name, createdAt: item.createdAt, bytes: item.bytes, ...(item.report ? { report: item.report } : {}) }
    }))
  }

  /** Decode and persist a PDF original directly as bytes.
   * @param partner - Owning partnership id.
   * @param name - User-visible PDF name.
   * @param base64 - Remote-transport PDF bytes.
   * @param id - Optional caller-chosen UUID; must not already be stored for this partnership.
   * @returns Stored agreement summary.
   */
  async add(partner: string, name: string, base64: string, id?: string): Promise<AgreementSummary> {
    await ensureVault(this.paths.root)
    const folder = await this.folder(partner)
    const bytes = decodePdfUpload(base64, this.maxBytes)
    const agreementId = id === undefined ? randomUUID() : z.uuid().parse(id)
    if (id !== undefined && existsSync(this.metadataPath(partner, agreementId))) throw new Error('This agreement is already stored.')
    const item: AgreementMetadata = agreementMetadata.parse({
      id: agreementId, partnerId: partner, name,
      createdAt: new Date().toISOString(), bytes: bytes.length, report: null,
    })
    await writePrivateBytes(join(folder, 'Agreements', agreementFileName(name, item.id, '.pdf')), bytes)
    await writePrivateJson(this.metadataPath(partner, item.id), item)
    await this.ready()
    return { id: item.id, name: item.name, createdAt: item.createdAt, bytes: item.bytes }
  }

  /** Reconcile the index with the canonical agreement files, then rank one partnership's agreement passages for keyword search text.
   * @param partner - Owning partnership id; agreements of other partnerships are never returned.
   * @param query - Untrusted search text.
   * @param maxQueryCharacters - Longest accepted search text.
   * @param limits - Passage count and neighbouring-context size.
   * @returns Ranked passages cited by agreement and original page.
   */
  async search(partner: string, query: string, maxQueryCharacters: number, limits: AgreementSearchLimits): Promise<AgreementSearchResult> {
    const terms = agreementSearchTerms(query, maxQueryCharacters)
    await this.ready()
    return this.index.searchAgreements(partner, terms, limits)
  }

  /** Re-encode an original only at the Remote download/extraction boundary.
   * @param partner - Owning partnership id.
   * @param id - Agreement id.
   * @returns Original metadata and base64 bytes.
   */
  async read(partner: string, id: string): Promise<AgreementOriginal> {
    const item = await this.metadata(partner, id)
    const bytes = await readFile(await this.pdfPath(item))
    return { id: item.id, name: item.name, createdAt: item.createdAt, base64: bytes.toString('base64') }
  }
}
