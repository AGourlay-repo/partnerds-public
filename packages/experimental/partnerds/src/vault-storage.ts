/** Canonical Partnerds vault files, readable projections, and the rebuildable SQLite index. */
import { createHash, randomBytes } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { AGREEMENT_SEARCH_SCHEMA, searchAgreementText, syncAgreementText, verifyAgreementSearch } from './agreement-search.ts'
import type { AgreementSearchLimits, AgreementSearchResult, AgreementTextSource } from './agreement-search.ts'
import type { ConversationTurn } from './assistant-types.ts'
import type { Partnership } from './domain.ts'
import { meetingFileName, meetingMarkdown, partnershipMarkdown } from './readable-copies.ts'
import { emptyPortfolio, parsePortfolio, portfolioRevision, portfolioVersion } from './schema.ts'
import type { PortfolioDocument } from './schema.ts'

const FORMAT_VERSION = 1
const INDEX_VERSION = 2
const DIRECTORY_MODE = 0o700
const FILE_MODE = 0o600

/** Paths owned by one Partnerds data folder. */
export interface VaultPaths {
  root: string
  partnerships: string
  settings: string
  metadata: string
  chats: string
  agreements: string
  recovery: string
  index: string
  portfolio: string
  manifest: string
}

/** Storage isolation profile: `default` uses Documents/Partnerds; `public` isolates into Partnerds Public. */
export const STORAGE_SCOPES = ['default', 'public'] as const

/** One storage isolation profile. */
export type StorageScope = typeof STORAGE_SCOPES[number]

const FORBIDDEN_PUBLIC_SEGMENTS = [
  ['documents', 'partnerds'],
  ['partnerds preview'],
  ['partnerds data'],
] as const

function assertIsolatedPublicRoot(resolved: string): void {
  const segments = resolved.split(/[\\/]+/).filter(Boolean).map(segment => segment.toLowerCase())
  for (const forbidden of FORBIDDEN_PUBLIC_SEGMENTS) {
    for (let i = 0; i <= segments.length - forbidden.length; i++) {
      if (forbidden.every((part, offset) => segments[i + offset] === part)) {
        throw new Error('Public Partnerds storage cannot use everyday Partnerds Preview or Documents/Partnerds folders.')
      }
    }
  }
}

/** Resolve the isolated public-edition Partnerds portfolio root without touching everyday Partnerds folders.
 * @param override - Optional configured absolute root; rejected if it targets everyday Partnerds folders.
 * @param homeDirectory - Platform home used when neither `override` nor `PARTNERDS_PUBLIC_HOME` is set.
 * @param env - Environment variables checked for `PARTNERDS_PUBLIC_HOME`.
 * @param platform - Host platform used to choose the isolated Application Support / data directory.
 * @returns Absolute isolated Partnerds Public portfolio root.
 */
export function resolvePublicPartnerdsRoot(
  override?: string,
  homeDirectory = homedir(),
  env: Readonly<Record<string, string | undefined>> = process.env,
  platform: NodeJS.Platform = process.platform,
): string {
  if (override !== undefined) {
    const resolved = resolvePartnerdsRoot(override, homeDirectory)
    assertIsolatedPublicRoot(resolved)
    return resolved
  }
  const envHome = env.PARTNERDS_PUBLIC_HOME?.trim()
  if (envHome) {
    if (!isAbsolute(envHome)) throw new Error('PARTNERDS_PUBLIC_HOME must be an absolute path.')
    const resolved = resolvePartnerdsRoot(join(envHome, 'Portfolio'), homeDirectory)
    assertIsolatedPublicRoot(resolved)
    return resolved
  }
  const base = platform === 'darwin'
    ? join(homeDirectory, 'Library', 'Application Support', 'Partnerds Public')
    : platform === 'win32'
      ? join(homeDirectory, 'AppData', 'Roaming', 'Partnerds Public')
      : join(homeDirectory, '.local', 'share', 'partnerds-public')
  const resolved = resolvePartnerdsRoot(join(base, 'Portfolio'), homeDirectory)
  assertIsolatedPublicRoot(resolved)
  return resolved
}

/** Resolve the fresh-install default or a strict absolute override.
 * @param override - Optional configured absolute root.
 * @param homeDirectory - Platform home used for the default.
 * @returns Absolute Partnerds root.
 */
export function resolvePartnerdsRoot(override?: string, homeDirectory = homedir()): string {
  if (override !== undefined && (!override.trim() || !isAbsolute(override))) throw new Error('Partnerds dataDirectory must be a non-empty absolute path.')
  const root = resolve(override ?? join(homeDirectory, 'Documents', 'Partnerds'))
  if (root === dirname(root)) throw new Error('Partnerds dataDirectory must be a child folder.')
  return root
}

/** Resolve the fixed visible and private paths below a vault root.
 * @param root - Absolute Partnerds root.
 * @returns Fixed paths beneath the root.
 */
export function vaultPaths(root: string): VaultPaths {
  const resolved = resolvePartnerdsRoot(root)
  const metadata = join(resolved, '.partnerds')
  return { root: resolved, partnerships: join(resolved, 'Partnerships'), settings: join(resolved, 'Settings'), metadata, chats: join(metadata, 'chats'), agreements: join(metadata, 'agreements'), recovery: join(metadata, 'recovery'), index: join(metadata, 'index.db'), portfolio: join(metadata, 'portfolio.json'), manifest: join(metadata, 'manifest.json') }
}

/** Stable filesystem suffix derived from an opaque identifier.
 * @param id - Opaque record id.
 * @returns Twelve-character stable suffix.
 */
export function stableIdSuffix(id: string): string {
  if (!id || id.length > 500 || id.includes('\0')) throw new Error('Invalid Partnerds identifier.')
  return createHash('sha256').update(id).digest('hex').slice(0, 12)
}

/** Convert a label into a readable path segment.
 * @param value - User-visible label.
 * @param fallback - Safe value when the label becomes empty.
 * @returns Sanitized readable segment.
 */
export function safeVaultSegment(value: string, fallback: string): string {
  const segment = value.normalize('NFKD').replace(/[\u0000-\u001f<>:"/\\|?*]/g, '').replace(/^\.+|\.+$/g, '').trim().replace(/\s+/g, ' ').slice(0, 100)
  return segment || fallback
}

/** Readable partnership folder name with a stable identity suffix.
 * @param partner - Partnership identity and label.
 * @returns Folder name.
 */
export function partnershipFolderName(partner: Pick<Partnership, 'name' | 'id'>): string { return `${safeVaultSegment(partner.name, 'Partnership')}--${stableIdSuffix(partner.id)}` }
/** Readable chat projection name with a stable identity suffix.
 * @param title - Chat title.
 * @param id - Chat id.
 * @returns Markdown filename.
 */
export function chatFileName(title: string, id: string): string { return `${safeVaultSegment(title, 'New conversation')}--${stableIdSuffix(id)}.md` }
/** Readable agreement file name with a stable identity suffix.
 * @param name - Original agreement name.
 * @param id - Agreement id.
 * @param extension - Projection extension.
 * @returns Agreement filename.
 */
export function agreementFileName(name: string, id: string, extension: string): string { return `${safeVaultSegment(name.replace(/\.[^.]+$/, ''), 'Agreement')}--${stableIdSuffix(id)}${extension}` }
/** Canonical metadata directory for one opaque partnership id.
 * @param base - Canonical record root.
 * @param partnerId - Partnership id.
 * @returns Stable private directory.
 */
export function partnerMetadataDirectory(base: string, partnerId: string): string { return join(base, stableIdSuffix(partnerId)) }

async function ownerDirectory(path: string): Promise<void> { await mkdir(path, { recursive: true, mode: DIRECTORY_MODE }) }
async function readBytes(path: string): Promise<Buffer | null> {
  try { return await readFile(path) } catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error }
}
async function readText(path: string): Promise<string | null> { return (await readBytes(path))?.toString('utf8') ?? null }

async function requireBytes(path: string): Promise<Buffer> {
  const value = await readBytes(path)
  if (value === null) throw new Error(`Required Partnerds file is missing: ${basename(path)}`)
  return value
}
async function requireText(path: string): Promise<string> { return (await requireBytes(path)).toString('utf8') }

/** Atomically replace private JSON.
 * @param path - Canonical file path.
 * @param value - Complete JSON value.
 */
export async function writePrivateJson(path: string, value: unknown): Promise<void> { await writeFileAtomic(path, JSON.stringify(value, null, 2) + '\n', { mode: FILE_MODE, dirMode: DIRECTORY_MODE }) }

/** Atomically replace private binary content.
 * @param path - Canonical binary path.
 * @param content - Complete bytes.
 */
export async function writePrivateBytes(path: string, content: Buffer): Promise<void> {
  await ownerDirectory(dirname(path))
  const temporary = `${path}.${randomBytes(6).toString('hex')}.tmp`
  try { await writeFile(temporary, content, { mode: FILE_MODE, flag: 'wx' }); await rename(temporary, path) } catch (error) { await rm(temporary, { force: true }); throw error }
}

/** Reject traversal and symbolic links below the configured data folder.
 * @param paths - Configured vault paths.
 * @param candidate - Proposed managed path.
 * @returns Resolved safe path.
 */
export async function assertSafeVaultPath(paths: VaultPaths, candidate: string): Promise<string> {
  const actual = resolve(candidate)
  const rel = relative(paths.root, actual)
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error('Path is outside the Partnerds data folder.')
  const parts = rel ? rel.split(/[\\/]/) : []
  let cursor = paths.root
  for (const part of parts) {
    cursor = join(cursor, part)
    try { if ((await lstat(cursor)).isSymbolicLink()) throw new Error('Partnerds refuses symbolic links inside its data folder.') } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; break }
  }
  return actual
}

/** Create the fresh-install structure without replacing existing canonical files.
 * @param root - Absolute Partnerds root.
 * @returns Initialized paths.
 */
export async function ensureVault(root: string): Promise<VaultPaths> {
  const paths = vaultPaths(root)
  try { if ((await lstat(paths.root)).isSymbolicLink()) throw new Error('Partnerds dataDirectory cannot be a symbolic link.') } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
  await Promise.all([
    ownerDirectory(paths.partnerships), ownerDirectory(paths.settings), ownerDirectory(paths.metadata),
    ownerDirectory(paths.chats), ownerDirectory(paths.agreements), ownerDirectory(paths.recovery),
  ])
  if (await readText(paths.manifest) === null) await writePrivateJson(paths.manifest, { version: FORMAT_VERSION, product: 'Partnerds', createdAt: new Date().toISOString() })
  if (await readText(paths.portfolio) === null) await writePrivateJson(paths.portfolio, emptyPortfolio())
  return paths
}

/** Derived SQLite lookup rebuilt from canonical files whenever needed. */
export class VaultIndex {
  private db: DatabaseSync | undefined
  constructor(readonly paths: VaultPaths) {}
  private create(): DatabaseSync {
    const db = new DatabaseSync(this.paths.index)
    db.exec(`PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA user_version = ${INDEX_VERSION}; CREATE TABLE IF NOT EXISTS partnerships (id TEXT PRIMARY KEY, name TEXT NOT NULL, folder TEXT NOT NULL, json TEXT NOT NULL) STRICT; CREATE TABLE IF NOT EXISTS chats (id TEXT NOT NULL, partnership_id TEXT NOT NULL, title TEXT NOT NULL, path TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (partnership_id, id)) STRICT; CREATE TABLE IF NOT EXISTS agreements (id TEXT NOT NULL, partnership_id TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (partnership_id, id)) STRICT;${AGREEMENT_SEARCH_SCHEMA}`)
    return db
  }
  private verify(db: DatabaseSync): void {
    const result = db.prepare('PRAGMA integrity_check').get() as { integrity_check?: string }
    if (result.integrity_check !== 'ok') throw new Error('Partnerds index integrity check failed.')
    const version = (db.prepare('PRAGMA user_version').get() as { user_version?: number }).user_version
    if (version !== INDEX_VERSION) throw new Error('Unsupported Partnerds index schema.')
    verifyAgreementSearch(db)
  }
  /** Open a healthy index of the current schema version. Move a corrupt index, or one written by another schema version, and its
   * write-ahead log files to `.partnerds/recovery/` and create an empty one; the next reconciliation refills it from canonical files. */
  async ready(): Promise<void> {
    if (this.db) return
    await ownerDirectory(this.paths.metadata)
    try { await lstat(this.paths.index) } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      this.db = this.create()
      return
    }
    let db: DatabaseSync | undefined
    try { db = new DatabaseSync(this.paths.index); this.verify(db); this.db = db } catch {
      db?.close()
      this.db = undefined
      await ownerDirectory(this.paths.recovery)
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      for (const suffix of ['', '-wal', '-shm']) {
        try { await rename(this.paths.index + suffix, join(this.paths.recovery, `index.db${suffix}.corrupt-${stamp}`)) } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
      }
      this.db = this.create()
    }
  }
  private database(): DatabaseSync { if (!this.db) throw new Error('Partnerds index is not ready.'); return this.db }
  /** Replace partnership rows from the canonical portfolio.
   * @param partners - Canonical partner records.
   * @param folderFor - Relative readable folder resolver.
   */
  async reconcilePartners(partners: readonly Partnership[], folderFor: (partner: Partnership) => string): Promise<void> {
    await this.ready(); const db = this.database(); db.exec('BEGIN IMMEDIATE')
    try { db.exec('DELETE FROM partnerships'); const insert = db.prepare('INSERT INTO partnerships (id, name, folder, json) VALUES (?, ?, ?, ?)'); for (const partner of partners) insert.run(partner.id, partner.name, folderFor(partner), JSON.stringify(partner)); db.exec('COMMIT') } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  /** Replace all chat rows from canonical chat JSON files.
   * @param rows - Canonical chat projections.
   */
  async reconcileChats(rows: readonly { id: string; partnerId: string; title: string; path: string; json: string }[]): Promise<void> {
    await this.ready(); const db = this.database(); db.exec('BEGIN IMMEDIATE')
    try { db.exec('DELETE FROM chats'); const insert = db.prepare('INSERT INTO chats (id, partnership_id, title, path, json) VALUES (?, ?, ?, ?, ?)'); for (const row of rows) insert.run(row.id, row.partnerId, row.title, row.path, row.json); db.exec('COMMIT') } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  /** Replace all agreement rows and synchronize the agreement text search rows from canonical agreement JSON files in one transaction.
   * @param rows - Canonical agreement projections.
   * @param text - Page text of every canonical agreement that has any.
   * @param boundaryCharacters - Characters taken from each side of a page break for page-boundary passages.
   */
  async reconcileAgreements(
    rows: readonly { id: string; partnerId: string; name: string; path: string; json: string }[],
    text: readonly AgreementTextSource[], boundaryCharacters: number,
  ): Promise<void> {
    await this.ready(); const db = this.database(); db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('DELETE FROM agreements'); const insert = db.prepare('INSERT INTO agreements (id, partnership_id, name, path, json) VALUES (?, ?, ?, ?, ?)'); for (const row of rows) insert.run(row.id, row.partnerId, row.name, row.path, row.json)
      syncAgreementText(db, text, boundaryCharacters)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  /** Rank one partnership's agreement passages.
   * @param partnerId - Partnership whose agreements are searched.
   * @param terms - Words from `agreementSearchTerms`.
   * @param limits - Passage count and neighbouring-context size.
   * @returns Ranked passages with citations.
   */
  async searchAgreements(partnerId: string, terms: readonly string[], limits: AgreementSearchLimits): Promise<AgreementSearchResult> {
    await this.ready()
    return searchAgreementText(this.database(), partnerId, terms, limits)
  }
  /** Close this index handle. */
  close(): void { this.db?.close(); this.db = undefined }
}

/** Find an existing readable folder by stable id suffix.
 * @param paths - Configured vault paths.
 * @param partnerId - Partnership id.
 * @returns Existing folder or null.
 */
export async function findPartnershipFolder(paths: VaultPaths, partnerId: string): Promise<string | null> {
  const suffix = `--${stableIdSuffix(partnerId)}`
  const entries = await readdir(paths.partnerships).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
    throw error
  })
  const entry = entries.find(name => name.endsWith(suffix))
  return entry ? join(paths.partnerships, entry) : null
}

/** Render a partnership summary and its meeting copies from canonical data.
 * @param paths - Configured vault paths used to reject symbolic links and traversal.
 * @param folder - Readable partner folder.
 * @param partner - Canonical partner record.
 */
export async function renderPartnership(paths: VaultPaths, folder: string, partner: Partnership): Promise<void> {
  await ownerDirectory(folder); await ownerDirectory(join(folder, 'Chats')); await ownerDirectory(join(folder, 'Agreements'))
  await writeFileAtomic(join(folder, 'Partnership.md'), partnershipMarkdown(partner), { mode: FILE_MODE, dirMode: DIRECTORY_MODE })
  await renderMeetings(paths, folder, partner)
}

/** Matches the name of a Partnerds-owned meeting copy: any readable prefix, then `--` and the twelve-hex suffix. */
const OWNED_MEETING_FILE = /--([0-9a-f]{12})\.md$/

/** Write one Markdown file per meeting, then delete owned copies of removed or renamed meetings.
 * Files that do not end with `--<12 lowercase hex>.md` are never touched.
 * @param paths - Configured vault paths used to reject symbolic links and traversal.
 * @param folder - Readable partner folder.
 * @param partner - Canonical partner record.
 */
export async function renderMeetings(paths: VaultPaths, folder: string, partner: Partnership): Promise<void> {
  const directory = join(folder, 'Meetings')
  await assertSafeVaultPath(paths, directory)
  await ownerDirectory(directory)
  const desired = new Map<string, string>()
  for (const meeting of partner.meetings) {
    const path = await assertSafeVaultPath(paths, join(directory, meetingFileName(meeting)))
    desired.set(stableIdSuffix(meeting.id), path)
    await writeFileAtomic(path, meetingMarkdown(partner, meeting), { mode: FILE_MODE, dirMode: DIRECTORY_MODE })
  }
  for (const entry of await readdir(directory)) {
    const suffix = OWNED_MEETING_FILE.exec(entry)?.[1]
    const previous = join(directory, entry)
    if (suffix !== undefined && desired.get(suffix) !== previous) {
      await assertSafeVaultPath(paths, previous)
      await rm(previous, { force: true })
    }
  }
}

/** Ensure the readable folder follows partner renames while retaining nested files.
 * @param paths - Configured vault paths.
 * @param partner - Canonical partner record.
 * @returns Readable partner folder.
 */
export async function ensurePartnershipFolder(paths: VaultPaths, partner: Partnership): Promise<string> {
  const current = await findPartnershipFolder(paths, partner.id)
  const desired = join(paths.partnerships, partnershipFolderName(partner))
  await assertSafeVaultPath(paths, desired)
  if (current && current !== desired) await rename(current, desired)
  await renderPartnership(paths, desired, partner)
  return desired
}

/** Write the current transcript before removing its other title or archive-location projections.
 * @param paths - Configured vault paths used to reject symbolic links and traversal.
 * @param folder - Readable partner folder.
 * @param id - Chat id.
 * @param title - Current chat title.
 * @param turns - Canonical completed turns.
 * @param archived - Whether to place the transcript in Archived chats rather than Chats.
 * @returns Markdown path.
 */
export async function renderChat(
  paths: VaultPaths, folder: string, id: string, title: string,
  turns: readonly ConversationTurn[], archived: boolean,
): Promise<string> {
  const directories = [join(folder, 'Chats'), join(folder, 'Archived chats')]
  for (const directory of directories) await assertSafeVaultPath(paths, directory)
  const directory = join(folder, archived ? 'Archived chats' : 'Chats')
  await ownerDirectory(directory)
  const suffix = `--${stableIdSuffix(id)}.md`
  const desired = await assertSafeVaultPath(paths, join(directory, chatFileName(title, id)))
  const body = `# ${title || 'New conversation'}\n\n${turns.map(turn => `## User\n\n${turn.prompt}\n\n## Partnerds\n\n${turn.answer}\n\n_Metadata: ${turn.provider}/${turn.model}${turn.task === undefined ? '' : ` (${turn.task})`} at ${turn.createdAt}_`).join('\n\n')}\n`
  await writeFileAtomic(desired, body, { mode: FILE_MODE, dirMode: DIRECTORY_MODE })
  for (const source of directories) {
    const entries = await readdir(source).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
      throw error
    })
    for (const entry of entries) {
      const previous = join(source, entry)
      if (entry.endsWith(suffix) && previous !== desired) {
        await assertSafeVaultPath(paths, previous)
        await rm(previous, { force: true })
      }
    }
  }
  return desired
}

/** Render agreement extraction details beside the canonical PDF.
 * @param folder - Readable partner folder.
 * @param name - Original agreement name.
 * @param id - Agreement id.
 * @param report - Canonical processing report.
 * @returns Markdown path.
 */
export async function renderAgreementExtraction(folder: string, name: string, id: string, report: unknown): Promise<string> {
  const directory = join(folder, 'Agreements'); await ownerDirectory(directory)
  const suffix = `--${stableIdSuffix(id)}.extraction.md`; const desired = join(directory, agreementFileName(name, id, '.extraction.md'))
  for (const entry of await readdir(directory)) {
    if (entry.endsWith(suffix) && join(directory, entry) !== desired) {
      await rm(join(directory, entry), { force: true })
    }
  }
  await writeFileAtomic(desired, `# ${name}\n\n## Extraction record\n\n\`\`\`json\n${JSON.stringify(report, null, 2)}\n\`\`\`\n`, { mode: FILE_MODE, dirMode: DIRECTORY_MODE }); return desired
}

/** Canonical portfolio store with readable projections and a derived index. */
export class VaultPortfolioFile {
  /** Fixed paths for this vault. */
  readonly paths: VaultPaths
  /** Derived index handle for this vault. */
  readonly index: VaultIndex
  /** Revision whose readable copies and index rows were last written by this instance; -1 before the first projection. */
  private projectedRevision = -1
  constructor(root: string) { this.paths = vaultPaths(root); this.index = new VaultIndex(this.paths) }
  /** Initialize storage, upgrade a stored version 2 document once, project the stored document under the writer lock,
   * and fail if the canonical document is malformed. An orphaned writer lock makes this wait and then fail until it is removed. */
  async ready(): Promise<void> {
    await ensureVault(this.paths.root)
    await this.upgradeStored()
    await this.projectStored()
  }
  /** Read the stored document and project it while holding the writer lock, so no other projection or save overlaps this one.
   * @returns The one document that was read, projected unless an earlier caller already projected its revision. */
  private projectStored(): Promise<PortfolioDocument> {
    return withFileLock(this.paths.portfolio, async () => {
      const document = parsePortfolio(await requireText(this.paths.portfolio))
      if (document.revision !== this.projectedRevision) await this.project(document)
      return document
    })
  }
  /** Upgrade a stored version 2 document once; a version 3 file takes no lock here. */
  private async upgradeStored(): Promise<void> {
    if (portfolioVersion(await requireText(this.paths.portfolio)) !== 2) return
    await withFileLock(this.paths.portfolio, () => this.upgradeLocked())
  }
  /** Rewrite a valid stored version 2 document as version 3 after copying its exact bytes to recovery. The caller holds the writer lock. */
  private async upgradeLocked(): Promise<void> {
    const bytes = await requireBytes(this.paths.portfolio)
    const raw = bytes.toString('utf8')
    if (portfolioVersion(raw) !== 2) return
    const upgraded = parsePortfolio(raw)
    const backup = join(this.paths.recovery, `portfolio.v2-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
    await writePrivateBytes(backup, bytes)
    await writePrivateJson(this.paths.portfolio, upgraded)
  }
  /** Read the stored portfolio. The result comes from one read of `portfolio.json`: when that revision has not been projected yet
   * (startup, or a change by another program), the document is read again and projected under the writer lock,
   * and the result is the document that was projected, so its revision and partners always belong together.
   * @returns Validated portfolio.
   */
  async read(): Promise<PortfolioDocument> {
    await ensureVault(this.paths.root)
    await this.upgradeStored()
    const document = parsePortfolio(await requireText(this.paths.portfolio))
    return document.revision === this.projectedRevision ? document : this.projectStored()
  }
  /** Commit one validated portfolio after a revision conflict check.
   * @param revision - Last observed canonical revision.
   * @param json - Complete proposed portfolio JSON.
   * @returns Committed portfolio with its next revision.
   */
  async write(revision: number, json: string): Promise<PortfolioDocument> {
    const proposed = parsePortfolio(json)
    await ensureVault(this.paths.root)
    return withFileLock(this.paths.portfolio, async () => {
      await this.upgradeLocked()
      const current = parsePortfolio(await requireText(this.paths.portfolio))
      if (revision !== current.revision || proposed.revision !== revision) {
        throw new Error('Portfolio changed. Reload before saving again.')
      }
      const next: PortfolioDocument = { ...proposed, revision: revision + 1 }
      await writePrivateJson(this.paths.portfolio, next)
      await this.project(next)
      return next
    })
  }
  /** Change the stored portfolio under the writer lock, starting from whatever revision is stored, so it never conflicts with a save.
   * @param change - Returns the changed document, or null to write nothing; it must not keep the document it receives.
   * @returns The committed document with its next revision, or null when `change` wrote nothing.
   */
  async modify(change: (current: PortfolioDocument) => PortfolioDocument | null): Promise<PortfolioDocument | null> {
    await ensureVault(this.paths.root)
    return withFileLock(this.paths.portfolio, async () => {
      await this.upgradeLocked()
      const current = parsePortfolio(await requireText(this.paths.portfolio))
      const changed = change(current)
      if (changed === null) return null
      const next: PortfolioDocument = { ...parsePortfolio(JSON.stringify(changed)), revision: current.revision + 1 }
      await writePrivateJson(this.paths.portfolio, next)
      await this.project(next)
      return next
    })
  }
  /** Read the revision stored in `portfolio.json` without taking the writer lock.
   * Writers commit by atomic rename, so the file read is always one complete revision.
   * @returns Stored revision; a missing, unreadable, or revision-less file throws.
   */
  async storedRevision(): Promise<number> { return portfolioRevision(await requireText(this.paths.portfolio)) }
  /** Rebuild readable copies and index rows when another program stored a revision newer than the last one projected here.
   * The comparison repeats under the writer lock, so concurrent callers and this instance's own saves project each revision once.
   * @returns Whether a projection ran.
   */
  async refreshProjection(): Promise<boolean> {
    if (await this.storedRevision() <= this.projectedRevision) return false
    return withFileLock(this.paths.portfolio, async () => {
      const document = parsePortfolio(await requireText(this.paths.portfolio))
      if (document.revision <= this.projectedRevision) return false
      await this.project(document)
      return true
    })
  }
  private async project(document: PortfolioDocument): Promise<void> {
    for (const partner of document.partners) await ensurePartnershipFolder(this.paths, partner)
    await writePrivateJson(join(this.paths.settings, 'dashboard.json'), {
      view: document.view,
      dashboardVersions: document.dashboardVersions,
      partnerDashboards: document.partnerDashboards,
    })
    await this.index.ready()
    await this.index.reconcilePartners(document.partners, partner => relative(
      this.paths.root, join(this.paths.partnerships, partnershipFolderName(partner)),
    ))
    this.projectedRevision = document.revision
  }
}

/** Read every JSON file directly below stable partner metadata directories.
 * @param base - Canonical record root.
 * @returns Canonical JSON files and stable partner keys.
 */
export async function canonicalJsonFiles(base: string): Promise<{ partnerKey: string; path: string; json: string }[]> {
  const rows: { partnerKey: string; path: string; json: string }[] = []
  for (const partnerKey of await readdir(base).catch((error: unknown) => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
    throw error
  })) {
    const directory = join(base, partnerKey); if (!(await lstat(directory)).isDirectory()) continue
    for (const entry of await readdir(directory)) if (entry.endsWith('.json')) { const path = join(directory, entry); rows.push({ partnerKey, path, json: await readFile(path, 'utf8') }) }
  }
  return rows
}

/** Return a compact display-only path for Host storage information.
 * @param root - Absolute Partnerds root.
 * @returns Parent and folder display path.
 */
export function storageDisplayName(root: string): string { return `${basename(dirname(root))}/${basename(root)}` }
