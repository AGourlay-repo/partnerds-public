/** Read-only validation of a Partnerds data folder against the current core schema. */
import { isDeepStrictEqual } from 'node:util'
import { readFile } from 'node:fs/promises'
import { relative, sep } from 'node:path'
import { ZodError } from 'zod'
import { parsePortfolio, PORTFOLIO_VERSION, portfolioVersion } from './schema.ts'
import type { PortfolioDocument } from './schema.ts'
import { vaultPaths } from './vault-storage.ts'

/** First problem found in canonical data. */
export interface DataCheckFailure {
  /** Path relative to the data folder, with `/` separators on every platform. */
  file: string
  /** Partnership ID owning the failing value, or null for document-level problems. */
  record: string | null
  /** Field path inside the record, e.g. `commitments[0].deliverableId`, or `(file)`/`version`/`(document)`/`(record)`. */
  field: string
  /** What is wrong with the value at `field`. */
  message: string
}

/** Outcome of a data check. */
export type DataCheckResult = { ok: true; partnerships: number } | { ok: false; failure: DataCheckFailure }

type Path = readonly (string | number)[]

/** Stored document fields read before validation, to name the partnership owning a failing path. */
interface StoredPortfolio { partners?: { id?: unknown }[] }

function fieldPath(parts: Path): string {
  return parts.reduce<string>((path, part) => typeof part === 'number' ? `${path}[${part}]` : path ? `${path}.${part}` : part, '')
}

/** Path of the first value that differs between two JSON values, or null when they are equal. */
function firstDifference(stored: unknown, canonical: unknown, path: Path = []): Path | null {
  if (isDeepStrictEqual(stored, canonical)) return null
  if (typeof stored !== 'object' || stored === null || typeof canonical !== 'object' || canonical === null
    || Array.isArray(stored) !== Array.isArray(canonical)) return path
  const left = stored as Record<string, unknown>
  const right = canonical as Record<string, unknown>
  // Containers of one kind that are unequal differ in at least one key.
  // oxlint-disable-next-line typescript/no-non-null-assertion
  const key = [...new Set([...Object.keys(left), ...Object.keys(right)])].find(name => !isDeepStrictEqual(left[name], right[name]))!
  return firstDifference(left[key], right[key], [...path, Array.isArray(stored) ? Number(key) : key])
}

/** Validate canonical portfolio data without writing; chats and agreements are outside this check.
 * @param root - Absolute Partnerds data folder.
 * @returns Partnership count, or the first failing file, record, field, and message.
 * @throws When `root` is not an absolute folder path (from `vaultPaths`).
 */
export async function checkPartnerdsData(root: string): Promise<DataCheckResult> {
  const paths = vaultPaths(root)
  const file = relative(paths.root, paths.portfolio).split(sep).join('/')
  const fail = (record: string | null, field: string, message: string): DataCheckResult =>
    ({ ok: false, failure: { file, record, field, message } })
  let raw: string
  let decoded: StoredPortfolio
  try { raw = await readFile(paths.portfolio, 'utf8'); decoded = JSON.parse(raw) as StoredPortfolio } catch (error) { return fail(null, '(file)', String(error)) }
  /** Failure at a path inside the stored document. */
  const failAt = (path: Path, message: string): DataCheckResult => {
    const [top, index, ...rest] = path
    if (top !== 'partners' || typeof index !== 'number') return fail(null, fieldPath(path) || '(document)', message)
    const id = decoded.partners?.[index]?.id
    return fail(typeof id === 'string' ? id : null, fieldPath(rest) || '(record)', message)
  }
  let version: number
  try { version = portfolioVersion(raw) } catch { return fail(null, 'version', 'Portfolio version is missing or not an integer.') }
  if (version === 2) return fail(null, 'version', 'Portfolio version 2 is upgraded when Partnerds next opens this folder.')
  if (version !== PORTFOLIO_VERSION) return fail(null, 'version', `Unsupported portfolio version ${version}.`)
  let parsed: PortfolioDocument
  let difference: Path | null
  try {
    parsed = parsePortfolio(raw)
    difference = firstDifference(decoded, JSON.parse(JSON.stringify(parsed)))
  } catch (error) {
    // Validation, serialization, and comparison recurse; deeply nested values overflow the stack with a RangeError.
    if (!(error instanceof ZodError)) return fail(null, '(document)', String(error))
    // oxlint-disable-next-line typescript/no-non-null-assertion -- a ZodError thrown by parse carries at least one issue
    const issue = error.issues[0]!
    return failAt(issue.path as Path, issue.message)
  }
  if (difference) return failAt(difference, 'Stored value differs from its saved form.')
  return { ok: true, partnerships: parsed.partners.length }
}
