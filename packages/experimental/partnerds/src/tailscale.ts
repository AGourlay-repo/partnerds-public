/** Host-side Tailscale runner and lifecycle manager for private multi-device access. */
import { execFile as nodeExecFile } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { access as nodeAccess, constants } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { delimiter, isAbsolute, join } from 'node:path'
import Schema from '@deepseek-ai/schemastery'
import { assertTrustedAuthority } from '@deepseek-ai/dsh-client-connection'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import {
  TAILSCALE_PAIR_PATH,
  type TailscaleMode,
  type TailscalePairingLink,
  type TailscaleSessionSnapshot,
  type TailscaleStatus,
} from './tailscale-types.ts'

/** Fixed macOS install paths checked first for the Tailscale CLI before inspecting absolute PATH directories. */
export const FIXED_TAILSCALE_PATHS = [
  '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  '/opt/homebrew/bin/tailscale',
  '/usr/local/bin/tailscale',
] as const

/** Default subprocess timeout for read-only and serve commands. */
const COMMAND_TIMEOUT_MS = 10_000
/** Maximum stdout/stderr buffered from a single Tailscale CLI invocation. */
const COMMAND_MAX_BUFFER_BYTES = 1024 * 1024
/** Canonical Tailscale MagicDNS hostname pattern (`<device>.<tailnet>.ts.net`). */
const TAILSCALE_HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+\.ts\.net$/
/** Default simulated hostname used only when `tailscaleMode` is `'mock'`. */
export const MOCK_TAILSCALE_HOSTNAME = 'studio-mac.tail-example.ts.net'

/** Persisted Tailscale preference stored in Harness user settings. */
export interface TailscaleSettings {
  /** Whether Partnerds reconnects Tailscale automatically on startup when left connected. */
  autoConnect: boolean
}

/** Schema for the `partnerds-tailscale` settings section. */
export const TAILSCALE_SETTINGS_SCHEMA: Schema<TailscaleSettings> = Schema.object({
  autoConnect: Schema.boolean().default(false),
})

/** Low-level probe outcome from a Tailscale runner. */
export type TailscaleProbeResult =
  | { state: 'not-installed'; hostname: null }
  | { state: 'signed-out'; hostname: null }
  | { state: 'ready' | 'connected'; hostname: string }

/** Low-level `tailscale serve` outcome. */
export type TailscaleServeResult =
  | { ok: true }
  | { ok: false; approvalUrl: string }

/** Injectable Tailscale command adapter separating system CLI execution from offline mocks. */
export interface TailscaleRunner {
  /** Inspect Tailscale install, sign-in, and active serve state. */
  probe(port: number | undefined, signal?: AbortSignal): Promise<TailscaleProbeResult>
  /** Proxy HTTPS on the tailnet to the local `127.0.0.1:<port>` server. */
  serve(port: number, signal?: AbortSignal): Promise<TailscaleServeResult>
  /** Stop proxying HTTPS on port 443 without resetting unrelated mounts. */
  disconnect(signal?: AbortSignal): Promise<void>
}

/** Subprocess execution callback used by {@link SystemTailscaleRunner}. */
export type TailscaleExecFile = (
  file: string,
  args: readonly string[],
  options: { timeout: number; maxBuffer: number; signal?: AbortSignal },
) => Promise<{ stdout: string; stderr: string }>

/** Executable-existence probe callback used by {@link SystemTailscaleRunner}. */
export type TailscalePathCheck = (path: string) => Promise<boolean>

/** Validate and normalize a Tailscale `Self.DNSName` into a bare canonical `.ts.net` authority.
 * @param raw - Raw DNSName from `tailscale status --json`.
 * @returns Canonical lowercase `<device>.<tailnet>.ts.net` hostname.
 */
export function validateTailscaleHostname(raw: string): string {
  const normalized = raw.trim().replace(/\.$/, '').toLowerCase()
  if (!TAILSCALE_HOSTNAME_PATTERN.test(normalized)) {
    throw new Error('Tailscale reported an unexpected device address.')
  }
  assertTrustedAuthority(normalized)
  return normalized
}

/** Extract a validated Tailscale account approval URL from CLI output when HTTPS needs approval.
 * @param text - Combined stdout/stderr from `tailscale serve`.
 * @returns Validated `https://login.tailscale.com/...` URL, or null when absent.
 */
export function extractTailscaleApprovalUrl(text: string): string | null {
  const match = /https:\/\/login\.tailscale\.com\/[^\s"'<>)]+/i.exec(text)
  if (!match) return null
  try {
    const parsed = new URL(match[0])
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 'login.tailscale.com') return null
    return parsed.href
  } catch {
    return null
  }
}

/** Check whether `tailscale serve status --json` is actively proxying this hostname to the expected loopback port.
 * @param raw - Parsed JSON object from `tailscale serve status --json`.
 * @param hostname - Validated canonical `.ts.net` hostname.
 * @param port - Bound local loopback port, or undefined to match any loopback port.
 * @returns True when an HTTPS 443 root proxy points to `http://127.0.0.1:<port>`.
 */
export function isServeActiveForPort(raw: unknown, hostname: string, port: number | undefined): boolean {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false
  const web = (raw as { Web?: unknown }).Web
  if (typeof web !== 'object' || web === null || Array.isArray(web)) return false
  const expectedTarget = port === undefined ? null : `http://127.0.0.1:${String(port)}`
  for (const [hostPort, entry] of Object.entries(web as Record<string, unknown>)) {
    const lower = hostPort.toLowerCase()
    if (lower !== `${hostname}:443` && lower !== hostname) continue
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
    const handlers = (entry as { Handlers?: unknown }).Handlers
    if (typeof handlers !== 'object' || handlers === null || Array.isArray(handlers)) continue
    const root = (handlers as Record<string, unknown>)['/']
    if (typeof root !== 'object' || root === null || Array.isArray(root)) continue
    const proxy = (root as { Proxy?: unknown }).Proxy
    if (typeof proxy !== 'string') continue
    const cleaned = proxy.trim().replace(/\/+$/, '')
    if (expectedTarget !== null) {
      if (cleaned === expectedTarget) return true
    } else if (/^http:\/\/127\.0\.0\.1:\d+$/.test(cleaned)) {
      return true
    }
  }
  return false
}

function defaultPathCheck(path: string): Promise<boolean> {
  return nodeAccess(path, constants.X_OK).then(() => true, () => false)
}

function defaultExecFile(
  file: string,
  args: readonly string[],
  options: { timeout: number; maxBuffer: number; signal?: AbortSignal },
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    nodeExecFile(
      file,
      [...args],
      {
        shell: false,
        encoding: 'utf8',
        timeout: options.timeout,
        maxBuffer: options.maxBuffer,
        ...(options.signal === undefined ? {} : { signal: options.signal }),
      },
      (error, stdout, stderr) => {
        if (error) {
          const attached = error as Error & { stdout?: string; stderr?: string }
          attached.stdout = stdout
          attached.stderr = stderr
          reject(attached)
          return
        }
        resolve({ stdout, stderr })
      },
    )
  })
}

function errorOutput(error: unknown): string {
  if (typeof error !== 'object' || error === null) return String(error)
  const record = error as { stdout?: unknown; stderr?: unknown; message?: unknown }
  const parts = [record.stderr, record.stdout, record.message].filter((v): v is string => typeof v === 'string' && v.trim() !== '')
  return parts.join('\n')
}

/** Timeout applied when automatically turning off Tailscale serve during app quit. */
const QUIT_DISCONNECT_TIMEOUT_MS = 4_000
/** Lifetime of a single-use Tailscale QR handoff code in milliseconds (2 minutes). */
export const TAILSCALE_PAIR_TTL_MS = 120_000
/** Maximum number of concurrent unexpired single-use QR handoff codes retained in memory. */
const MAX_ACTIVE_PAIRING_CODES = 4

function parseHostHeaderHostname(rawHost: string | undefined): string | null {
  if (typeof rawHost !== 'string' || rawHost.trim() === '') return null
  try {
    return new URL(`https://${rawHost.trim()}`).hostname.toLowerCase()
  } catch {
    return null
  }
}

function isSecureRequest(req: IncomingMessage): boolean {
  const forwarded = req.headers['x-forwarded-proto']
  const raw = typeof forwarded === 'string' ? forwarded : (Array.isArray(forwarded) ? forwarded[0] : undefined)
  if (raw !== undefined && raw.split(',', 1)[0]?.trim().toLowerCase() === 'https') return true
  return (req.socket as { encrypted?: boolean } | undefined)?.encrypted === true
}

function formatTailscaleSessionCookie(baseCookie: string, secure: boolean): string {
  let formatted = baseCookie.replace(/;\s*SameSite=Strict\b/iu, '; SameSite=Lax')
  if (!/;\s*SameSite=/iu.test(formatted)) formatted += '; SameSite=Lax'
  if (secure && !/;\s*Secure\b/iu.test(formatted)) formatted += '; Secure'
  return formatted
}

function constantTimeEquals(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8')
  const right = Buffer.from(b, 'utf8')
  return left.byteLength === right.byteLength && timingSafeEqual(left, right)
}

/** Build the ordered, deduplicated list of direct Tailscale binary paths (fixed install paths plus absolute PATH directories).
 * @param fixedPaths - Preferred macOS install locations checked first.
 * @param envPath - Optional PATH environment string; only absolute directory entries are inspected.
 * @returns Candidate binary paths executed directly via `execFile` (`shell: false`).
 */
export function resolveTailscaleCandidatePaths(
  fixedPaths: readonly string[] = FIXED_TAILSCALE_PATHS,
  envPath: string | undefined = process.env.PATH,
): readonly string[] {
  const seen = new Set<string>()
  const candidates: string[] = []
  const add = (candidate: string): void => {
    if (candidate === '' || seen.has(candidate)) return
    seen.add(candidate)
    candidates.push(candidate)
  }
  for (const fixed of fixedPaths) add(fixed)
  if (typeof envPath === 'string' && envPath.trim() !== '') {
    for (const dir of envPath.split(delimiter)) {
      const trimmed = dir.trim()
      if (trimmed === '' || !isAbsolute(trimmed)) continue
      add(join(trimmed, 'tailscale'))
    }
  }
  return candidates
}

/** Real Tailscale CLI runner probing macOS app and PATH binaries directly via `execFile` (`shell: false`). */
export class SystemTailscaleRunner implements TailscaleRunner {
  private readonly paths: readonly string[]
  private readonly exists: TailscalePathCheck
  private readonly exec: TailscaleExecFile

  /** @param options - Optional test overrides for binary paths, PATH string, existence checks, and subprocess execution. */
  constructor(options?: {
    paths?: readonly string[]
    envPath?: string | undefined
    exists?: TailscalePathCheck
    exec?: TailscaleExecFile
  }) {
    const hasCustomPaths = options?.paths !== undefined
    const envPath = options && 'envPath' in options ? options.envPath : (hasCustomPaths ? '' : process.env.PATH)
    this.paths = resolveTailscaleCandidatePaths(options?.paths ?? FIXED_TAILSCALE_PATHS, envPath)
    this.exists = options?.exists ?? defaultPathCheck
    this.exec = options?.exec ?? defaultExecFile
  }

  private async findBinary(): Promise<string | null> {
    for (const candidate of this.paths) {
      if (await this.exists(candidate)) return candidate
    }
    return null
  }

  private run(binary: string, args: readonly string[], signal?: AbortSignal): Promise<{ stdout: string; stderr: string }> {
    return this.exec(binary, args, {
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: COMMAND_MAX_BUFFER_BYTES,
      ...(signal === undefined ? {} : { signal }),
    })
  }

  /** Probe installation, sign-in, device address, and active serve state. */
  async probe(port: number | undefined, signal?: AbortSignal): Promise<TailscaleProbeResult> {
    const binary = await this.findBinary()
    if (binary === null) return { state: 'not-installed', hostname: null }

    let statusRaw: unknown
    try {
      const { stdout } = await this.run(binary, ['status', '--json'], signal)
      statusRaw = JSON.parse(stdout)
    } catch {
      return { state: 'signed-out', hostname: null }
    }
    if (typeof statusRaw !== 'object' || statusRaw === null || Array.isArray(statusRaw)) {
      return { state: 'signed-out', hostname: null }
    }
    const status = statusRaw as { BackendState?: unknown; Self?: unknown }
    if (status.BackendState !== 'Running') return { state: 'signed-out', hostname: null }
    const selfNode = typeof status.Self === 'object' && status.Self !== null && !Array.isArray(status.Self)
      ? status.Self as { DNSName?: unknown }
      : null
    if (typeof selfNode?.DNSName !== 'string' || selfNode.DNSName.trim() === '') {
      return { state: 'signed-out', hostname: null }
    }
    const hostname = validateTailscaleHostname(selfNode.DNSName)

    let serveRaw: unknown = {}
    try {
      const { stdout } = await this.run(binary, ['serve', 'status', '--json'], signal)
      if (stdout.trim() !== '') serveRaw = JSON.parse(stdout)
    } catch {
      serveRaw = {}
    }
    return {
      state: isServeActiveForPort(serveRaw, hostname, port) ? 'connected' : 'ready',
      hostname,
    }
  }

  /** Enable private tailnet HTTPS proxying to `127.0.0.1:<port>`. */
  async serve(port: number, signal?: AbortSignal): Promise<TailscaleServeResult> {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('Partnerds could not find its local web port.')
    }
    const binary = await this.findBinary()
    if (binary === null) throw new Error('Tailscale is not installed on this Mac.')
    try {
      const { stdout, stderr } = await this.run(binary, ['serve', '--bg', `http://127.0.0.1:${String(port)}`], signal)
      const approvalUrl = extractTailscaleApprovalUrl(`${stderr}\n${stdout}`)
      if (approvalUrl !== null) return { ok: false, approvalUrl }
      return { ok: true }
    } catch (error) {
      const combined = errorOutput(error)
      const approvalUrl = extractTailscaleApprovalUrl(combined)
      if (approvalUrl !== null) return { ok: false, approvalUrl }
      throw new Error('Tailscale could not connect right now. Check that Tailscale is running and try again.')
    }
  }

  /** Reset Tailscale serve configuration on this Mac. */
  async disconnect(signal?: AbortSignal): Promise<void> {
    const binary = await this.findBinary()
    if (binary === null) return
    await this.run(binary, ['serve', 'reset'], signal)
  }
}

/** Offline in-memory Tailscale runner for safe isolated previews; spawns no subprocesses and opens no ports. */
export class MockTailscaleRunner implements TailscaleRunner {
  private connected: boolean
  private readonly hostname: string

  /** @param options - Optional initial connected flag and simulated hostname. */
  constructor(options?: { connected?: boolean; hostname?: string }) {
    this.connected = options?.connected ?? false
    this.hostname = validateTailscaleHostname(options?.hostname ?? MOCK_TAILSCALE_HOSTNAME)
  }

  /** Return the current simulated Tailscale state. */
  probe(): Promise<TailscaleProbeResult> {
    return Promise.resolve({
      state: this.connected ? 'connected' : 'ready',
      hostname: this.hostname,
    })
  }

  /** Flip the simulated connection to connected without touching the network. */
  serve(port: number): Promise<TailscaleServeResult> {
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return Promise.reject(new Error('Partnerds could not find its local web port.'))
    }
    this.connected = true
    return Promise.resolve({ ok: true })
  }

  /** Flip the simulated connection back to ready. */
  disconnect(): Promise<void> {
    this.connected = false
    return Promise.resolve()
  }
}

/** Dependencies injected into {@link TailscaleManager}. */
export interface TailscaleManagerDeps {
  /** Active runner mode (`system` or `mock`). */
  mode: TailscaleMode
  /** Concrete runner implementation. */
  runner: TailscaleRunner
  /** Current local web server port, or undefined if not mounted. */
  getPort: () => number | undefined
  /** Active Host Connection service for dynamic trusted-host grants and session cookie minting. */
  getConnection: () => Pick<HostConnectionHandle, 'addTrustedHost' | 'authenticatedUrl' | 'authorizeIndex'> | undefined
  /** Current persisted auto-reconnect preference. */
  getAutoConnect: () => boolean
  /** Save the persisted auto-reconnect preference. */
  setAutoConnect: (value: boolean) => Promise<void>
  /** Whether the settings store accepts writes. */
  isSettingsWritable: () => boolean
}

/** Coordinates Tailscale status, dynamic trusted-host grants, single-use QR handoff codes, and quit teardown. */
export class TailscaleManager {
  private readonly deps: TailscaleManagerDeps
  private grantedHostname: string | null = null
  private revokeGrant: (() => void) | null = null
  private sessionConnected = false
  private sessionHostname: string | null = null
  private readonly activePairingCodes = new Map<string, { hostname: string; expiresAt: number }>()

  /** @param deps - Runtime callbacks and runner implementation. */
  constructor(deps: TailscaleManagerDeps) {
    this.deps = deps
  }

  private pruneExpiredPairingCodes(now: number): void {
    for (const [code, entry] of this.activePairingCodes) {
      if (entry.expiresAt <= now) this.activePairingCodes.delete(code)
    }
  }

  private clearPairingCodes(): void {
    this.activePairingCodes.clear()
  }

  /** Return pure in-memory session state without invoking the Tailscale binary.
   * @returns Current session snapshot including the bound local port when available.
   */
  getSessionSnapshot(): TailscaleSessionSnapshot {
    return {
      active: this.sessionConnected,
      url: this.sessionHostname === null ? null : `https://${this.sessionHostname}`,
      hostname: this.sessionHostname,
      port: this.deps.getPort() ?? null,
    }
  }

  private grantTrustedHost(hostname: string): void {
    if (this.grantedHostname === hostname && this.revokeGrant !== null) return
    this.releaseTrustedHost()
    const connection = this.deps.getConnection()
    if (connection === undefined) return
    this.revokeGrant = connection.addTrustedHost(hostname)
    this.grantedHostname = hostname
  }

  /** Revoke any runtime trusted-host grant held by this manager. */
  releaseTrustedHost(): void {
    const revoke = this.revokeGrant
    this.revokeGrant = null
    this.grantedHostname = null
    revoke?.()
  }

  private buildStatus(
    state: TailscaleStatus['state'],
    hostname: string | null,
    approvalUrl: string | null = null,
    detail: string | null = null,
  ): TailscaleStatus {
    return {
      mode: this.deps.mode,
      state,
      url: hostname === null ? null : `https://${hostname}`,
      hostname,
      approvalUrl,
      autoConnect: this.deps.getAutoConnect(),
      writable: this.deps.isSettingsWritable(),
      detail,
      localPort: this.deps.getPort() ?? (this.deps.mode === 'mock' ? 4710 : null),
    }
  }

  /** Inspect current Tailscale state and synchronize the runtime trusted-host grant.
   * @param signal - Optional caller cancellation.
   * @returns Current {@link TailscaleStatus}.
   */
  async status(signal?: AbortSignal): Promise<TailscaleStatus> {
    const probe = await this.deps.runner.probe(this.deps.getPort(), signal)
    if (probe.state === 'connected') {
      this.grantTrustedHost(probe.hostname)
      this.sessionConnected = true
      this.sessionHostname = probe.hostname
    } else {
      this.releaseTrustedHost()
      this.clearPairingCodes()
      this.sessionConnected = false
      this.sessionHostname = null
    }
    return this.buildStatus(probe.state, probe.hostname)
  }

  /** Connect Tailscale to the active local server port for this session only (keeping `autoConnect: false`).
   * @param signal - Optional caller cancellation.
   * @returns Updated {@link TailscaleStatus} (`connected`, `needs-https-approval`, `not-installed`, or `signed-out`).
   */
  async connect(signal?: AbortSignal): Promise<TailscaleStatus> {
    const port = this.deps.getPort()
    const probe = await this.deps.runner.probe(port, signal)
    if (probe.state === 'not-installed' || probe.state === 'signed-out') {
      this.releaseTrustedHost()
      this.sessionConnected = false
      this.sessionHostname = null
      return this.buildStatus(probe.state, null)
    }
    const targetPort = port ?? (this.deps.mode === 'mock' ? 4710 : undefined)
    if (targetPort === undefined) {
      throw new Error('Partnerds is not listening on a local web port.')
    }
    this.grantTrustedHost(probe.hostname)
    try {
      const outcome = await this.deps.runner.serve(targetPort, signal)
      if (!outcome.ok) {
        this.releaseTrustedHost()
        this.sessionConnected = false
        this.sessionHostname = null
        return this.buildStatus('needs-https-approval', probe.hostname, outcome.approvalUrl)
      }
    } catch (error) {
      this.releaseTrustedHost()
      this.sessionConnected = false
      this.sessionHostname = null
      throw error
    }
    this.sessionConnected = true
    this.sessionHostname = probe.hostname
    return this.buildStatus('connected', probe.hostname)
  }

  /** Disconnect Tailscale HTTPS serving, revoke the runtime trusted-host grant, and keep `autoConnect` off.
   * @param signal - Optional caller cancellation.
   * @returns Refreshed {@link TailscaleStatus}.
   */
  async disconnect(signal?: AbortSignal): Promise<TailscaleStatus> {
    await this.deps.runner.disconnect(signal)
    this.releaseTrustedHost()
    this.clearPairingCodes()
    this.sessionConnected = false
    this.sessionHostname = null
    if (this.deps.isSettingsWritable() && this.deps.getAutoConnect()) {
      await this.deps.setAutoConnect(false)
    }
    return await this.status(signal)
  }

  /** Release trusted-host grants and automatically turn off `tailscale serve` on quit if this session turned it on.
   * Returns synchronously without invoking the Tailscale binary when Tailscale remained off during this session.
   * @returns Void when idle, or a promise settling once session teardown finishes (errors are swallowed so quit never hangs).
   */
  disposeOnQuit(): void | Promise<void> {
    this.releaseTrustedHost()
    this.clearPairingCodes()
    if (!this.sessionConnected) return
    this.sessionConnected = false
    this.sessionHostname = null
    return this.deps.runner.disconnect(AbortSignal.timeout(QUIT_DISCONNECT_TIMEOUT_MS)).catch(() => {
      // App teardown must remain non-blocking even if Tailscale already stopped or timed out.
    })
  }

  /** Mint a fresh short-lived, single-use QR handoff URL for the currently connected Tailscale address.
   * Never exposes the permanent process launch token; codes expire after 2 minutes and are stored only in memory.
   * @param signal - Optional caller cancellation.
   * @returns Clean bookmark URL, single-use handoff URL, and expiry timestamp in milliseconds.
   */
  async pairingLink(signal?: AbortSignal): Promise<TailscalePairingLink> {
    let hostname: string | null = this.sessionConnected && this.sessionHostname !== null
      ? this.sessionHostname
      : null
    if (hostname === null) {
      const current = await this.status(signal)
      if (current.state !== 'connected' || current.hostname === null) {
        throw new Error('Connect Tailscale before creating a pairing code.')
      }
      hostname = current.hostname
    }
    const connection = this.deps.getConnection()
    if (connection === undefined) {
      throw new Error('Browser sign-in links are not available in this session.')
    }
    const now = Date.now()
    this.pruneExpiredPairingCodes(now)
    const code = randomBytes(32).toString('base64url')
    const expiresAt = now + TAILSCALE_PAIR_TTL_MS
    this.activePairingCodes.set(code, { hostname, expiresAt })
    while (this.activePairingCodes.size > MAX_ACTIVE_PAIRING_CODES) {
      const oldest = this.activePairingCodes.keys().next().value
      if (oldest === undefined) break
      this.activePairingCodes.delete(oldest)
    }
    const url = `https://${hostname}`
    return {
      url,
      pairingUrl: `${url}${TAILSCALE_PAIR_PATH}?code=${code}`,
      expiresAt,
    }
  }

  /** Exchange a single-use Tailscale QR handoff code for a signed `dsh` session cookie and 302 redirect to clean `/`.
   * Rejects unknown hosts (403), non-GET (405), non-document subresources (403), and invalid/expired/replayed codes (401).
   * @param req - Incoming HTTP request forwarded by `tailscale serve`.
   * @param res - HTTP response to write.
   */
  handlePairRequest(req: IncomingMessage, res: ServerResponse): void {
    const requestHostname = parseHostHeaderHostname(typeof req.headers.host === 'string' ? req.headers.host : undefined)
    if (!this.sessionConnected || this.sessionHostname === null || requestHostname !== this.sessionHostname) {
      res.writeHead(403, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
      res.end('forbidden\n')
      return
    }
    if (req.method !== 'GET') {
      res.writeHead(405, { 'allow': 'GET', 'cache-control': 'no-store' })
      res.end()
      return
    }
    const secFetchMode = req.headers['sec-fetch-mode']
    const secFetchDest = req.headers['sec-fetch-dest']
    if (
      'origin' in req.headers
      || (typeof secFetchMode === 'string' && secFetchMode !== 'navigate')
      || (typeof secFetchDest === 'string' && secFetchDest !== 'document')
    ) {
      res.writeHead(403, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
      res.end('forbidden\n')
      return
    }
    const parsedUrl = new URL(req.url ?? TAILSCALE_PAIR_PATH, 'http://dsh.invalid')
    const codes = parsedUrl.searchParams.getAll('code')
    const candidate = codes.length === 1 ? codes[0] : undefined
    const now = Date.now()
    this.pruneExpiredPairingCodes(now)
    let matchedKey: string | null = null
    if (typeof candidate === 'string' && candidate.length > 0) {
      for (const [storedCode, entry] of this.activePairingCodes) {
        if (entry.hostname === this.sessionHostname && entry.expiresAt > now && constantTimeEquals(candidate, storedCode)) {
          matchedKey = storedCode
          break
        }
      }
    }
    if (matchedKey === null) {
      res.writeHead(401, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
      res.end('Invalid or expired pairing code. Generate a new QR code in Partnerds on your Mac.\n')
      return
    }
    // Atomically consume the single-use code before minting the cookie so replays are always rejected.
    this.activePairingCodes.delete(matchedKey)

    const connection = this.deps.getConnection()
    if (connection === undefined) {
      res.writeHead(503, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
      res.end('Authentication service unavailable.\n')
      return
    }
    const hostname = this.sessionHostname
    const baseUrl = `https://${hostname}`
    const internalAuthUrl = new URL(connection.authenticatedUrl(baseUrl))
    let mintedCookie: string | undefined
    connection.authorizeIndex(
      {
        method: 'GET',
        url: `${internalAuthUrl.pathname}${internalAuthUrl.search}`,
        headers: { host: hostname, 'x-forwarded-proto': 'https' },
      },
      {
        writeHead(_status, headers) {
          mintedCookie = headers?.['set-cookie']
        },
        end() {},
      },
    )
    if (mintedCookie === undefined) {
      res.writeHead(401, { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' })
      res.end('Authentication handoff failed.\n')
      return
    }
    const finalCookie = formatTailscaleSessionCookie(mintedCookie, isSecureRequest(req))
    res.writeHead(302, {
      'cache-control': 'no-store',
      'location': '/',
      'referrer-policy': 'no-referrer',
      'set-cookie': finalCookie,
    })
    res.end()
  }

  /** Gracefully reconnect on startup when `autoConnect` was left enabled; never throws to block startup.
   * @param signal - Background cancellation signal tied to plugin disposal.
   */
  async autoReconnectIfEnabled(signal?: AbortSignal): Promise<void> {
    const aborted = (): boolean => signal?.aborted === true
    if (!this.deps.getAutoConnect() || aborted()) return
    try {
      const probe = await this.deps.runner.probe(this.deps.getPort(), signal)
      if (aborted()) return
      if (probe.state === 'ready' || probe.state === 'connected') {
        await this.connect(signal)
      }
    } catch {
      // Startup auto-reconnect stays non-blocking; the user can retry from Settings → Other devices.
    }
  }
}
