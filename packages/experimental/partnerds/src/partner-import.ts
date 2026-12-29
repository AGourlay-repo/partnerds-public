/** Local, zero-AI CSV and Markdown partner importer with sample templates. */
import {
  ANNUAL_VALUE_MAX,
  PARTNER_GROUP_MAX,
  TEAMMATE_EMAIL,
  WORKING_GROUP_TEXT_MAX,
  createPartnership,
  parseAnnualValue,
  websiteUrl,
} from './domain.ts'
import type { CalendarDate, Partnership, PartnershipId, Stage } from './domain.ts'
import { PARTNERSHIP_NAME_MAX } from './schema.ts'

/** Supported local import file formats. */
export type ImportFormat = 'csv' | 'markdown'

/** Per-partner warning codes surfaced in the import preview before confirmation. */
export type ImportWarningCode =
  | 'invalid-website'
  | 'invalid-annual-value'
  | 'invalid-stage'
  | 'invalid-contact-email'
  | 'name-truncated'
  | 'group-truncated'
  | 'duplicate-in-file'
  | 'duplicate-in-portfolio'

/** One parsed primary contact extracted from a CSV row or Markdown section. */
export interface ParsedImportContact {
  name: string
  role: string | null
  email: string | null
}

/** One reviewable partner row parsed locally from CSV or Markdown. */
export interface ParsedPartnerImport {
  sourceLine: number
  name: string
  website: string | null
  annualValue: number | null
  stage: Stage
  group: string | null
  contact: ParsedImportContact | null
  notes: string
  warnings: readonly ImportWarningCode[]
}

/** Result of parsing one CSV or Markdown import document. */
export interface PartnerImportResult {
  format: ImportFormat
  partners: readonly ParsedPartnerImport[]
  skippedRows: number
}

/** Options controlling format detection and duplicate warnings. */
export interface ParsePartnerImportOptions {
  /** Optional filename used to disambiguate CSV vs Markdown. */
  fileName?: string
  /** Existing partner names in the active portfolio for case-insensitive duplicate badges. */
  existingNames?: readonly string[]
}

/** Downloadable fictional CSV template showing every supported column. */
export const SAMPLE_CSV_TEMPLATE = [
  'Name,Website,Annual Value,Status,Tier,Primary Contact,Contact Role,Contact Email,Notes',
  'Pinecone Outdoor Gear,https://pinecone.example,$45000,Active,Strategic,Maya Chen,VP Partnerships,maya@pinecone.example,Co-branded spring campaign and quarterly retail drops.',
  'Brightside Roasters,brightside.example,$18500,Renewal,Hospitality,Liam Brooks,Brand Director,liam@brightside.example,Annual café supply and event sponsorship up for renewal.',
  'Redwood Trail Co.,https://redwoodtrail.example,$12000,Prospect,Outdoor,Sofia Patel,Marketing Lead,sofia@redwoodtrail.example,Initial intro call completed; preparing pilot proposal.',
].join('\n') + '\n'

/** Downloadable fictional Markdown template demonstrating heading-and-bullet import syntax. */
export const SAMPLE_MARKDOWN_TEMPLATE = `# Partnerds Import Template

## Pinecone Outdoor Gear
- **Website:** https://pinecone.example
- **Annual Value:** $45,000
- **Status:** Active
- **Tier:** Strategic
- **Primary Contact:** Maya Chen (VP Partnerships) <maya@pinecone.example>
- **Notes:** Co-branded spring campaign and quarterly retail drops.

## Brightside Roasters
- **Website:** brightside.example
- **Annual Value:** $18,500
- **Status:** Renewal
- **Tier:** Hospitality
- **Primary Contact:** Liam Brooks (Brand Director) <liam@brightside.example>
- **Notes:** Annual café supply and event sponsorship up for renewal.

## Redwood Trail Co.
- **Website:** https://redwoodtrail.example
- **Annual Value:** $12,000
- **Status:** Prospect
- **Tier:** Outdoor
- **Primary Contact:** Sofia Patel (Marketing Lead) <sofia@redwoodtrail.example>
- **Notes:** Initial intro call completed; preparing pilot proposal.
`

const SUMMARY_MAX = 20000

type FieldKey =
  | 'name'
  | 'website'
  | 'annualValue'
  | 'stage'
  | 'group'
  | 'contactName'
  | 'contactRole'
  | 'contactEmail'
  | 'notes'

const HEADER_ALIASES: Readonly<Record<string, FieldKey>> = {
  name: 'name',
  partner: 'name',
  partnername: 'name',
  partnership: 'name',
  partnershipname: 'name',
  company: 'name',
  companyname: 'name',
  organization: 'name',
  organisation: 'name',
  organizationname: 'name',
  brand: 'name',
  website: 'website',
  url: 'website',
  web: 'website',
  site: 'website',
  domain: 'website',
  homepage: 'website',
  annualvalue: 'annualValue',
  value: 'annualValue',
  revenue: 'annualValue',
  arr: 'annualValue',
  amount: 'annualValue',
  yearlyvalue: 'annualValue',
  annualamount: 'annualValue',
  dealvalue: 'annualValue',
  contractvalue: 'annualValue',
  stage: 'stage',
  status: 'stage',
  lifecycle: 'stage',
  pipeline: 'stage',
  state: 'stage',
  tier: 'group',
  group: 'group',
  category: 'group',
  segment: 'group',
  type: 'group',
  primarycontact: 'contactName',
  contact: 'contactName',
  contactname: 'contactName',
  person: 'contactName',
  pointofcontact: 'contactName',
  poc: 'contactName',
  leadcontact: 'contactName',
  contactrole: 'contactRole',
  role: 'contactRole',
  title: 'contactRole',
  contacttitle: 'contactRole',
  contactemail: 'contactEmail',
  email: 'contactEmail',
  primaryemail: 'contactEmail',
  notes: 'notes',
  note: 'notes',
  summary: 'notes',
  description: 'notes',
  context: 'notes',
  overview: 'notes',
  details: 'notes',
}

function normalizeHeader(raw: string): FieldKey | null {
  const key = raw.trim().toLowerCase().replace(/[^a-z0-9]/g, '')
  return HEADER_ALIASES[key] ?? null
}

function stripBom(input: string): string {
  return input.startsWith('\uFEFF') ? input.slice(1) : input
}

/** Detect whether an uploaded file or text snippet should be parsed as CSV or Markdown.
 * @param fileName - Optional original file name.
 * @param content - Raw UTF-8 text content.
 * @returns Detected import format.
 */
export function detectImportFormat(fileName: string, content: string): ImportFormat {
  const lower = fileName.trim().toLowerCase()
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'markdown'
  if (lower.endsWith('.csv')) return 'csv'
  const clean = stripBom(content).trim()
  if (/^#{1,6}\s+\S/m.test(clean)) return 'markdown'
  if (/^\|.+\|\s*\n\|[\s:|-]+\|/m.test(clean)) return 'markdown'
  return 'csv'
}

interface CsvRecord {
  line: number
  fields: string[]
}

/** RFC-4180 CSV tokenizer preserving quoted commas, escaped quotes, and multiline fields. */
function parseCsvRecords(input: string): CsvRecord[] {
  const records: CsvRecord[] = []
  let fields: string[] = []
  let current = ''
  let inQuotes = false
  let line = 1
  let recordStartLine = 1

  const flushRecord = (): void => {
    fields.push(current)
    if (fields.some(cell => cell.trim() !== '')) {
      records.push({ line: recordStartLine, fields })
    }
    fields = []
    current = ''
  }

  for (let i = 0; i < input.length; i++) {
    const ch = input[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          current += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        if (ch === '\n') line++
        current += ch
      }
      continue
    }
    if (ch === '"' && current.trim() === '') {
      inQuotes = true
      current = ''
      continue
    }
    if (ch === ',') {
      fields.push(current)
      current = ''
      continue
    }
    if (ch === '\r') {
      if (input[i + 1] === '\n') i++
      flushRecord()
      line++
      recordStartLine = line
      continue
    }
    if (ch === '\n') {
      flushRecord()
      line++
      recordStartLine = line
      continue
    }
    if (fields.length === 0 && current === '') recordStartLine = line
    current += ch
  }
  if (fields.length > 0 || current.trim() !== '') {
    flushRecord()
  }
  return records
}

function parseStage(raw: string): { stage: Stage; warned: boolean } {
  const normalized = raw.trim().toLowerCase().replace(/[\s_-]+/g, ' ')
  if (!normalized) return { stage: 'prospect', warned: false }
  if (['active', 'current', 'live', 'signed', 'partner', 'confirmed'].includes(normalized)) {
    return { stage: 'active', warned: false }
  }
  if (['renewal', 'renewing', 'renew', 'up for renewal'].includes(normalized)) {
    return { stage: 'renewal', warned: false }
  }
  if (['closed', 'churned', 'ended', 'inactive', 'past', 'archived', 'lost', 'completed'].includes(normalized)) {
    return { stage: 'closed', warned: false }
  }
  if (['prospect', 'lead', 'pipeline', 'new', 'pending', 'outreach', 'discovery', 'qualified'].includes(normalized)) {
    return { stage: 'prospect', warned: false }
  }
  return { stage: 'prospect', warned: true }
}

function parseImportedWebsite(raw: string): { website: string | null; warned: boolean } {
  const trimmed = raw.trim()
  if (!trimmed) return { website: null, warned: false }
  const upgraded = /^http:\/\//i.test(trimmed) ? `https://${trimmed.slice(7)}` : trimmed
  try {
    return { website: websiteUrl(upgraded), warned: false }
  } catch {
    return { website: null, warned: true }
  }
}

function parseImportedAnnualValue(raw: string): { value: number | null; warned: boolean } {
  const trimmed = raw.trim()
  if (!trimmed || trimmed === '-' || /^n\/?a$/i.test(trimmed)) return { value: null, warned: false }
  // Strip common suffixes like "/yr", "/year", "per year", "USD", "CAD".
  const cleaned = trimmed
    .replace(/\s*(?:\/?\s*(?:yr|year|annually|per year)|usd|cad)\b/gi, '')
    .trim()
  const shorthand = /^(?:(?:CA|US)\$|\$)?\s*(\d+(?:\.\d+)?)\s*([km])$/i.exec(cleaned)
  if (shorthand) {
    const base = Number(shorthand[1])
    const factor = shorthand[2]!.toLowerCase() === 'm' ? 1_000_000 : 1_000
    const scaled = Math.round(base * factor * 100) / 100
    if (Number.isFinite(scaled) && scaled >= 0 && scaled <= ANNUAL_VALUE_MAX) {
      return { value: scaled, warned: false }
    }
    return { value: null, warned: true }
  }
  try {
    return { value: parseAnnualValue(cleaned), warned: false }
  } catch {
    return { value: null, warned: true }
  }
}

function clampText(value: string, max: number): string {
  const trimmed = value.trim()
  return trimmed.length <= max ? trimmed : trimmed.slice(0, max).trim()
}

function parseImportedContact(
  rawName: string,
  rawRole: string,
  rawEmail: string,
): { contact: ParsedImportContact | null; invalidEmail: boolean } {
  let namePart = rawName.trim()
  let rolePart = rawRole.trim()
  let emailPart = rawEmail.trim()

  // Extract inline angle-bracket email such as "Maya Chen (VP Partnerships) <maya@example.com>".
  const angleEmail = /<([^<>@\s]+@[^<>@\s]+)>/.exec(namePart)
  if (angleEmail) {
    if (!emailPart) emailPart = angleEmail[1]!.trim()
    namePart = namePart.replace(angleEmail[0], '').trim()
  }

  // Extract inline parenthetical role such as "Maya Chen (VP Partnerships)".
  const parenRole = /\(([^()]+)\)/.exec(namePart)
  if (parenRole) {
    if (!rolePart) rolePart = parenRole[1]!.trim()
    namePart = namePart.replace(parenRole[0], '').trim()
  }

  // Extract inline email separated by dash, comma, or whitespace when no dedicated column was supplied.
  if (!emailPart) {
    const bareEmail = /\b([^\s,;()<>]+@[^\s,;()<>]+\.[^\s,;()<>]+)\b/.exec(namePart)
    if (bareEmail) {
      emailPart = bareEmail[1]!.trim()
      namePart = namePart.replace(bareEmail[0], '').replace(/[\s,\-|–—]+$/, '').trim()
    }
  }

  // Support "Maya Chen - VP Partnerships" or "Maya Chen, VP Partnerships" when role column is empty.
  if (!rolePart && /\s+[–—-]\s+/.test(namePart)) {
    const [first, ...rest] = namePart.split(/\s+[–—-]\s+/)
    namePart = (first ?? '').trim()
    rolePart = rest.join(' - ').trim()
  } else if (!rolePart && namePart.includes(',')) {
    const [first, ...rest] = namePart.split(',')
    namePart = (first ?? '').trim()
    rolePart = rest.join(', ').trim()
  }

  namePart = clampText(namePart, WORKING_GROUP_TEXT_MAX)
  rolePart = clampText(rolePart, WORKING_GROUP_TEXT_MAX)
  emailPart = clampText(emailPart, WORKING_GROUP_TEXT_MAX)

  if (!namePart && !emailPart) return { contact: null, invalidEmail: false }
  if (!namePart && emailPart) {
    namePart = clampText(emailPart.split('@')[0] ?? emailPart, WORKING_GROUP_TEXT_MAX)
  }

  let validEmail: string | null = null
  let invalidEmail = false
  if (emailPart) {
    if (TEAMMATE_EMAIL.test(emailPart)) validEmail = emailPart
    else invalidEmail = true
  }

  return {
    contact: {
      name: namePart,
      role: rolePart || null,
      email: validEmail,
    },
    invalidEmail,
  }
}

type RawPartnerFields = Partial<Record<FieldKey, string>>

function buildParsedRow(
  sourceLine: number,
  raw: RawPartnerFields,
  seenInFile: Set<string>,
  existingLower: Set<string>,
): ParsedPartnerImport | null {
  const warnings: ImportWarningCode[] = []
  let name = (raw.name ?? '').trim()
  if (!name) return null
  if (name.length > PARTNERSHIP_NAME_MAX) {
    name = name.slice(0, PARTNERSHIP_NAME_MAX).trim()
    warnings.push('name-truncated')
  }

  const lowerName = name.toLowerCase()
  if (seenInFile.has(lowerName)) warnings.push('duplicate-in-file')
  seenInFile.add(lowerName)
  if (existingLower.has(lowerName)) warnings.push('duplicate-in-portfolio')

  const { website, warned: badWebsite } = parseImportedWebsite(raw.website ?? '')
  if (badWebsite) warnings.push('invalid-website')

  const { value: annualValue, warned: badValue } = parseImportedAnnualValue(raw.annualValue ?? '')
  if (badValue) warnings.push('invalid-annual-value')

  const { stage, warned: badStage } = parseStage(raw.stage ?? '')
  if (badStage) warnings.push('invalid-stage')

  let group: string | null = (raw.group ?? '').trim() || null
  if (group !== null && group.length > PARTNER_GROUP_MAX) {
    group = group.slice(0, PARTNER_GROUP_MAX).trim() || null
    warnings.push('group-truncated')
  }

  const { contact, invalidEmail } = parseImportedContact(
    raw.contactName ?? '',
    raw.contactRole ?? '',
    raw.contactEmail ?? '',
  )
  if (invalidEmail) warnings.push('invalid-contact-email')

  const notes = (raw.notes ?? '').trim().slice(0, SUMMARY_MAX)

  return {
    sourceLine,
    name,
    website,
    annualValue,
    stage,
    group,
    contact,
    notes,
    warnings,
  }
}

function parseTableRecords(
  records: readonly CsvRecord[],
  existingLower: Set<string>,
): { partners: ParsedPartnerImport[]; skippedRows: number } {
  if (records.length === 0) return { partners: [], skippedRows: 0 }
  const headerFields = records[0]!.fields
  const columnMap = headerFields.map(normalizeHeader)
  if (!columnMap.includes('name')) {
    return { partners: [], skippedRows: Math.max(0, records.length - 1) }
  }

  const partners: ParsedPartnerImport[] = []
  const seenInFile = new Set<string>()
  let skippedRows = 0

  for (let i = 1; i < records.length; i++) {
    const rec = records[i]!
    const raw: RawPartnerFields = {}
    for (let col = 0; col < columnMap.length; col++) {
      const field = columnMap[col]
      if (!field) continue
      const cell = (rec.fields[col] ?? '').trim()
      if (!cell) continue
      raw[field] = raw[field] ? `${raw[field]} ${cell}` : cell
    }
    const parsed = buildParsedRow(rec.line, raw, seenInFile, existingLower)
    if (parsed) partners.push(parsed)
    else skippedRows++
  }

  return { partners, skippedRows }
}

function splitMarkdownPipeRow(line: string): string[] {
  let trimmed = line.trim()
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1)
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1)
  const cells: string[] = []
  let current = ''
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === '\\' && trimmed[i + 1] === '|') {
      current += '|'
      i++
    } else if (trimmed[i] === '|') {
      cells.push(current.trim())
      current = ''
    } else {
      current += trimmed[i]
    }
  }
  cells.push(current.trim())
  return cells
}

function isMarkdownSeparatorLine(line: string): boolean {
  const cells = splitMarkdownPipeRow(line)
  return cells.length > 0 && cells.every(cell => /^:?-{2,}:?$/.test(cell.replace(/\s+/g, '')))
}

function parseMarkdownPipeTables(
  lines: readonly string[],
  existingLower: Set<string>,
): { partners: ParsedPartnerImport[]; skippedRows: number } | null {
  const partners: ParsedPartnerImport[] = []
  let skippedRows = 0
  let foundTable = false
  const seenInFile = new Set<string>()

  for (let i = 0; i < lines.length - 1; i++) {
    const headerLine = lines[i]!.trim()
    const sepLine = lines[i + 1]!.trim()
    if (!headerLine.includes('|') || !sepLine.includes('|') || !isMarkdownSeparatorLine(sepLine)) continue
    const headerCells = splitMarkdownPipeRow(headerLine)
    const columnMap = headerCells.map(normalizeHeader)
    if (!columnMap.includes('name')) continue

    foundTable = true
    let j = i + 2
    while (j < lines.length) {
      const rowLine = lines[j]!.trim()
      if (!rowLine || !rowLine.includes('|')) break
      const cells = splitMarkdownPipeRow(rowLine)
      const raw: RawPartnerFields = {}
      for (let col = 0; col < columnMap.length; col++) {
        const field = columnMap[col]
        if (!field) continue
        const cell = (cells[col] ?? '').trim()
        if (!cell) continue
        raw[field] = raw[field] ? `${raw[field]} ${cell}` : cell
      }
      const parsed = buildParsedRow(j + 1, raw, seenInFile, existingLower)
      if (parsed) partners.push(parsed)
      else skippedRows++
      j++
    }
    i = j - 1
  }

  return foundTable ? { partners, skippedRows } : null
}

function parseMarkdownSections(
  lines: readonly string[],
  existingLower: Set<string>,
): { partners: ParsedPartnerImport[]; skippedRows: number } {
  const headings: { level: number; line: number; title: string }[] = []
  for (let i = 0; i < lines.length; i++) {
    const match = /^(#{1,6})\s+(.+?)\s*#*\s*$/.exec(lines[i]!)
    if (match) headings.push({ level: match[1]!.length, line: i, title: match[2]!.trim() })
  }
  if (headings.length === 0) return { partners: [], skippedRows: 0 }

  // When a document starts with a single `# Title` above `## Partner` headings, treat `##` as the partner level.
  const hasH2 = headings.some(h => h.level === 2)
  const partnerLevel = hasH2 ? 2 : Math.min(...headings.map(h => h.level))
  const partnerHeadings = headings.filter(h => h.level === partnerLevel)

  const partners: ParsedPartnerImport[] = []
  const seenInFile = new Set<string>()
  let skippedRows = 0

  for (let idx = 0; idx < partnerHeadings.length; idx++) {
    const current = partnerHeadings[idx]!
    const nextLine = idx + 1 < partnerHeadings.length ? partnerHeadings[idx + 1]!.line : lines.length
    const raw: RawPartnerFields = { name: current.title }
    const extraNotes: string[] = []

    for (let l = current.line + 1; l < nextLine; l++) {
      const trimmed = lines[l]!.trim()
      if (!trimmed || /^---+$/.test(trimmed)) continue
      // Stop collecting if we hit a higher-level heading.
      const headingCheck = /^(#{1,6})\s+/.exec(trimmed)
      if (headingCheck && headingCheck[1]!.length < partnerLevel) break

      // Match "- **Key:** Value", "* Key: Value", or "Key: Value".
      const bulletStripped = trimmed.replace(/^[-*+]\s+/, '')
      const kv = /^(?:\*\*|__)?([A-Za-z][A-Za-z0-9 _/-]{0,40})(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$/.exec(bulletStripped)
      if (kv) {
        const mapped = normalizeHeader(kv[1]!)
        const value = kv[2]!.trim().replace(/^(?:\*\*|__)|(?:\*\*|__)$/g, '').trim()
        if (mapped && mapped !== 'name') {
          if (value) {
            raw[mapped] = mapped === 'notes' && raw.notes ? `${raw.notes}\n${value}` : (raw[mapped] ?? value)
          }
          continue
        }
      }
      extraNotes.push(bulletStripped)
    }

    if (extraNotes.length > 0) {
      raw.notes = raw.notes ? `${raw.notes}\n${extraNotes.join('\n')}` : extraNotes.join('\n')
    }

    const parsed = buildParsedRow(current.line + 1, raw, seenInFile, existingLower)
    if (parsed) partners.push(parsed)
    else skippedRows++
  }

  return { partners, skippedRows }
}

/** Parse a local CSV or Markdown partner file with zero AI calls.
 * @param content - Raw UTF-8 text of the uploaded file.
 * @param options - Optional file name and existing portfolio partner names for duplicate detection.
 * @returns Detected format, parsed partner rows with per-row warnings, and count of skipped rows.
 */
export function parsePartnerImport(content: string, options: ParsePartnerImportOptions = {}): PartnerImportResult {
  const clean = stripBom(content)
  const format = detectImportFormat(options.fileName ?? '', clean)
  const existingLower = new Set((options.existingNames ?? []).map(name => name.trim().toLowerCase()))

  if (format === 'markdown') {
    const lines = clean.replace(/\r\n?/g, '\n').split('\n')
    const tableResult = parseMarkdownPipeTables(lines, existingLower)
    if (tableResult && tableResult.partners.length > 0) {
      return { format: 'markdown', ...tableResult }
    }
    const sectionResult = parseMarkdownSections(lines, existingLower)
    return { format: 'markdown', ...sectionResult }
  }

  const records = parseCsvRecords(clean)
  const tableResult = parseTableRecords(records, existingLower)
  return { format: 'csv', ...tableResult }
}

/** Build a schema-valid {@link Partnership} record from one reviewed import row.
 * @param item - Reviewed parsed import row.
 * @param id - Fresh unique partnership identifier.
 * @param today - Local calendar creation date.
 * @param options - Optional example flag and contact identifier.
 * @returns Schema-valid partnership ready to persist.
 */
export function buildImportedPartnership(
  item: ParsedPartnerImport,
  id: PartnershipId,
  today: CalendarDate,
  options: { example?: boolean; contactId?: string } = {},
): Partnership {
  const base = createPartnership(id, item.name, today)
  return {
    ...base,
    website: item.website,
    annualValue: item.annualValue,
    group: item.group,
    summary: item.notes,
    example: options.example === true,
    stageHistory: [{ date: today, stage: item.stage }],
    contacts: item.contact
      ? [{
          id: options.contactId ?? `${id}:contact:1`,
          name: item.contact.name,
          role: item.contact.role,
          email: item.contact.email,
        }]
      : [],
  }
}
