/** Exercise LAN interface selection, HTTPS pairing, browser cookies and router on loopback only. */
import { execFileSync } from 'node:child_process'
import { generateKeyPairSync } from 'node:crypto'
import { chmod, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { get, request } from 'node:https'
import { tmpdir } from 'node:os'
import type { NetworkInterfaceInfo } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { apply, inject } from '@deepseek-ai/dsh-client-connection'
import WebServer from '@deepseek-ai/dsh-host-webserver'
import { expect, test, vi } from 'vitest'
import {
  installLan,
  LanDiagnosticError,
  listenLan,
  parseLanServiceDevices,
  selectLanNetwork,
  validateLanTlsConfig,
} from '../src/lan.ts'

function read(url: string, headers: Record<string, string> = {}) {
  return new Promise<{
    status: number | undefined
    cookies: string[]
    location: string | undefined
    csp: string | undefined
    body: string
  }>((resolve, reject) => {
    get(url, { headers, rejectUnauthorized: false, agent: false }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (chunk: Buffer) => chunks.push(chunk))
      res.on('end', () => {
        const csp = res.headers['content-security-policy']
        resolve({
          status: res.statusCode,
          cookies: res.headers['set-cookie'] ?? [],
          location: res.headers.location,
          csp: Array.isArray(csp) ? csp.join(', ') : csp,
          body: Buffer.concat(chunks).toString('utf8'),
        })
      })
    }).on('error', reject)
  })
}

function ipv4(address: string, cidr: string): NetworkInterfaceInfo {
  return { address, netmask: '255.255.255.0', family: 'IPv4', mac: '00:00:00:00:00:00', internal: false, cidr }
}

test('prefers the Mac primary private LAN interface over secondary scoped Wi-Fi and rejects non-LAN interfaces', () => {
  const order = [
    '(1) Versa Lite',
    '(Hardware Port: Versa Lite, Device: usbmodem1)',
    '',
    '(2) Ethernet',
    '(Hardware Port: Ethernet, Device: en0)',
    '',
    '(3) Wi-Fi',
    '(Hardware Port: Wi-Fi, Device: en1)',
    '',
    '(*) Disabled Ethernet',
    '(Hardware Port: Ethernet, Device: en2)',
    '',
    '(4) iPhone USB',
    '(Hardware Port: iPhone USB, Device: en7)',
    '',
    '(5) Thunderbolt Bridge',
    '(Hardware Port: Thunderbolt Bridge, Device: bridge0)',
  ].join('\n')
  const devices = parseLanServiceDevices(order)
  expect(devices).toEqual(['en0', 'en1'])

  // Dual-homed Mac: Ethernet (en0) owns the primary unscoped route while Wi-Fi (en1) is secondary on the same subnet.
  const dualHomed = selectLanNetwork(devices, 'en0', {
    en0: [ipv4('192.168.50.10', '192.168.50.10/24')],
    en1: [ipv4('192.168.50.11', '192.168.50.11/24')],
  })
  expect(dualHomed.address).toBe('192.168.50.10')
  expect(dualHomed.allows('192.168.50.200')).toBe(true)
  expect(dualHomed.allows('192.168.51.200')).toBe(false)

  // VPN default route (utun0) falls back to macOS service order over physical LAN ports.
  const withVpnDefault = selectLanNetwork(devices, 'utun0', {
    en0: [ipv4('192.168.50.10', '192.168.50.10/24')],
    en1: [ipv4('192.168.50.11', '192.168.50.11/24')],
    utun0: [ipv4('100.64.0.1', '100.64.0.1/10')],
  })
  expect(withVpnDefault.address).toBe('192.168.50.10')

  // Wi-Fi-only Mac (no Ethernet address) still selects Wi-Fi.
  const wifiOnly = selectLanNetwork(devices, 'en1', {
    en1: [ipv4('10.0.0.12', '10.0.0.12/24')],
  })
  expect(wifiOnly.address).toBe('10.0.0.12')

  // Link-local, CGNAT, and public addresses are never selected.
  expect(() => selectLanNetwork(devices, 'en0', {
    en0: [ipv4('169.254.1.10', '169.254.1.10/16'), ipv4('100.64.0.1', '100.64.0.1/10'), ipv4('203.0.113.5', '203.0.113.5/24')],
  })).toThrow('No private local network address')
})

test('one-use HTTPS login, cross-site QR intent handoff, signed browser session, upgraded sockets and independent link trust', async () => {
  const ctx = new Context()
  ctx.provide('credentials', {
    modifyRecord: (_key: unknown, mutate: () => Promise<unknown>) => mutate(),
  } as unknown as Context['credentials'])
  await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
  await ctx.plugin({ inject: [...inject], apply }, { trustedHosts: ['remote.example.test'] })
  const auth = ctx.connection
  const web = ctx.webServer
  web.registerFallback((req, res) => { if (auth.authorizeIndex(req, res)) res.writeHead(200).end() })
  const upgraded = vi.fn()
  web.registerUpgrade({ path: '/socket', handler(_req, socket) { upgraded(); socket.destroy() } })
  const dispose = installLan(web, auth, 'mock')
  const base = 'http://127.0.0.1:' + String(web.port)
  const login = await fetch(auth.authenticatedUrl(base), { redirect: 'manual' })
  const localCookie = login.headers.get('set-cookie')!.split(';')[0]!
  const control = (action: string, origin = base, cookie = localCookie) => fetch(base + '/partnerds/lan', {
    method: 'POST', headers: { origin, cookie, 'x-partnerds-lan': action },
  })
  try {
    expect(await (await control('status')).json()).toMatchObject({ url: null })
    expect((await control('start', base, '')).status).toBe(403)
    expect((await control('start', 'https://remote.example.test')).status).toBe(403)
    expect(await (await control('start')).json()).toMatchObject({ url: 'https://192.0.2.12:50123' })
    expect(await (await control('stop')).json()).toMatchObject({ url: null })
    const active = await listenLan(web, auth, { address: '127.0.0.1', allows: peer => peer === '127.0.0.1' })
    try {
      const { url } = active
      expect((await read(url)).status).toBe(401)
      expect((await read(url + '/api', { cookie: localCookie })).status).toBe(401)
      expect((await read(url, { host: 'remote.example.test' })).status).toBe(403)
      expect((await read(url, { origin: 'https://example.org' })).status).toBe(403)
      const expired = active.pair()
      const clock = vi.spyOn(Date, 'now').mockReturnValue(expired.expires)
      try {
        expect((await read(expired.pairingUrl)).status).toBe(401)
      } finally {
        clock.mockRestore()
      }
      const old = active.pair()
      const pair = active.pair()
      expect((await read(old.pairingUrl)).status).toBe(401)
      const exchange = await read(pair.pairingUrl)
      expect(exchange).toMatchObject({ status: 303, location: '/' })
      expect(exchange.cookies).toHaveLength(2)
      expect(exchange.cookies.every(item => item.includes('Secure') && item.includes('HttpOnly'))).toBe(true)
      expect((await read(pair.pairingUrl)).status).toBe(401)
      const cookie = exchange.cookies.map(item => item.split(';')[0]).join('; ')
      expect((await read(url, { cookie })).status).toBe(200)
      expect((await read(url, { cookie, 'sec-fetch-site': 'same-origin' })).status).toBe(200)
      expect((await read(url, { cookie, 'sec-fetch-site': 'cross-site' })).status).toBe(403)
      expect((await read(url, { cookie: cookie.split('; ')[0]! })).status).toBe(401)
      expect((await read(url, { cookie: cookie.split('; ')[1]! })).status).toBe(401)
      // Cross-site subresources/iframes/origins cannot consume a pairing code; top-level QR intents use a same-origin handoff.
      const intentPair = active.pair()
      expect((await read(intentPair.pairingUrl, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' })).status).toBe(403)
      expect((await read(intentPair.pairingUrl, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'iframe' })).status).toBe(403)
      expect((await read(intentPair.pairingUrl, { origin: 'https://example.org', 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).status).toBe(403)
      const intentExchange = await read(intentPair.pairingUrl, {
        'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document',
      })
      expect(intentExchange.status).toBe(200)
      expect(intentExchange.csp).toBe("default-src 'none'")
      expect(intentExchange.body).toContain('http-equiv="refresh" content="0;url=/"')
      expect(intentExchange.cookies).toHaveLength(2)
      expect(intentExchange.cookies.every(item => item.includes('Secure') && item.includes('HttpOnly') && item.includes('SameSite=Strict'))).toBe(true)
      expect((await read(intentPair.pairingUrl, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).status).toBe(403)
      const intentCookie = intentExchange.cookies.map(item => item.split(';')[0]).join('; ')
      expect((await read(url, { cookie: intentCookie, 'sec-fetch-site': 'same-origin' })).status).toBe(200)
      for (const value of ['', cookie]) {
        await new Promise<void>((resolve) => {
          request(url + '/socket', { agent: false, rejectUnauthorized: false,
            headers: { origin: url, cookie: value, connection: 'upgrade', upgrade: 'websocket' },
          }).on('error', () => { resolve() }).end()
        })
        expect(upgraded).toHaveBeenCalledTimes(value ? 1 : 0)
      }
    } finally {
      active.stop()
    }
    await expect(read(active.url)).rejects.toThrow()
    expect(auth.requestRejection({ headers: { host: 'remote.example.test' } })).toBe(401)
    expect(auth.requestRejection({ headers: { host: 'unknown.example' } })).toBe(403)
  } finally {
    dispose()
    await ctx.fiber.dispose()
  }
})

function generateSyntheticCaAndLeaf(dir: string, hostname: string) {
  const { privateKey: caKey } = generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const caConf = join(dir, 'ca.cnf')
  const caKeyPath = join(dir, 'ca.key')
  const caCertPath = join(dir, 'ca.pem')
  const leafConf = join(dir, 'leaf.cnf')
  const leafCsrPath = join(dir, 'leaf.csr')
  const leafKeyPath = join(dir, 'leaf.key')
  const leafCertPath = join(dir, 'leaf.pem')
  return { caKey, caConf, caKeyPath, caCertPath, leafConf, leafCsrPath, leafKeyPath, leafCertPath, hostname }
}

test('validates lanTls config and serves a CA-trusted hostname cert on loopback with strict TLS verification', async () => {
  expect(validateLanTlsConfig({ hostname: 'LAN.Partnerds.Test', certPath: '/tmp/c.pem', keyPath: '/tmp/k.pem' }).hostname)
    .toBe('lan.partnerds.test')
  expect(() => validateLanTlsConfig({ hostname: '192.168.50.10', certPath: '/tmp/c.pem', keyPath: '/tmp/k.pem' })).toThrow()
  expect(() => validateLanTlsConfig({ hostname: 'mac.local', certPath: '/tmp/c.pem', keyPath: '/tmp/k.pem' })).toThrow()
  expect(() => validateLanTlsConfig({ hostname: 'lan.partnerds.test:443', certPath: '/tmp/c.pem', keyPath: '/tmp/k.pem' })).toThrow()
  expect(() => validateLanTlsConfig({ hostname: 'lan.partnerds.test', certPath: 'relative.pem', keyPath: '/tmp/k.pem' })).toThrow()
  expect(() => validateLanTlsConfig({ hostname: 'lan.partnerds.test', certPath: '/tmp/c.pem', keyPath: '/tmp/k.pem', expiryWarningDays: 0 })).toThrow()
  expect(() => validateLanTlsConfig({ hostname: 'lan.partnerds.test', certPath: '/tmp/c.pem', keyPath: '/tmp/k.pem', expiryWarningDays: 400 })).toThrow()
  expect(validateLanTlsConfig({ hostname: 'lan.partnerds.test', certPath: '/tmp/c.pem', keyPath: '/tmp/k.pem' }).expiryWarningDays).toBe(14)

  const dir = await mkdtemp(join(tmpdir(), 'partnerds-lan-tls-test-'))
  const ctx = new Context()
  try {
    const f = generateSyntheticCaAndLeaf(dir, 'lan.partnerds.test')
    const { privateKey: leafKey } = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
    await writeFile(f.caKeyPath, f.caKey, { mode: 0o600 })
    await writeFile(f.leafKeyPath, leafKey, { mode: 0o600 })
    await writeFile(f.caConf, [
      '[req]', 'prompt=no', 'distinguished_name=dn', 'x509_extensions=ext',
      '[dn]', 'CN=Partnerds Synthetic Test CA',
      '[ext]', 'basicConstraints=critical,CA:TRUE', 'keyUsage=critical,keyCertSign,cRLSign',
    ].join('\n'))
    execFileSync('/usr/bin/openssl', [
      'req', '-new', '-x509', '-sha256', '-days', '1', '-config', f.caConf, '-key', f.caKeyPath, '-out', f.caCertPath,
    ])
    await writeFile(f.leafConf, [
      '[req]', 'prompt=no', 'distinguished_name=dn', 'req_extensions=ext',
      '[dn]', `CN=${f.hostname}`,
      '[ext]', 'basicConstraints=critical,CA:FALSE', 'keyUsage=critical,digitalSignature',
      'extendedKeyUsage=serverAuth', `subjectAltName=DNS:${f.hostname}`,
    ].join('\n'))
    execFileSync('/usr/bin/openssl', ['req', '-new', '-config', f.leafConf, '-key', f.leafKeyPath, '-out', f.leafCsrPath])
    execFileSync('/usr/bin/openssl', [
      'x509', '-req', '-sha256', '-days', '1', '-in', f.leafCsrPath,
      '-CA', f.caCertPath, '-CAkey', f.caKeyPath, '-CAcreateserial',
      '-extfile', f.leafConf, '-extensions', 'ext', '-out', f.leafCertPath,
    ])
    const caPem = execFileSync('/bin/cat', [f.caCertPath], { encoding: 'utf8' })

    ctx.provide('credentials', {
      modifyRecord: (_key: unknown, mutate: () => Promise<unknown>) => mutate(),
    } as unknown as Context['credentials'])
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    await ctx.plugin({ inject: [...inject], apply }, { trustedHosts: ['remote.example.test'] })
    const auth = ctx.connection
    const web = ctx.webServer
    web.registerFallback((req, res) => { if (auth.authorizeIndex(req, res)) res.writeHead(200).end('OK') })

    // Rejects hostname mismatch, symlink key, and overly broad key permissions.
    const loopbackNet = { address: '127.0.0.1', allows: (peer: string) => peer === '127.0.0.1' }
    await expect(listenLan(web, auth, loopbackNet, undefined, {
      hostname: f.hostname, certPath: f.leafCertPath, keyPath: f.leafKeyPath,
    }, async () => ['192.168.1.99'])).rejects.toSatisfy(
      (err: unknown) => err instanceof LanDiagnosticError && err.code === 'dns_mismatch'
        && err.localAddress === '127.0.0.1' && err.dnsAddresses?.[0] === '192.168.1.99',
    )

    await expect(listenLan(web, auth, loopbackNet, undefined, {
      hostname: 'other.partnerds.test', certPath: f.leafCertPath, keyPath: f.leafKeyPath,
    })).rejects.toThrow(/does not cover/)

    const linkKey = join(dir, 'link.key')
    await symlink(f.leafKeyPath, linkKey)
    await expect(listenLan(web, auth, loopbackNet, undefined, {
      hostname: f.hostname, certPath: f.leafCertPath, keyPath: linkKey,
    })).rejects.toThrow(/regular file/)

    await chmod(f.leafKeyPath, 0o644)
    await expect(listenLan(web, auth, loopbackNet, undefined, {
      hostname: f.hostname, certPath: f.leafCertPath, keyPath: f.leafKeyPath,
    })).rejects.toThrow(/owner-readable/)
    await chmod(f.leafKeyPath, 0o600)

    const active = await listenLan(web, auth, loopbackNet, undefined, {
      hostname: f.hostname, certPath: f.leafCertPath, keyPath: f.leafKeyPath, expiryWarningDays: 14,
    }, async () => ['127.0.0.1'])
    try {
      expect(active.trustedCertificate).toBe(true)
      expect(active.certExpiresAt).toBeTruthy()
      expect(active.certExpiringSoon).toBe(true)
      expect(active.url.startsWith('https://lan.partnerds.test:')).toBe(true)
      const parsed = new URL(active.url)
      const strictGet = (pathAndQuery: string, headers: Record<string, string> = {}) =>
        new Promise<{ status: number | undefined; cookies: string[]; body: string }>((resolve, reject) => {
          get({
            host: '127.0.0.1',
            port: Number(parsed.port),
            path: pathAndQuery,
            servername: f.hostname,
            ca: caPem,
            rejectUnauthorized: true,
            agent: false,
            headers: { host: parsed.host, ...headers },
          }, (res) => {
            const chunks: Buffer[] = []
            res.on('data', (chunk: Buffer) => chunks.push(chunk))
            res.on('end', () => {
              resolve({ status: res.statusCode, cookies: res.headers['set-cookie'] ?? [], body: Buffer.concat(chunks).toString('utf8') })
            })
          }).on('error', reject)
        })

      expect((await strictGet('/')).status).toBe(401)
      expect((await strictGet('/', { host: 'remote.example.test' })).status).toBe(403)
      const pair = active.pair()
      const pairPath = new URL(pair.pairingUrl).pathname + new URL(pair.pairingUrl).search
      const handoff = await strictGet(pairPath, {
        'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document',
      })
      expect(handoff.status).toBe(200)
      expect(handoff.cookies).toHaveLength(2)
      const cookie = handoff.cookies.map(item => item.split(';')[0]).join('; ')
      expect((await strictGet('/', { cookie, 'sec-fetch-site': 'same-origin' })).status).toBe(200)
      expect((await strictGet(pairPath, { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' })).status).toBe(403)
    } finally {
      active.stop()
    }
    expect(auth.requestRejection({ headers: { host: 'remote.example.test' } })).toBe(401)
    expect(auth.requestRejection({ headers: { host: 'lan.partnerds.test:12345' } })).toBe(403)
  } finally {
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})

test('installLan reports structured DNS mismatch and certificate expiry diagnostics over loopback control', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'partnerds-lan-diag-test-'))
  const ctx = new Context()
  try {
    const f = generateSyntheticCaAndLeaf(dir, 'lan.partnerds.test')
    const { privateKey: leafKey } = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
    await writeFile(f.caKeyPath, f.caKey, { mode: 0o600 })
    await writeFile(f.leafKeyPath, leafKey, { mode: 0o600 })
    await writeFile(f.caConf, [
      '[req]', 'prompt=no', 'distinguished_name=dn', 'x509_extensions=ext',
      '[dn]', 'CN=Partnerds Synthetic Test CA',
      '[ext]', 'basicConstraints=critical,CA:TRUE', 'keyUsage=critical,keyCertSign,cRLSign',
    ].join('\n'))
    execFileSync('/usr/bin/openssl', [
      'req', '-new', '-x509', '-sha256', '-days', '1', '-config', f.caConf, '-key', f.caKeyPath, '-out', f.caCertPath,
    ])
    await writeFile(f.leafConf, [
      '[req]', 'prompt=no', 'distinguished_name=dn', 'req_extensions=ext',
      '[dn]', `CN=${f.hostname}`,
      '[ext]', 'basicConstraints=critical,CA:FALSE', 'keyUsage=critical,digitalSignature',
      'extendedKeyUsage=serverAuth', `subjectAltName=DNS:${f.hostname}`,
    ].join('\n'))
    execFileSync('/usr/bin/openssl', ['req', '-new', '-config', f.leafConf, '-key', f.leafKeyPath, '-out', f.leafCsrPath])
    execFileSync('/usr/bin/openssl', [
      'x509', '-req', '-sha256', '-days', '3', '-in', f.leafCsrPath,
      '-CA', f.caCertPath, '-CAkey', f.caKeyPath, '-CAcreateserial',
      '-extfile', f.leafConf, '-extensions', 'ext', '-out', f.leafCertPath,
    ])

    ctx.provide('credentials', {
      modifyRecord: (_key: unknown, mutate: () => Promise<unknown>) => mutate(),
    } as unknown as Context['credentials'])
    await ctx.plugin(WebServer, { host: '127.0.0.1', port: 0 })
    await ctx.plugin({ inject: [...inject], apply }, { trustedHosts: ['remote.example.test'] })
    const web = ctx.webServer
    const auth = ctx.connection
    web.registerFallback((req, res) => { if (auth.authorizeIndex(req, res)) res.writeHead(200).end('OK') })
    const base = `http://127.0.0.1:${String(web.port)}`
    const authResponse = await fetch(auth.authenticatedUrl(base), { redirect: 'manual' })
    const cookie = authResponse.headers.get('set-cookie')?.split(';')[0] ?? ''

    let resolvedIps = ['192.168.1.99']
    const dispose = installLan(web, auth, 'system', {
      hostname: f.hostname,
      certPath: f.leafCertPath,
      keyPath: f.leafKeyPath,
      expiryWarningDays: 14,
    }, {
      discover: async () => ({ address: '127.0.0.1', allows: (peer: string) => peer === '127.0.0.1' }),
      resolveHostname: async () => resolvedIps,
    })
    try {
      const statusRes = await fetch(`${base}/partnerds/lan`, {
        method: 'POST',
        headers: { origin: base, cookie, 'x-partnerds-lan': 'status' },
      })
      expect(statusRes.status).toBe(200)
      const statusJson = await statusRes.json() as { certExpiresAt: string; certExpiringSoon: boolean; certExpired: boolean }
      expect(statusJson.certExpiresAt).toBeTruthy()
      expect(statusJson.certExpiringSoon).toBe(true)
      expect(statusJson.certExpired).toBe(false)

      const mismatchRes = await fetch(`${base}/partnerds/lan`, {
        method: 'POST',
        headers: { origin: base, cookie, 'x-partnerds-lan': 'start' },
      })
      expect(mismatchRes.status).toBe(503)
      const mismatchJson = await mismatchRes.json() as {
        errorCode: string
        configuredHostname: string
        localAddress: string
        dnsAddresses: string[]
      }
      expect(mismatchJson).toEqual({
        errorCode: 'dns_mismatch',
        configuredHostname: f.hostname,
        certExpiresAt: null,
        localAddress: '127.0.0.1',
        dnsAddresses: ['192.168.1.99'],
      })

      resolvedIps = ['127.0.0.1']
      const okRes = await fetch(`${base}/partnerds/lan`, {
        method: 'POST',
        headers: { origin: base, cookie, 'x-partnerds-lan': 'start' },
      })
      expect(okRes.status).toBe(200)
      const okJson = await okRes.json() as { url: string; trustedCertificate: boolean; certExpiringSoon: boolean }
      expect(okJson.url.startsWith('https://lan.partnerds.test:')).toBe(true)
      expect(okJson.trustedCertificate).toBe(true)
      expect(okJson.certExpiringSoon).toBe(true)

      await fetch(`${base}/partnerds/lan`, {
        method: 'POST',
        headers: { origin: base, cookie, 'x-partnerds-lan': 'stop' },
      })

      // Simulate certificate expiry beyond validTo using system clock advance.
      vi.useFakeTimers()
      try {
        vi.setSystemTime(Date.now() + 10 * 24 * 60 * 60 * 1000)
        const expiredStatus = await fetch(`${base}/partnerds/lan`, {
          method: 'POST',
          headers: { origin: base, cookie, 'x-partnerds-lan': 'status' },
        })
        expect(expiredStatus.status).toBe(200)
        const expiredStatusJson = await expiredStatus.json() as { certExpired: boolean; certExpiringSoon: boolean }
        expect(expiredStatusJson.certExpired).toBe(true)
        expect(expiredStatusJson.certExpiringSoon).toBe(false)

        const expiredStart = await fetch(`${base}/partnerds/lan`, {
          method: 'POST',
          headers: { origin: base, cookie, 'x-partnerds-lan': 'start' },
        })
        expect(expiredStart.status).toBe(503)
        const expiredJson = await expiredStart.json() as { errorCode: string; certExpiresAt: string }
        expect(expiredJson.errorCode).toBe('cert_expired')
        expect(expiredJson.certExpiresAt).toBeTruthy()
      } finally {
        vi.useRealTimers()
      }
    } finally {
      dispose()
    }
  } finally {
    await ctx.fiber.dispose()
    await rm(dir, { recursive: true, force: true })
  }
})
