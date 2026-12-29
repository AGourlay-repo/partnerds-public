/** Anonymous GitHub Releases update checker for public Partnerds builds. */
import { z } from 'zod'

/** Default GitHub API base URL used when checking public releases. */
export const DEFAULT_GITHUB_API_BASE = 'https://api.github.com'

/** Default request timeout for one release lookup, in milliseconds. */
export const DEFAULT_UPDATE_TIMEOUT_MS = 5000

/** Optional host configuration for automatic GitHub Releases update checks. */
export interface UpdateCheckConfig {
  /** Whether update checks are enabled for this installation; defaults to false. */
  enabled?: boolean
  /** Public GitHub `owner/repo` slug checked for latest releases. */
  repo?: string
  /** Installed semantic version string (for example `0.2.0`). */
  currentVersion?: string
  /** Request timeout in milliseconds; defaults to 5000. */
  timeoutMs?: number
  /** Optional GitHub API base URL override used by local tests. */
  apiBaseUrl?: string
}

/** Validated, explicit runtime configuration produced by {@link resolveUpdateCheckConfig}. */
export interface ResolvedUpdateCheckConfig {
  enabled: boolean
  repo: string
  currentVersion: string
  timeoutMs: number
  apiBaseUrl: string
}

/** Capability summary advertised through `plan()` without performing any network request. */
export interface UpdateCheckInfo {
  enabled: boolean
  currentVersion: string
}

/** Outcome of one release check returned to the client UI. */
export interface UpdateCheckResult {
  enabled: boolean
  currentVersion: string
  status: 'disabled' | 'up-to-date' | 'update-available' | 'error'
  latestVersion: string | null
  downloadUrl: string | null
  releaseUrl: string | null
  publishedAt: string | null
  checkedAt: string | null
  error: string | null
}

/** Parsed `[major, minor, patch]` tuple from a strict `X.Y.Z` tag. */
export type SemverTuple = readonly [number, number, number]

const SEMVER_RE = /^[vV]?(\d+)\.(\d+)\.(\d+)$/
const REPO_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/

const releaseSchema = z.object({
  tag_name: z.string(),
  html_url: z.string(),
  published_at: z.string().nullable().optional(),
  assets: z.array(z.object({
    name: z.string(),
    browser_download_url: z.string(),
  })).optional(),
})

/**
 * Parse a strict `major.minor.patch` version string, allowing a single leading `v`.
 * @param raw - Raw version or release tag string.
 * @returns Numeric `[major, minor, patch]` tuple, or null when invalid.
 */
export function parseSemver(raw: string): SemverTuple | null {
  const match = SEMVER_RE.exec(raw.trim())
  if (!match) return null
  const major = Number(match[1])
  const minor = Number(match[2])
  const patch = Number(match[3])
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) return null
  return [major, minor, patch]
}

/**
 * Normalize a valid semver tag to `major.minor.patch` without any leading `v`.
 * @param raw - Raw version or release tag string.
 * @returns Canonical `major.minor.patch` string, or null when invalid.
 */
export function normalizeSemver(raw: string): string | null {
  const parsed = parseSemver(raw)
  return parsed === null ? null : `${parsed[0]}.${parsed[1]}.${parsed[2]}`
}

/**
 * Compare two strict semantic version strings (`a` vs `b`).
 * @param a - First semantic version string (optional leading `v`).
 * @param b - Second semantic version string (optional leading `v`).
 * @returns `1` when `a > b`, `0` when equal, `-1` when `a < b`, or `null` when either input is invalid.
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 | null {
  const left = parseSemver(a)
  const right = parseSemver(b)
  if (left === null || right === null) return null
  for (let i = 0; i < 3; i++) {
    const l = left[i] ?? 0
    const r = right[i] ?? 0
    if (l > r) return 1
    if (l < r) return -1
  }
  return 0
}

/**
 * Validate that a candidate download or release link is an unauthenticated `https://github.com/` URL.
 * @param raw - Untrusted URL string from a GitHub release response.
 * @returns True only when `raw` is a clean `https://github.com/...` URL with no embedded credentials.
 */
export function isAllowedGithubUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false
  let parsed: URL
  try { parsed = new URL(raw) } catch { return false }
  if (parsed.protocol !== 'https:') return false
  if (parsed.hostname.toLowerCase() !== 'github.com') return false
  if (parsed.username !== '' || parsed.password !== '') return false
  return parsed.pathname.startsWith('/')
}

/**
 * Validate that a configured GitHub repository slug matches `owner/repo`.
 * @param repo - Repository slug string.
 * @returns True when `repo` is a safe `owner/repo` identifier.
 */
export function isValidGithubRepo(repo: string): boolean {
  return REPO_RE.test(repo) && !repo.includes('..')
}

/**
 * Explicitly resolve optional update-check config into a validated runtime specification.
 * Fails loud when `enabled: true` is paired with an invalid repository slug or version string.
 * @param config - Optional plugin `updateCheck` config block.
 * @returns Validated update-check specification; disabled by default.
 */
export function resolveUpdateCheckConfig(config?: UpdateCheckConfig): ResolvedUpdateCheckConfig {
  const enabled = config?.enabled === true
  const repo = (config?.repo ?? '').trim()
  const rawVersion = (config?.currentVersion ?? '0.0.0').trim()
  const normalizedVersion = normalizeSemver(rawVersion)
  const timeoutMs = config?.timeoutMs ?? DEFAULT_UPDATE_TIMEOUT_MS
  const apiBaseUrl = (config?.apiBaseUrl ?? DEFAULT_GITHUB_API_BASE).trim().replace(/\/+$/, '')

  if (!enabled) {
    return {
      enabled: false,
      repo,
      currentVersion: normalizedVersion ?? rawVersion,
      timeoutMs,
      apiBaseUrl,
    }
  }
  if (!isValidGithubRepo(repo)) {
    throw new Error(`Invalid updateCheck.repo: "${repo}". Expected "owner/repo".`)
  }
  if (normalizedVersion === null) {
    throw new Error(`Invalid updateCheck.currentVersion: "${rawVersion}". Expected "major.minor.patch".`)
  }
  if (!Number.isFinite(timeoutMs) || timeoutMs < 500 || timeoutMs > 60000) {
    throw new Error(`Invalid updateCheck.timeoutMs: ${String(timeoutMs)}. Expected 500..60000.`)
  }
  return {
    enabled: true,
    repo,
    currentVersion: normalizedVersion,
    timeoutMs,
    apiBaseUrl,
  }
}

/** Session-cached anonymous GitHub Releases update checker. */
export class UpdateChecker {
  private readonly config: ResolvedUpdateCheckConfig
  private readonly fetchImpl: typeof fetch
  private cached: UpdateCheckResult | null = null
  private inflight: Promise<UpdateCheckResult> | null = null

  /**
   * @param config - Resolved update-check configuration.
   * @param fetchImpl - Optional fetch override for isolated unit tests.
   */
  constructor(config: ResolvedUpdateCheckConfig, fetchImpl: typeof fetch = globalThis.fetch) {
    this.config = config
    this.fetchImpl = fetchImpl
  }

  /** Report static capability metadata without performing any network request.
   * @returns Installed version and whether update checks are enabled.
   */
  getInfo(): UpdateCheckInfo {
    return { enabled: this.config.enabled, currentVersion: this.config.currentVersion }
  }

  /**
   * Check GitHub Releases for a newer Partnerds version.
   * Never sends tokens, identifiers, or telemetry, and returns a structured result instead of throwing on network errors.
   * @param options - Pass `{ force: true }` to bypass the in-memory session cache.
   * @returns Structured update check result.
   */
  async check(options: { force?: boolean } = {}): Promise<UpdateCheckResult> {
    if (!this.config.enabled) {
      return {
        enabled: false,
        currentVersion: this.config.currentVersion,
        status: 'disabled',
        latestVersion: null,
        downloadUrl: null,
        releaseUrl: null,
        publishedAt: null,
        checkedAt: null,
        error: null,
      }
    }
    if (!options.force && this.cached !== null) return this.cached
    if (!options.force && this.inflight !== null) return this.inflight

    const run = this.fetchLatest()
    this.inflight = run
    try {
      const result = await run
      if (result.status === 'up-to-date' || result.status === 'update-available') {
        this.cached = result
      }
      return result
    } finally {
      if (this.inflight === run) this.inflight = null
    }
  }

  private async fetchLatest(): Promise<UpdateCheckResult> {
    const checkedAt = new Date().toISOString()
    const fail = (error: string): UpdateCheckResult => ({
      enabled: true,
      currentVersion: this.config.currentVersion,
      status: 'error',
      latestVersion: null,
      downloadUrl: null,
      releaseUrl: null,
      publishedAt: null,
      checkedAt,
      error,
    })

    try {
      const endpoint = `${this.config.apiBaseUrl}/repos/${this.config.repo}/releases/latest`
      const response = await this.fetchImpl(endpoint, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `Partnerds/${this.config.currentVersion}`,
        },
        signal: AbortSignal.timeout(this.config.timeoutMs),
      })
      if (!response.ok) return fail(`HTTP ${String(response.status)}`)
      const parsed = releaseSchema.safeParse(await response.json())
      if (!parsed.success) return fail('invalid-release-response')

      const latestVersion = normalizeSemver(parsed.data.tag_name)
      if (latestVersion === null) return fail('invalid-release-tag')

      const releaseUrl = isAllowedGithubUrl(parsed.data.html_url) ? parsed.data.html_url : null
      const dmgAsset = (parsed.data.assets ?? []).find(
        asset => asset.name.toLowerCase().endsWith('.dmg') && isAllowedGithubUrl(asset.browser_download_url),
      )
      const downloadUrl = dmgAsset ? dmgAsset.browser_download_url : releaseUrl
      if (downloadUrl === null) return fail('invalid-release-url')

      const cmp = compareSemver(latestVersion, this.config.currentVersion)
      if (cmp === null) return fail('invalid-version-comparison')

      return {
        enabled: true,
        currentVersion: this.config.currentVersion,
        status: cmp > 0 ? 'update-available' : 'up-to-date',
        latestVersion,
        downloadUrl,
        releaseUrl,
        publishedAt: parsed.data.published_at ?? null,
        checkedAt,
        error: null,
      }
    } catch (reason: unknown) {
      return fail(reason instanceof Error ? reason.message : String(reason))
    }
  }
}
