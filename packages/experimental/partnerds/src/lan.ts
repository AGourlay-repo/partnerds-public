/** Session-only HTTPS access from the Mac's primary private local network subnet. */
import { execFile } from 'node:child_process'
import { createPrivateKey, generateKeyPairSync, randomBytes, X509Certificate } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { lstat, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { createServer } from 'node:https'
import { BlockList, isIP, isIPv4, Socket } from 'node:net'
import { networkInterfaces, type NetworkInterfaceInfo, tmpdir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'
import type { HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import type { WebServer } from '@deepseek-ai/dsh-host-webserver'
import type { TailscaleMode } from './tailscale-types.ts'

const run = promisify(execFile)
const path = '/partnerds/lan'
const DNS_HOSTNAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/
const privateRanges = new BlockList()
privateRanges.addSubnet('10.0.0.0', 8)
privateRanges.addSubnet('172.16.0.0', 12)
privateRanges.addSubnet('192.168.0.0', 16)

const DEFAULT_EXPIRY_WARNING_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000

/** Optional browser-trusted HTTPS hostname and PEM certificate files for Same Wi-Fi. */
export interface LanTlsConfig {
  /** Dedicated home-only DNS hostname resolving to the Mac's private IP (for example, `home.example.test`). */
  readonly hostname: string
  /** Absolute path to the PEM certificate or fullchain covering `hostname`. */
  readonly certPath: string
  /** Absolute path to the matching PEM private key file (owner-only permissions on POSIX). */
  readonly keyPath: string
  /** Days before certificate expiration to show a renewal reminder; defaults to 14. */
  readonly expiryWarningDays?: number
}

/** Validated and resolved browser-trusted home-network TLS configuration. */
export interface ResolvedLanTlsConfig {
  /** Canonical lowercase DNS hostname. */
  readonly hostname: string
  /** Absolute path to the PEM certificate or fullchain. */
  readonly certPath: string
  /** Absolute path to the matching PEM private key. */
  readonly keyPath: string
  /** Resolved lead time in days before certificate expiration to warn. */
  readonly expiryWarningDays: number
}

/** Structured diagnostic code returned when configured Same Wi-Fi HTTPS prerequisites fail. */
export type LanDiagnosticCode = 'dns_mismatch' | 'cert_expired' | 'cert_unavailable'

/** Structured failure carrying non-sensitive LAN DNS or certificate diagnostics for the Mac UI. */
export class LanDiagnosticError extends Error {
  /** Machine-readable diagnostic category. */
  readonly code: LanDiagnosticCode
  /** ISO-8601 expiration timestamp of the configured certificate, when known. */
  readonly certExpiresAt: string | undefined
  /** Bound private IPv4 address on the Mac, when relevant. */
  readonly localAddress: string | undefined
  /** IPv4 addresses currently returned for the configured hostname, when checked. */
  readonly dnsAddresses: readonly string[] | undefined

  constructor(
    code: LanDiagnosticCode,
    message: string,
    details: { certExpiresAt?: string; localAddress?: string; dnsAddresses?: readonly string[] } = {},
  ) {
    super(message)
    this.name = 'LanDiagnosticError'
    this.code = code
    this.certExpiresAt = details.certExpiresAt
    this.localAddress = details.localAddress
    this.dnsAddresses = details.dnsAddresses
  }
}

/** Validate a configured browser-trusted home-network TLS hostname and PEM file paths.
 * @param config - Hostname, absolute PEM certificate/key paths, and optional expiry warning lead time.
 * @returns Canonicalized TLS configuration; throws on invalid hostnames, paths, or warning lead time.
 */
export function validateLanTlsConfig(config: LanTlsConfig): ResolvedLanTlsConfig {
  const hostname = config.hostname.trim().toLowerCase()
  if (!DNS_HOSTNAME_PATTERN.test(hostname) || isIP(hostname) !== 0
    || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local')) {
    throw new Error(`partnerds: lanTls.hostname ${JSON.stringify(config.hostname)} must be a valid DNS hostname`)
  }
  if (!isAbsolute(config.certPath)) {
    throw new Error('partnerds: lanTls.certPath must be an absolute path')
  }
  if (!isAbsolute(config.keyPath)) {
    throw new Error('partnerds: lanTls.keyPath must be an absolute path')
  }
  const expiryWarningDays = config.expiryWarningDays ?? DEFAULT_EXPIRY_WARNING_DAYS
  if (!Number.isInteger(expiryWarningDays) || expiryWarningDays < 1 || expiryWarningDays > 365) {
    throw new Error('partnerds: lanTls.expiryWarningDays must be an integer between 1 and 365')
  }
  return { hostname, certPath: config.certPath, keyPath: config.keyPath, expiryWarningDays }
}

/** Selected private IPv4 local-network binding and same-subnet peer gate. */
export interface LanNetwork {
  /** Bound IPv4 address on the selected Mac interface. */
  readonly address: string
  /** Whether a peer remote address belongs to the same private IPv4 subnet. */
  readonly allows: (peer: string) => boolean
  /** Optional liveness probe confirming the bound address is still assigned. */
  readonly isAlive?: () => boolean
}

function isLocalLanHardwarePort(portName: string): boolean {
  const normalized = portName.trim().toLowerCase()
  return normalized === 'wi-fi' || normalized === 'ethernet' || normalized.includes('ethernet')
}

/** Parse active physical Ethernet and Wi-Fi BSD device names in macOS service priority order.
 * @param serviceOrder - Output of `networksetup -listnetworkserviceorder`.
 * @returns Ordered, deduplicated `en*` device names for enabled Ethernet/Wi-Fi services.
 */
export function parseLanServiceDevices(serviceOrder: string): string[] {
  const devices: string[] = []
  const pattern = /^\((\d+)\)\s+[^\n]*\n\(Hardware Port:\s*([^,\n]+),\s*Device:\s*(en\d+)\)/gm
  for (const match of serviceOrder.matchAll(pattern)) {
    const portName = match[2]
    const device = match[3]
    if (portName && device && isLocalLanHardwarePort(portName) && !devices.includes(device)) {
      devices.push(device)
    }
  }
  return devices
}

/** Choose the Mac's primary private IPv4 LAN interface so replies match the kernel's unscoped subnet route.
 * @param orderedDevices - Enabled physical Ethernet/Wi-Fi devices in macOS service order.
 * @param defaultDevice - Interface returned by `route -n get default`, if any.
 * @param interfaces - Interface table from `os.networkInterfaces()`.
 * @returns Bound IPv4 address, same-subnet peer gate, and address-liveness check.
 */
export function selectLanNetwork(
  orderedDevices: readonly string[],
  defaultDevice: string | undefined,
  interfaces: NodeJS.Dict<NetworkInterfaceInfo[]>,
): LanNetwork {
  const candidates = defaultDevice && orderedDevices.includes(defaultDevice)
    ? [defaultDevice, ...orderedDevices.filter(device => device !== defaultDevice)]
    : [...orderedDevices]
  for (const device of candidates) {
    const entries = interfaces[device]
    const ip = entries?.find(row => !row.internal && row.family === 'IPv4' && privateRanges.check(row.address))
    if (!ip?.cidr) continue
    const prefix = Number(ip.cidr.split('/')[1])
    if (!Number.isInteger(prefix) || prefix < 1 || prefix > 32) continue
    const peers = new BlockList()
    peers.addSubnet(ip.address, prefix)
    return {
      address: ip.address,
      allows: (peer: string) => isIPv4(peer) && privateRanges.check(peer) && peers.check(peer),
      isAlive: () => networkInterfaces()[device]?.some(
        row => !row.internal && row.family === 'IPv4' && row.address === ip.address,
      ) === true,
    }
  }
  throw new Error('No private local network address')
}

async function discoverLanNetwork(): Promise<LanNetwork> {
  const [{ stdout: serviceOrder }, defaultRoute] = await Promise.all([
    run('/usr/sbin/networksetup', ['-listnetworkserviceorder'], { timeout: 5000 }),
    run('/sbin/route', ['-n', 'get', 'default'], { timeout: 5000 }).then(
      result => /\binterface:\s*(en\d+)\b/.exec(result.stdout)?.[1],
      () => undefined,
    ),
  ])
  let devices = parseLanServiceDevices(serviceOrder)
  if (devices.length === 0) {
    const { stdout: ports } = await run('/usr/sbin/networksetup', ['-listallhardwareports'], { timeout: 5000 })
    const fallback: string[] = []
    for (const match of ports.matchAll(/Hardware Port:\s*([^\n]+)\nDevice:\s*(en\d+)\b/g)) {
      if (match[1] && match[2] && isLocalLanHardwarePort(match[1]) && !fallback.includes(match[2])) {
        fallback.push(match[2])
      }
    }
    devices = fallback
  }
  return selectLanNetwork(devices, defaultRoute, networkInterfaces())
}

async function resolveLanHostname(hostname: string): Promise<string[]> {
  try {
    const records = await lookup(hostname, { family: 4, all: true })
    return records.map(record => record.address)
  } catch {
    return []
  }
}

async function inspectConfiguredCert(tls: ResolvedLanTlsConfig): Promise<{
  certExpiresAt: string | null
  certExpiringSoon: boolean
  certExpired: boolean
}> {
  try {
    const certStat = await lstat(tls.certPath)
    if (!certStat.isFile() || certStat.isSymbolicLink()) {
      return { certExpiresAt: null, certExpiringSoon: false, certExpired: false }
    }
    const parsed = new X509Certificate(await readFile(tls.certPath, 'utf8'))
    const validToMs = Date.parse(parsed.validTo)
    if (!Number.isFinite(validToMs)) {
      return { certExpiresAt: null, certExpiringSoon: false, certExpired: false }
    }
    const now = Date.now()
    const certExpired = validToMs <= now
    return {
      certExpiresAt: new Date(validToMs).toISOString(),
      certExpiringSoon: !certExpired && (validToMs - now) <= tls.expiryWarningDays * DAY_MS,
      certExpired,
    }
  } catch {
    return { certExpiresAt: null, certExpiringSoon: false, certExpired: false }
  }
}

async function loadConfiguredIdentity(tls: LanTlsConfig) {
  const valid = validateLanTlsConfig(tls)
  let certStat
  let keyStat
  try {
    ;[certStat, keyStat] = await Promise.all([lstat(valid.certPath), lstat(valid.keyPath)])
  } catch {
    throw new LanDiagnosticError('cert_unavailable', `partnerds: could not read certificate files for ${valid.hostname}`)
  }
  if (!certStat.isFile() || certStat.isSymbolicLink()) {
    throw new LanDiagnosticError('cert_unavailable', 'partnerds: lanTls.certPath must be a regular file')
  }
  if (!keyStat.isFile() || keyStat.isSymbolicLink()) {
    throw new LanDiagnosticError('cert_unavailable', 'partnerds: lanTls.keyPath must be a regular file')
  }
  if (process.platform !== 'win32' && (keyStat.mode & 0o077) !== 0) {
    throw new LanDiagnosticError('cert_unavailable', 'partnerds: lanTls.keyPath must be owner-readable only (chmod 600)')
  }
  const [cert, key] = await Promise.all([readFile(valid.certPath, 'utf8'), readFile(valid.keyPath, 'utf8')])
  const parsed = new X509Certificate(cert)
  if (parsed.checkHost(valid.hostname) !== valid.hostname) {
    throw new LanDiagnosticError('cert_unavailable', `partnerds: certificate does not cover ${valid.hostname}`)
  }
  const now = Date.now()
  const validFromMs = Date.parse(parsed.validFrom)
  const validToMs = Date.parse(parsed.validTo)
  if (validToMs <= now) {
    throw new LanDiagnosticError(
      'cert_expired',
      `partnerds: certificate for ${valid.hostname} expired on ${new Date(validToMs).toISOString()}`,
      { certExpiresAt: new Date(validToMs).toISOString() },
    )
  }
  if (validFromMs > now) {
    throw new LanDiagnosticError('cert_unavailable', `partnerds: certificate for ${valid.hostname} is not currently valid`)
  }
  if (!parsed.checkPrivateKey(createPrivateKey(key))) {
    throw new LanDiagnosticError('cert_unavailable', `partnerds: private key does not match certificate for ${valid.hostname}`)
  }
  return {
    key,
    cert,
    fingerprint: parsed.fingerprint256,
    hostname: valid.hostname,
    trustedCertificate: true,
    validToMs,
    certExpiresAt: new Date(validToMs).toISOString(),
    certExpiringSoon: (validToMs - now) <= valid.expiryWarningDays * DAY_MS,
  }
}

async function identity(address: string) {
  const { privateKey: key } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1', publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const directory = await mkdtemp(join(tmpdir(), 'partnerds-cert-'))
  try {
    const config = join(directory, 'request.cnf')
    await writeFile(config, `[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=${address}\n[ext]\nsubjectAltName=IP:${address}\nextendedKeyUsage=serverAuth\n`)
    const pending = run('/usr/bin/openssl', ['req', '-new', '-x509', '-sha256', '-days', '1', '-config', config, '-key', '/dev/stdin'], { timeout: 5000 })
    pending.child.stdin?.on('error', () => { /* OpenSSL exit reports a closed input pipe. */ }).end(key)
    const { stdout: cert } = await pending
    return {
      key,
      cert,
      fingerprint: new X509Certificate(cert).fingerprint256,
      hostname: address,
      trustedCertificate: false,
      validToMs: undefined as number | undefined,
      certExpiresAt: null as string | null,
      certExpiringSoon: false,
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

type Routes = Pick<WebServer, 'dispatchRequest' | 'dispatchUpgrade'>
type Auth = Pick<HostConnectionHandle, 'addTrustedHost' | 'requestRejection' | 'authorizeIndex' | 'authenticatedUrl'>

/** Active local-network HTTPS session with single-use pairing codes. */
export interface LanSession {
  /** Base HTTPS URL bound on the selected Mac interface. */
  readonly url: string
  /** Colon-separated SHA-256 certificate fingerprint shown on the Mac. */
  readonly fingerprint: string
  /** True when serving a configured hostname certificate rather than an ephemeral self-signed IP certificate. */
  readonly trustedCertificate: boolean
  /** ISO-8601 expiration timestamp of the configured hostname certificate, or null for ephemeral IP sessions. */
  readonly certExpiresAt: string | null
  /** True when a configured hostname certificate is within its renewal warning window. */
  readonly certExpiringSoon: boolean
  /** Close the listener, destroy active sockets, and revoke the temporary host grant. */
  readonly stop: () => void
  /** Confirm the bound interface address is still assigned on the Mac and the certificate is still valid. */
  readonly isAlive: () => boolean
  /** Mint a fresh single-use pairing URL valid for two minutes. */
  readonly pair: () => { pairingUrl: string; expires: number }
  /** Consume the active single-use pairing code when a matching GET request arrives. */
  readonly consume: (request: IncomingMessage) => boolean
}

function session(
  url: string,
  fingerprint: string,
  stop: () => void,
  isAlive: () => boolean = () => true,
  trustedCertificate = false,
  certExpiresAt: string | null = null,
  certExpiringSoon = false,
): LanSession {
  let code = ''
  let expires = 0
  return {
    url, fingerprint, trustedCertificate, certExpiresAt, certExpiringSoon, stop, isAlive,
    pair() {
      code = randomBytes(32).toString('base64url')
      expires = Date.now() + 120_000
      return { pairingUrl: url + '/?pair=' + code, expires }
    },
    consume(request: IncomingMessage) {
      if (!code || Date.now() >= expires || request.method !== 'GET' || request.url !== '/?pair=' + code) return false
      code = ''
      return true
    },
  }
}

/** Open a dedicated listener for one interface and one browser sign-in at a time.
 * @param web - Existing authenticated application routes.
 * @param auth - Browser authentication and temporary authority grants.
 * @param network - Selected private LAN address and subnet check.
 * @param signal - Abort before binding when the plugin unloads during setup.
 * @param tls - Optional configured browser-trusted home hostname and PEM files.
 * @param resolveHostname - Optional IPv4 DNS resolver to confirm `tls.hostname` matches `network.address`.
 * @returns Active session with a revocable grant and one-use pairing codes.
 */
export async function listenLan(
  web: Routes,
  auth: Auth,
  network: LanNetwork,
  signal?: AbortSignal,
  tls?: LanTlsConfig,
  resolveHostname?: (hostname: string) => Promise<string[]>,
): Promise<LanSession> {
  const { address, allows, isAlive } = network
  const validTls = tls ? validateLanTlsConfig(tls) : undefined
  if (validTls && resolveHostname) {
    const dnsAddresses = await resolveHostname(validTls.hostname)
    if (!dnsAddresses.includes(address)) {
      throw new LanDiagnosticError(
        'dns_mismatch',
        `partnerds: ${validTls.hostname} resolves to [${dnsAddresses.join(', ')}] instead of ${address}`,
        { localAddress: address, dnsAddresses },
      )
    }
  }
  const { key, cert, fingerprint, hostname, trustedCertificate, validToMs, certExpiresAt, certExpiringSoon } = validTls
    ? await loadConfiguredIdentity(validTls)
    : await identity(address)
  signal?.throwIfAborted()
  const server = createServer({ key, cert, minVersion: 'TLSv1.2' })
  const sockets = new Set<Socket>()
  server.on('connection', (socket) => {
    if (!(socket instanceof Socket)) { socket.destroy(); return }
    sockets.add(socket)
    socket.once('close', () => { sockets.delete(socket) })
    if (!allows(socket.remoteAddress ?? '')) socket.destroy()
  })
  let revoke: (() => void) | undefined
  const stop = (): void => {
    revoke?.()
    revoke = undefined
    server.close()
    for (const socket of sockets) socket.destroy()
  }
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, address, () => {
        server.off('error', reject)
        server.on('error', stop)
        resolve()
      })
    })
    const bound = server.address()
    if (!bound || typeof bound === 'string') throw new Error('Missing address')
    const authority = hostname + ':' + String(bound.port)
    const url = 'https://' + authority
    const sessionAlive = (): boolean => (isAlive?.() ?? true) && (validToMs === undefined || Date.now() < validToMs)
    const active = session(url, fingerprint, stop, sessionAlive, trustedCertificate, certExpiresAt, certExpiringSoon)
    const marker = '__Host-partnerds=' + randomBytes(32).toString('base64url')
    revoke = auth.addTrustedHost(authority)
    const trusted = ({ headers }: IncomingMessage): boolean => !!revoke && headers.host === authority
      && (!('origin' in headers) || headers.origin === url) && headers['sec-fetch-site'] !== 'cross-site'
    const pairNavigation = ({ headers }: IncomingMessage): boolean => !!revoke && headers.host === authority
      && !('origin' in headers)
      && (headers['sec-fetch-mode'] === undefined || headers['sec-fetch-mode'] === 'navigate')
      && (headers['sec-fetch-dest'] === undefined || headers['sec-fetch-dest'] === 'document')
    const signedIn = (req: IncomingMessage): boolean => req.headers.cookie?.split(/;\s*/).includes(marker) === true
      && auth.requestRejection(req) === undefined
    server.on('request', (req, res) => {
      if (pairNavigation(req) && active.consume(req)) {
        const crossSite = req.headers['sec-fetch-site'] === 'cross-site'
        // Exchange the launch token entirely on the Mac. Only secure cookies reach the tablet.
        auth.authorizeIndex({ headers: req.headers, method: 'GET', url: auth.authenticatedUrl(url) }, {
          writeHead(status, headers) {
            const cookie = headers?.['set-cookie']
            if (!cookie) return res.writeHead(401)
            const setCookie = [
              cookie + '; Secure', marker + '; Path=/; Secure; HttpOnly; SameSite=Strict',
            ]
            if (crossSite) {
              // Chrome for Android sends Sec-Fetch-Site: cross-site on external QR-scanner intents and
              // withholds SameSite=Strict cookies across a 303 redirect; a no-script same-origin handoff
              // commits this origin first so GET / arrives same-origin with both Strict cookies attached.
              return res.writeHead(200, {
                'cache-control': 'no-store',
                'content-security-policy': "default-src 'none'",
                'content-type': 'text/html; charset=utf-8',
                'referrer-policy': 'no-referrer',
                'set-cookie': setCookie,
              })
            }
            return res.writeHead(status, { ...headers, 'set-cookie': setCookie })
          },
          end() {
            if (crossSite && res.statusCode === 200) {
              res.end('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=/"><a href="/">Continue to Partnerds</a>')
              return
            }
            res.end()
          },
        })
        return
      }
      if (!trusted(req)) { res.writeHead(403).end(); return }
      if (!signedIn(req)) { res.writeHead(401).end(); return }
      web.dispatchRequest(req, res)
    })
    server.on('upgrade', (req, socket, head) => {
      if (!trusted(req) || req.headers.origin !== url || !signedIn(req)) { socket.destroy(); return }
      web.dispatchUpgrade(req, socket, head)
    })
    return active
  } catch (error) {
    stop()
    throw error
  }
}

/** Optional hooks for deterministic unit testing of {@link installLan}. */
export interface InstallLanOptions {
  /** Override private LAN interface discovery. */
  readonly discover?: () => Promise<LanNetwork>
  /** Override IPv4 DNS resolution for configured `lanTls.hostname`. */
  readonly resolveHostname?: (hostname: string) => Promise<string[]>
}

/** Install authenticated Mac-only controls. No network discovery occurs before enable.
 * @param web - Loopback web service.
 * @param auth - Existing connection service.
 * @param mode - Mock review sessions never bind or probe.
 * @param tls - Optional browser-trusted home hostname and PEM files.
 * @param options - Optional network discovery and DNS resolver hooks for tests.
 * @returns Disposer closing active and pending listeners.
 */
export function installLan(
  web: Routes & Pick<WebServer, 'register' | 'port'>,
  auth: Auth,
  mode: TailscaleMode,
  tls?: LanTlsConfig,
  options?: InstallLanOptions,
): () => void {
  const configuredTls = tls ? validateLanTlsConfig(tls) : undefined
  const discover = options?.discover ?? discoverLanNetwork
  const resolveHostname = options?.resolveHostname ?? resolveLanHostname
  let active: LanSession | undefined
  let pending = false
  const lifecycle = new AbortController()
  const stopped = (): boolean => lifecycle.signal.aborted
  const unregister = web.register({
    path, kind: 'exact',
    async handler(req, res) {
      res.setHeader('cache-control', 'no-store')
      const host = '127.0.0.1:' + String(web.port)
      if (req.socket.remoteAddress !== '127.0.0.1' || req.headers.host !== host || req.method !== 'POST'
        || req.headers.origin !== 'http://' + host || auth.requestRejection(req) !== undefined) {
        res.writeHead(403).end()
        return
      }
      if (pending || stopped()) { res.writeHead(409).end(); return }
      pending = true
      try {
        const action = req.headers['x-partnerds-lan']
        if (active && !active.isAlive()) {
          active.stop()
          active = undefined
        }
        if (action === 'start' && !active) {
          active = mode === 'mock'
            ? configuredTls
              ? session('https://' + configuredTls.hostname + ':50123', 'TRUSTED:CERT:FIXTURE', () => {}, () => true, true)
              : session('https://192.0.2.12:50123', 'AB:CD:12:34', () => {}, () => true, false)
            : await listenLan(web, auth, await discover(), lifecycle.signal, configuredTls, resolveHostname)
          if (stopped() || res.destroyed) { active.stop(); active = undefined; return }
        } else if (action === 'stop') {
          active?.stop()
          active = undefined
        } else if (action !== 'status' && action !== 'pair') {
          res.writeHead(409).end()
          return
        }
        const certMeta = active
          ? { certExpiresAt: active.certExpiresAt, certExpiringSoon: active.certExpiringSoon, certExpired: false }
          : (configuredTls && mode !== 'mock'
            ? await inspectConfiguredCert(configuredTls)
            : { certExpiresAt: null, certExpiringSoon: false, certExpired: false })
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({
          url: active?.url ?? null,
          fingerprint: active?.fingerprint ?? null,
          trustedCertificate: active?.trustedCertificate ?? (configuredTls !== undefined),
          configuredHostname: configuredTls?.hostname ?? null,
          certExpiresAt: certMeta.certExpiresAt,
          certExpiringSoon: certMeta.certExpiringSoon,
          certExpired: certMeta.certExpired,
          ...(active && (action === 'start' || action === 'pair') ? active.pair() : {}),
        }))
      } catch (error) {
        if (error instanceof LanDiagnosticError) {
          res.writeHead(503, { 'content-type': 'application/json' }).end(JSON.stringify({
            errorCode: error.code,
            configuredHostname: configuredTls?.hostname ?? null,
            certExpiresAt: error.certExpiresAt ?? null,
            localAddress: error.localAddress ?? null,
            dnsAddresses: error.dnsAddresses ?? [],
          }))
          return
        }
        res.writeHead(503).end()
      } finally {
        pending = false
      }
    },
  })
  return () => {
    lifecycle.abort()
    unregister()
    active?.stop()
  }
}
