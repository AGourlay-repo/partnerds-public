/** Host Tailscale runner, manager, strict default-off lifecycle, quit teardown, and Partnerds Remote endpoints. */
import { request as httpRequest } from 'node:http'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import { SettingsProvider, type SettingsNamespace } from '@deepseek-ai/dsh-settings'
import { apply as applyConnection, inject as connectionInject, type HostConnectionHandle } from '@deepseek-ai/dsh-client-connection'
import { WebServer } from '@deepseek-ai/dsh-host-webserver'
import Partnerds from '../src/index.ts'
import {
  FIXED_TAILSCALE_PATHS,
  MOCK_TAILSCALE_HOSTNAME,
  MockTailscaleRunner,
  SystemTailscaleRunner,
  TAILSCALE_PAIR_TTL_MS,
  TailscaleManager,
  extractTailscaleApprovalUrl,
  isServeActiveForPort,
  resolveTailscaleCandidatePaths,
  validateTailscaleHostname,
} from '../src/tailscale.ts'
import { TAILSCALE_PAIR_PATH, TAILSCALE_SETTINGS_NAMESPACE, type TailscalePairingLink, type TailscaleStatus } from '../src/tailscale-types.ts'
import { applyPartnerdsIndexMetadata } from '../src/web-metadata.ts'

class MemorySettings extends SettingsProvider {
  doc: Record<string, unknown> = {}
  get writable(): boolean { return true }
  protected load(): Promise<Record<string, unknown>> { return Promise.resolve(structuredClone(this.doc)) }
  protected persist(ns: SettingsNamespace, section: Record<string, unknown>): Promise<void> {
    this.doc = { ...this.doc, [ns]: structuredClone(section) }
    return Promise.resolve()
  }
}

const signal = new AbortController().signal

describe('Tailscale validation helpers', () => {
  test('validateTailscaleHostname normalizes trailing dot and rejects invalid or non-ts.net hosts', () => {
    expect(validateTailscaleHostname('Studio-Mac.Tail-Example.ts.net.')).toBe('studio-mac.tail-example.ts.net')
    expect(() => validateTailscaleHostname('example.com')).toThrow()
    expect(() => validateTailscaleHostname('mac.tail.ts.net:443')).toThrow()
    expect(() => validateTailscaleHostname('https://mac.tail.ts.net')).toThrow()
    expect(() => validateTailscaleHostname('mac.tail.ts.net/path')).toThrow()
    expect(() => validateTailscaleHostname('user@mac.tail.ts.net')).toThrow()
    expect(() => validateTailscaleHostname('')).toThrow()
  })

  test('extractTailscaleApprovalUrl only returns validated login.tailscale.com https links', () => {
    const output = 'Serve is not enabled on your tailnet.\nTo enable, visit:\n\n  https://login.tailscale.com/f/serve?node=abc123\n'
    expect(extractTailscaleApprovalUrl(output)).toBe('https://login.tailscale.com/f/serve?node=abc123')
    expect(extractTailscaleApprovalUrl('Visit http://login.tailscale.com/f/serve')).toBeNull()
    expect(extractTailscaleApprovalUrl('Visit https://evil.example/f/serve')).toBeNull()
  })

  test('isServeActiveForPort matches only the expected loopback target on port 443', () => {
    const serveJson = {
      Web: {
        'mac.tail.ts.net:443': {
          Handlers: { '/': { Proxy: 'http://127.0.0.1:4710' } },
        },
      },
    }
    expect(isServeActiveForPort(serveJson, 'mac.tail.ts.net', 4710)).toBe(true)
    expect(isServeActiveForPort(serveJson, 'mac.tail.ts.net', 4711)).toBe(false)
    expect(isServeActiveForPort(serveJson, 'other.tail.ts.net', 4710)).toBe(false)
    expect(isServeActiveForPort({}, 'mac.tail.ts.net', 4710)).toBe(false)
  })

  test('resolveTailscaleCandidatePaths checks macOS fixed paths first and deduplicates absolute PATH entries', () => {
    const candidates = resolveTailscaleCandidatePaths(
      FIXED_TAILSCALE_PATHS,
      '/opt/homebrew/bin:relative/bin:/custom/bin:/usr/local/bin:/custom/bin',
    )
    expect(candidates).toEqual([
      '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
      '/opt/homebrew/bin/tailscale',
      '/usr/local/bin/tailscale',
      '/custom/bin/tailscale',
    ])
  })
})

describe('SystemTailscaleRunner', () => {
  test('probes fixed paths and absolute PATH entries and reports not-installed when none exist', async () => {
    const checked: string[] = []
    const runner = new SystemTailscaleRunner({
      envPath: '/custom/bin',
      exists: async (path) => { checked.push(path); return false },
      exec: vi.fn(),
    })
    expect(await runner.probe(4710)).toEqual({ state: 'not-installed', hostname: null })
    expect(checked).toEqual([...FIXED_TAILSCALE_PATHS, '/custom/bin/tailscale'])
  })

  test('finds tailscale binary from PATH when macOS app paths are absent', async () => {
    const calls: { file: string; args: readonly string[] }[] = []
    const runner = new SystemTailscaleRunner({
      envPath: '/custom/tools/bin',
      exists: async path => path === '/custom/tools/bin/tailscale',
      exec: async (file, args) => {
        calls.push({ file, args })
        if (args[0] === 'status') {
          return { stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'studio-mac.demo.ts.net.' } }), stderr: '' }
        }
        return { stdout: '{}', stderr: '' }
      },
    })
    expect(await runner.probe(4710)).toEqual({ state: 'ready', hostname: 'studio-mac.demo.ts.net' })
    expect(calls[0]?.file).toBe('/custom/tools/bin/tailscale')
  })

  test('reports signed-out when Tailscale backend is not Running', async () => {
    const runner = new SystemTailscaleRunner({
      envPath: '',
      exists: async path => path === FIXED_TAILSCALE_PATHS[0],
      exec: async () => ({ stdout: JSON.stringify({ BackendState: 'NeedsLogin', Self: {} }), stderr: '' }),
    })
    expect(await runner.probe(4710)).toEqual({ state: 'signed-out', hostname: null })
  })

  test('probes ready vs connected state and invokes scoped serve/disconnect commands directly', async () => {
    const calls: { file: string; args: readonly string[] }[] = []
    let serveStatus: unknown = {}
    const runner = new SystemTailscaleRunner({
      envPath: '',
      exists: async path => path === FIXED_TAILSCALE_PATHS[1],
      exec: async (file, args) => {
        calls.push({ file, args })
        if (args[0] === 'status') {
          return { stdout: JSON.stringify({ BackendState: 'Running', Self: { DNSName: 'studio-mac.demo.ts.net.' } }), stderr: '' }
        }
        if (args[0] === 'serve' && args[1] === 'status') {
          return { stdout: JSON.stringify(serveStatus), stderr: '' }
        }
        if (args[0] === 'serve' && args[1] === '--bg') {
          serveStatus = { Web: { 'studio-mac.demo.ts.net:443': { Handlers: { '/': { Proxy: args[2] } } } } }
          return { stdout: '', stderr: '' }
        }
        if (args[0] === 'serve' && args[1] === 'reset') {
          serveStatus = {}
          return { stdout: '', stderr: '' }
        }
        throw new Error(`unexpected command: ${args.join(' ')}`)
      },
    })

    expect(await runner.probe(51234)).toEqual({ state: 'ready', hostname: 'studio-mac.demo.ts.net' })
    expect(await runner.serve(51234)).toEqual({ ok: true })
    expect(await runner.probe(51234)).toEqual({ state: 'connected', hostname: 'studio-mac.demo.ts.net' })
    await runner.disconnect()
    expect(await runner.probe(51234)).toEqual({ state: 'ready', hostname: 'studio-mac.demo.ts.net' })

    expect(calls.some(call => call.args.includes('funnel'))).toBe(false)
    expect(calls.some(call => call.args.some(arg => arg.includes('0.0.0.0')))).toBe(false)
    expect(calls.some(call => call.file === FIXED_TAILSCALE_PATHS[1] && call.args.join(' ') === 'serve --bg http://127.0.0.1:51234')).toBe(true)
    expect(calls.some(call => call.args.join(' ') === 'serve reset')).toBe(true)
  })

  test('surfaces one-time Tailscale account approval URL when serve requires HTTPS activation', async () => {
    const runner = new SystemTailscaleRunner({
      envPath: '',
      exists: async path => path === FIXED_TAILSCALE_PATHS[0],
      exec: async () => {
        const error = Object.assign(new Error('exit 1'), {
          stderr: 'HTTPS is not enabled. Enable at https://login.tailscale.com/f/serve?node=xyz',
          stdout: '',
        })
        throw error
      },
    })
    expect(await runner.serve(4710)).toEqual({
      ok: false,
      approvalUrl: 'https://login.tailscale.com/f/serve?node=xyz',
    })
  })

  test('surfaces approval URL when serve returns it on stdout without non-zero exit', async () => {
    const runner = new SystemTailscaleRunner({
      envPath: '',
      exists: async path => path === FIXED_TAILSCALE_PATHS[0],
      exec: async () => ({
        stdout: 'Serve is not enabled on your tailnet. Enable at https://login.tailscale.com/f/serve?node=zero',
        stderr: '',
      }),
    })
    expect(await runner.serve(4710)).toEqual({
      ok: false,
      approvalUrl: 'https://login.tailscale.com/f/serve?node=zero',
    })
  })
})

describe('TailscaleManager and Partnerds Remote endpoints', () => {
  test('boot and normal use stay strictly off by default with zero Tailscale calls and no LAN registration', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'partnerds-tailscale-default-off-'))
    const ctx = new Context()
    const probe = vi.fn(async () => ({ state: 'ready' as const, hostname: MOCK_TAILSCALE_HOSTNAME }))
    const serve = vi.fn(async () => ({ ok: true as const }))
    const disconnect = vi.fn(async () => {})
    const register = vi.fn(() => () => {})
    try {
      await ctx.plugin(MemorySettings)
      ;(ctx.get('settings') as MemorySettings).doc[TAILSCALE_SETTINGS_NAMESPACE] = { autoConnect: true }
      await mountAgentLoopTestDependencies(ctx)
      await mountAgentLoopTestHarness(ctx)
      await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'quick' })
      ctx.provide('webServer', { port: 54321, host: '127.0.0.1', register } as unknown as WebServer)
      ctx.provide('connection', {
        addTrustedHost: () => () => {},
        authenticatedUrl: (url: string) => `${url}/?token=test`,
      } as unknown as HostConnectionHandle)

      const service = new Partnerds(
        ctx,
        Partnerds.Config({ dataDirectory: directory, deviceSharingEnabled: true, lanSharingEnabled: false, tailscaleMode: 'system' } as never),
        { probe, serve, disconnect },
      )
      await service.read()
      const plan = JSON.parse(await service.plan()) as Record<string, unknown>
      expect(plan).toMatchObject({
        deviceSharingEnabled: true,
        lanSharingEnabled: false,
        tailscaleMode: 'system',
        tailscaleSession: { active: false, url: null, hostname: null, port: 54321 },
      })
      // App launch, normal reads, and plan inspection must never invoke Tailscale or mount LAN endpoints.
      expect(probe).not.toHaveBeenCalled()
      expect(serve).not.toHaveBeenCalled()
      expect(disconnect).not.toHaveBeenCalled()
      // Only inert Partnerds routes (/partnerds/tailscale-pair, /manifest.webmanifest) are registered (never /partnerds/lan).
      expect(register.mock.calls.every((call) => {
        const path = (call[0] as { path?: string } | undefined)?.path
        return path === TAILSCALE_PAIR_PATH || path === '/manifest.webmanifest'
      })).toBe(true)
    } finally {
      await ctx.fiber.dispose()
      // Disposing when Tailscale was never turned on must also not invoke disconnect.
      expect(disconnect).not.toHaveBeenCalled()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('connect stays session-scoped (autoConnect stays false) and quitting Partnerds turns off tailscale serve automatically', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'partnerds-tailscale-quit-'))
    const ctx = new Context()
    const granted: string[] = []
    const revoked: string[] = []
    const disconnect = vi.fn(async () => {})
    let connected = false
    try {
      await ctx.plugin(MemorySettings)
      await mountAgentLoopTestDependencies(ctx)
      await mountAgentLoopTestHarness(ctx)
      await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'quick' })
      ctx.provide('webServer', { port: 54321, host: '127.0.0.1', register: () => () => {} } as unknown as WebServer)
      ctx.provide('connection', {
        addTrustedHost(authority: string) {
          granted.push(authority)
          return () => { revoked.push(authority) }
        },
        authenticatedUrl(baseUrl: string) {
          return `${baseUrl}/?token=test-launch-token`
        },
      } as unknown as HostConnectionHandle)

      const service = new Partnerds(
        ctx,
        Partnerds.Config({ dataDirectory: directory, tailscaleMode: 'mock' } as never),
        {
          probe: async () => ({ state: connected ? 'connected' : 'ready', hostname: MOCK_TAILSCALE_HOSTNAME }),
          serve: async () => { connected = true; return { ok: true } },
          disconnect: async () => { connected = false; await disconnect() },
        },
      )
      await service.read()

      const initial = JSON.parse(await service.tailscaleStatus(signal)) as TailscaleStatus
      expect(initial).toMatchObject({
        mode: 'mock',
        state: 'ready',
        hostname: MOCK_TAILSCALE_HOSTNAME,
        url: `https://${MOCK_TAILSCALE_HOSTNAME}`,
        autoConnect: false,
        writable: true,
        localPort: 54321,
      })
      await expect(service.tailscalePairingLink(signal)).rejects.toThrow('Connect Tailscale')

      const on = JSON.parse(await service.tailscaleConnect(signal)) as TailscaleStatus
      expect(on.state).toBe('connected')
      expect(on.autoConnect).toBe(false)
      expect(granted).toEqual([MOCK_TAILSCALE_HOSTNAME])
      expect((ctx.get('settings') as MemorySettings).doc[TAILSCALE_SETTINGS_NAMESPACE]).toBeUndefined()

      const pairing = JSON.parse(await service.tailscalePairingLink(signal)) as TailscalePairingLink
      expect(pairing.url).toBe(`https://${MOCK_TAILSCALE_HOSTNAME}`)
      expect(pairing.pairingUrl).toMatch(new RegExp(`^https://${MOCK_TAILSCALE_HOSTNAME.replaceAll('.', '\\.')}${TAILSCALE_PAIR_PATH}\\?code=[A-Za-z0-9_-]+$`))
      expect(pairing.pairingUrl).not.toContain('test-launch-token')
      expect(pairing.expiresAt).toBeGreaterThan(Date.now())
      expect(pairing.expiresAt).toBeLessThanOrEqual(Date.now() + TAILSCALE_PAIR_TTL_MS + 1_000)

      expect(JSON.parse(await service.plan())).toMatchObject({
        tailscaleSession: {
          active: true,
          url: `https://${MOCK_TAILSCALE_HOSTNAME}`,
          hostname: MOCK_TAILSCALE_HOSTNAME,
          port: 54321,
        },
      })
    } finally {
      await ctx.fiber.dispose()
      expect(revoked).toEqual([MOCK_TAILSCALE_HOSTNAME])
      expect(disconnect).toHaveBeenCalledTimes(1)
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('explicit disconnect turns off Tailscale cleanly and clears session state', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'partnerds-tailscale-disconnect-'))
    const ctx = new Context()
    const revoked: string[] = []
    try {
      await ctx.plugin(MemorySettings)
      await mountAgentLoopTestDependencies(ctx)
      await mountAgentLoopTestHarness(ctx)
      await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'quick' })
      ctx.provide('webServer', { port: 54321, host: '127.0.0.1', register: () => () => {} } as unknown as WebServer)
      ctx.provide('connection', {
        addTrustedHost(authority: string) {
          return () => { revoked.push(authority) }
        },
        authenticatedUrl(baseUrl: string) {
          return `${baseUrl}/?token=test-launch-token`
        },
      } as unknown as HostConnectionHandle)

      const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: directory, tailscaleMode: 'mock' } as never))
      await service.read()
      await service.tailscaleConnect(signal)
      const disconnected = JSON.parse(await service.tailscaleDisconnect(signal)) as TailscaleStatus
      expect(disconnected.state).toBe('ready')
      expect(disconnected.autoConnect).toBe(false)
      expect(revoked).toEqual([MOCK_TAILSCALE_HOSTNAME])
      expect(JSON.parse(await service.plan())).toMatchObject({
        tailscaleSession: { active: false, url: null, hostname: null, port: 54321 },
      })
    } finally {
      await ctx.fiber.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('needs-https-approval revokes trusted host and does not persist autoConnect', async () => {
    let autoConnect = false
    const revoked: string[] = []
    const manager = new TailscaleManager({
      mode: 'system',
      runner: {
        probe: async () => ({ state: 'ready', hostname: 'mac.tail.ts.net' }),
        serve: async () => ({ ok: false, approvalUrl: 'https://login.tailscale.com/f/serve?node=1' }),
        disconnect: async () => {},
      },
      getPort: () => 4710,
      getConnection: () => ({
        addTrustedHost: authority => () => { revoked.push(authority) },
        authenticatedUrl: url => `${url}/?token=secret`,
        authorizeIndex: () => false,
      }),
      getAutoConnect: () => autoConnect,
      setAutoConnect: async (value) => { autoConnect = value },
      isSettingsWritable: () => true,
    })

    const result = await manager.connect()
    expect(result).toMatchObject({
      state: 'needs-https-approval',
      approvalUrl: 'https://login.tailscale.com/f/serve?node=1',
      autoConnect: false,
    })
    expect(revoked).toEqual(['mac.tail.ts.net'])
    expect(autoConnect).toBe(false)
  })

  test('disposeOnQuit swallows disconnect failures so quitting Partnerds never throws', async () => {
    const runner = new MockTailscaleRunner({ connected: false })
    const manager = new TailscaleManager({
      mode: 'system',
      runner: {
        probe: () => runner.probe(),
        serve: port => runner.serve(port),
        disconnect: async () => { throw new Error('tailscale daemon stopped') },
      },
      getPort: () => 4710,
      getConnection: () => ({
        addTrustedHost: () => () => {},
        authenticatedUrl: url => `${url}/?token=ok`,
        authorizeIndex: () => false,
      }),
      getAutoConnect: () => false,
      setAutoConnect: async () => {},
      isSettingsWritable: () => false,
    })
    await manager.connect()
    await expect(manager.disposeOnQuit()).resolves.toBeUndefined()
    expect(manager.getSessionSnapshot().active).toBe(false)
  })
})

function sendRawHttp(
  port: number,
  options: {
    method: 'GET' | 'HEAD' | 'POST'
    path: string
    headers: Record<string, string>
    body?: string
  },
): Promise<{ status: number; headers: Record<string, string | string[] | undefined>; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: '127.0.0.1',
        port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk: Buffer) => { chunks.push(chunk) })
        res.on('end', () => {
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        })
      },
    )
    req.on('error', reject)
    if (options.body !== undefined) req.write(options.body)
    req.end()
  })
}

describe('Tailscale single-use QR authentication HTTP E2E', () => {
  test('enforces Host trust, single-use QR handoff cookie over X-Forwarded-Proto: https, replay rejection, and authenticated GET / + POST /api/partnerds/read', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'partnerds-tailscale-e2e-'))
    const ctx = new Context()
    const nodeHost = 'studio-mac.tail-example.ts.net'
    let storedRecord: unknown
    try {
      ctx.provide('credentials', {
        modifyRecord: async (_key: unknown, mutate: (current: unknown) => Promise<unknown>) => {
          const next = await mutate(storedRecord)
          if (next !== undefined) storedRecord = next
          return storedRecord
        },
      } as unknown as Context['credentials'])
      await ctx.plugin(MemorySettings)
      await mountAgentLoopTestDependencies(ctx)
      await mountAgentLoopTestHarness(ctx)
      await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'quick' })
      await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
      await ctx.plugin({ inject: [...connectionInject], apply: applyConnection }, { trustedHosts: [] })

      const web = ctx.webServer
      const auth = ctx.connection
      web.registerFallback((req, res) => {
        if (!auth.authorizeIndex(req, res)) return
        const html = web.renderIndex(
          '<!doctype html><html><head><link rel="manifest" href="./manifest.webmanifest" />'
          + '<meta name="apple-itunes-app" content="app-id=6737597349" /><title>DSH Local Build</title></head><body></body></html>',
        )
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        res.end(html)
      })

      const service = new Partnerds(
        ctx,
        Partnerds.Config({ dataDirectory: directory, deviceSharingEnabled: true, lanSharingEnabled: false, tailscaleMode: 'mock' } as never),
      )
      await service.read()
      auth.fetch.register({
        path: '/api/partnerds/read',
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: async () => new Response(await service.read(), { status: 200, headers: { 'content-type': 'application/json' } }),
      })

      // Before turning on Tailscale, remote node host is rejected with 403.
      const beforeRoot = await sendRawHttp(web.port, {
        method: 'GET',
        path: '/',
        headers: { host: nodeHost, 'x-forwarded-proto': 'https' },
      })
      expect(beforeRoot.status).toBe(403)

      // Turn on Tailscale and generate the single-use QR link.
      const connected = JSON.parse(await service.tailscaleConnect(signal)) as TailscaleStatus
      expect(connected.state).toBe('connected')
      const pairing = JSON.parse(await service.tailscalePairingLink(signal)) as TailscalePairingLink
      const pairingParsed = new URL(pairing.pairingUrl)
      expect(pairingParsed.origin).toBe(`https://${nodeHost}`)
      expect(pairingParsed.pathname).toBe(TAILSCALE_PAIR_PATH)
      const qrPathAndQuery = `${pairingParsed.pathname}${pairingParsed.search}`

      // 1. Unauthenticated GET / and POST /api/partnerds/read on active Tailscale host -> 401.
      const anonRoot = await sendRawHttp(web.port, {
        method: 'GET',
        path: '/',
        headers: { host: nodeHost, 'x-forwarded-proto': 'https' },
      })
      expect(anonRoot.status).toBe(401)
      const anonRead = await sendRawHttp(web.port, {
        method: 'POST',
        path: '/api/partnerds/read',
        headers: {
          host: nodeHost,
          origin: `https://${nodeHost}`,
          'x-forwarded-proto': 'https',
          'content-type': 'application/json',
        },
        body: '{}',
      })
      expect(anonRead.status).toBe(401)

      // 2. Unknown Host: evil.example -> 403 everywhere without consuming the active QR code.
      const evilRoot = await sendRawHttp(web.port, {
        method: 'GET',
        path: '/',
        headers: { host: 'evil.example', 'x-forwarded-proto': 'https' },
      })
      expect(evilRoot.status).toBe(403)
      const evilRead = await sendRawHttp(web.port, {
        method: 'POST',
        path: '/api/partnerds/read',
        headers: { host: 'evil.example', 'x-forwarded-proto': 'https', 'content-type': 'application/json' },
        body: '{}',
      })
      expect(evilRead.status).toBe(403)
      const evilPair = await sendRawHttp(web.port, {
        method: 'GET',
        path: qrPathAndQuery,
        headers: { host: 'evil.example', 'x-forwarded-proto': 'https' },
      })
      expect(evilPair.status).toBe(403)

      // Non-GET preview (HEAD) and subresource fetch do not consume the QR code.
      const headPreview = await sendRawHttp(web.port, {
        method: 'HEAD',
        path: qrPathAndQuery,
        headers: { host: nodeHost, 'x-forwarded-proto': 'https' },
      })
      expect(headPreview.status).toBe(405)
      const subresource = await sendRawHttp(web.port, {
        method: 'GET',
        path: qrPathAndQuery,
        headers: { host: nodeHost, 'x-forwarded-proto': 'https', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' },
      })
      expect(subresource.status).toBe(403)

      // 3. Scanning the exact QR URL from a phone camera -> 302 to clean '/' with a signed Lax+Secure cookie.
      const scan = await sendRawHttp(web.port, {
        method: 'GET',
        path: qrPathAndQuery,
        headers: {
          host: nodeHost,
          'x-forwarded-proto': 'https',
          'sec-fetch-site': 'cross-site',
          'sec-fetch-mode': 'navigate',
          'sec-fetch-dest': 'document',
        },
      })
      expect(scan.status).toBe(302)
      expect(scan.headers.location).toBe('/')
      const rawSetCookie = scan.headers['set-cookie']
      const setCookie = Array.isArray(rawSetCookie) ? rawSetCookie[0] : rawSetCookie
      expect(setCookie).toBeDefined()
      expect(setCookie).toContain('HttpOnly')
      expect(setCookie).toContain('SameSite=Lax')
      expect(setCookie).toContain('Secure')
      expect(setCookie).not.toContain('SameSite=Strict')
      const cookiePair = (setCookie ?? '').split(';', 1)[0] ?? ''
      expect(cookiePair.startsWith('dsh-auth-')).toBe(true)

      // 4. Replaying the exact same QR URL a second time -> rejected (401).
      const replay = await sendRawHttp(web.port, {
        method: 'GET',
        path: qrPathAndQuery,
        headers: { host: nodeHost, 'x-forwarded-proto': 'https' },
      })
      expect(replay.status).toBe(401)

      // 5. Following redirect with session cookie to GET / and POST /api/partnerds/read -> 200 OK (ZERO auth errors).
      const authedRoot = await sendRawHttp(web.port, {
        method: 'GET',
        path: '/',
        headers: {
          host: nodeHost,
          'x-forwarded-proto': 'https',
          cookie: cookiePair,
        },
      })
      expect(authedRoot.status).toBe(200)
      expect(authedRoot.body).toContain('<title>Partnerds</title>')
      expect(authedRoot.body).toContain('<meta name="apple-mobile-web-app-title" content="Partnerds" />')
      expect(authedRoot.body).not.toMatch(/<link\b[^>]*rel=["']?manifest["']?/i)
      expect(authedRoot.body).not.toMatch(/apple-itunes-app/i)
      expect(authedRoot.body).not.toMatch(/DeepSeek|DSH Local Build/i)
      expect(authedRoot.body).not.toContain('dsh web authentication required')

      const manifestResp = await sendRawHttp(web.port, {
        method: 'GET',
        path: '/manifest.webmanifest',
        headers: { host: nodeHost, 'x-forwarded-proto': 'https' },
      })
      expect(manifestResp.status).toBe(200)
      expect(manifestResp.body).not.toMatch(/DeepSeek/i)
      expect(manifestResp.body).not.toMatch(/\bDSH\b/)
      expect(JSON.parse(manifestResp.body)).toMatchObject({
        name: 'Partnerds',
        short_name: 'Partnerds',
        display: 'browser',
      })

      const authedRead = await sendRawHttp(web.port, {
        method: 'POST',
        path: '/api/partnerds/read',
        headers: {
          host: nodeHost,
          origin: `https://${nodeHost}`,
          'x-forwarded-proto': 'https',
          'sec-fetch-site': 'same-origin',
          'content-type': 'application/json',
          cookie: cookiePair,
        },
        body: '{}',
      })
      expect(authedRead.status).toBe(200)
      expect(JSON.parse(authedRead.body)).toMatchObject({ partners: [] })

      // Turning off Tailscale revokes the host grant so subsequent requests return 403.
      await service.tailscaleDisconnect(signal)
      const afterDisconnect = await sendRawHttp(web.port, {
        method: 'GET',
        path: '/',
        headers: { host: nodeHost, 'x-forwarded-proto': 'https', cookie: cookiePair },
      })
      expect(afterDisconnect.status).toBe(403)
    } finally {
      await ctx.fiber.dispose()
      await rm(directory, { recursive: true, force: true })
    }
  })

  test('applyPartnerdsIndexMetadata strips DeepSeek install manifests and Smart App Banners', () => {
    const raw = '<!doctype html><html><head><link rel="manifest" href="/manifest.webmanifest" />'
      + '<meta name="apple-itunes-app" content="app-id=6737597349" />'
      + '<title>DeepSeek Harness</title></head><body></body></html>'
    const sanitized = applyPartnerdsIndexMetadata(raw)
    expect(sanitized).toContain('<title>Partnerds</title>')
    expect(sanitized).toContain('<meta name="apple-mobile-web-app-title" content="Partnerds" />')
    expect(sanitized).not.toMatch(/manifest\.webmanifest/i)
    expect(sanitized).not.toMatch(/apple-itunes-app/i)
    expect(sanitized).not.toMatch(/DeepSeek/i)
  })
})
