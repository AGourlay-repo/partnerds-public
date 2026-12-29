/** Website logo lookup over a scripted network, image redrawing, and saved logo files. */
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import sharp from 'sharp'
import { expect, test } from 'vitest'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import { LOGO_FILE_NAME, LogoFiles, decodeLogoUpload } from '../src/logo-files.ts'
import { findLogoCandidates, normalizeLogo } from '../src/logo-finder.ts'
import type { LogoLookupLimits, LogoNetwork } from '../src/logo-finder.ts'
import { VaultPortfolioFile, findPartnershipFolder, vaultPaths } from '../src/vault-storage.ts'

const limits: LogoLookupLimits = { timeoutMs: 5000, pageMaxBytes: 65536, imageMaxBytes: 65536, maxCandidates: 6 }

function png(size: number, color = '#135331'): Promise<Buffer> {
  return sharp({ create: { width: size, height: size, channels: 3, background: color } }).png().toBuffer()
}
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><script>alert(1)</script><rect width="24" height="24" fill="#135331"/></svg>')

interface Reply { status?: number; type?: string; body?: Buffer | string; headers?: Record<string, string> }

/** Serves scripted replies by URL and records each resolved hostname and requested URL. */
function network(
  replies: Record<string, Reply>, blocked: readonly string[] = [],
): LogoNetwork & { resolved: string[]; requested: string[] } {
  const resolved: string[] = []
  const requested: string[] = []
  return {
    resolved, requested,
    resolve: (hostname) => {
      resolved.push(hostname)
      if (blocked.includes(hostname)) return Promise.reject(new Error(`URL hostname "${hostname}" resolves to a non-public IP address`))
      return Promise.resolve([{ address: '93.184.216.34', family: 4 }])
    },
    request: (url) => {
      requested.push(url.href)
      const reply = replies[url.href] ?? { status: 404 }
      const body = typeof reply.body === 'string' ? Buffer.from(reply.body) : reply.body
      const headers = { ...(reply.type ? { 'content-type': reply.type } : {}), ...reply.headers }
      const response = new Response(body === undefined ? null : new Uint8Array(body), { status: reply.status ?? 200, headers })
      return Promise.resolve({ response: response as never, close: () => Promise.resolve() })
    },
  }
}
const html = (head: string) => ({ type: 'text/html; charset=utf-8', body: `<!doctype html><html><head>${head}</head><body></body></html>` })
const lookup = (net: LogoNetwork, website = 'https://www.northline.example/') => findLogoCandidates(website, limits, new AbortController().signal, net)

test('candidates come from the homepage and manifest in preference order, redrawn as PNGs', async () => {
  const net = network({
    'https://www.northline.example/': html(`
      <link rel="icon" href="/favicon-32x32.png" sizes="32x32">
      <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180">
      <link rel="icon" href="/logo.svg" type="image/svg+xml">
      <link rel="icon" href="http://www.northline.example/insecure.png">
      <link rel="icon" href="data:image/png;base64,AAAA">
      <link rel="mask-icon" href="/pinned.svg">
      <link rel="manifest" href="/site.webmanifest">
      <meta property="og:image" content="https://cdn.northline.example/share.png">`),
    'https://www.northline.example/site.webmanifest': { type: 'application/manifest+json', body: JSON.stringify({ icons: [
      { src: '/android-512.png', sizes: '512x512' }, { src: '/mono.png', sizes: '512x512', purpose: 'monochrome' },
    ] }) },
    'https://www.northline.example/logo.svg': { type: 'image/svg+xml', body: svg },
    'https://www.northline.example/android-512.png': { type: 'image/png', body: await png(512, '#999999') },
    'https://www.northline.example/apple-touch-icon.png': { type: 'image/png', body: await png(180, '#000000') },
    'https://www.northline.example/favicon-32x32.png': { type: 'image/png', body: await png(32, '#0000ff') },
    'https://cdn.northline.example/share.png': { type: 'image/png', body: await png(128, '#ffff00') },
  })
  const candidates = await lookup(net)
  expect(candidates.map(item => [item.sourceUrl, item.width])).toEqual([
    ['https://www.northline.example/logo.svg', 256],
    ['https://www.northline.example/android-512.png', 256],
    ['https://www.northline.example/apple-touch-icon.png', 180],
    ['https://cdn.northline.example/share.png', 128],
  ])
  for (const item of candidates) expect((await sharp(Buffer.from(item.base64, 'base64')).metadata()).format).toBe('png')
  expect(net.requested).not.toContain('http://www.northline.example/insecure.png')
  expect(net.requested).not.toContain('https://www.northline.example/pinned.svg')
  expect(net.requested).not.toContain('https://www.northline.example/mono.png')
  expect(net.resolved).toContain('cdn.northline.example')
})

test('a redirect to another host repeats the address check, and too many redirects stop the lookup', async () => {
  const net = network({
    'https://northline.example/': { status: 301, headers: { location: 'https://www.northline.example/' } },
    'https://www.northline.example/': html('<link rel="apple-touch-icon" href="/touch.png">'),
    'https://www.northline.example/touch.png': { type: 'image/png', body: await png(180) },
  })
  expect((await lookup(net, 'https://northline.example/')).map(item => item.sourceUrl)).toEqual(['https://www.northline.example/touch.png'])
  expect(net.resolved.slice(0, 2)).toEqual(['northline.example', 'www.northline.example'])
  const loop = network({ 'https://www.northline.example/': { status: 302, headers: { location: '/' } } })
  await expect(lookup(loop)).rejects.toThrow('logo:redirects')
  const downgrade = network({ 'https://www.northline.example/': { status: 302, headers: { location: 'http://www.northline.example/' } } })
  await expect(lookup(downgrade)).rejects.toThrow('logo:private')
})

test('a homepage on a non-public address fails, and an image on one is left out', async () => {
  const blocked = network({})
  blocked.resolve = () => Promise.reject(Object.assign(new Error('resolves to a non-public IP address'), { code: 'WEB_BLOCKED_URL' }))
  await expect(lookup(blocked)).rejects.toThrow('logo:private')
  const net = network({
    'https://www.northline.example/': html('<link rel="icon" href="https://intranet.northline.example/a.png" sizes="64x64"><link rel="apple-touch-icon" href="/touch.png">'),
    'https://www.northline.example/touch.png': { type: 'image/png', body: await png(180) },
  }, ['intranet.northline.example'])
  expect((await lookup(net)).map(item => item.sourceUrl)).toEqual(['https://www.northline.example/touch.png'])
})

test('oversized, undecodable, unsupported, tiny, and duplicate images are left out', async () => {
  const same = await png(64)
  const net = network({
    'https://www.northline.example/': html(['declared', 'streamed', 'text', 'ico', 'tiny', 'one', 'two'].map(name => `<link rel="icon" href="/${name}.png">`).join('')),
    'https://www.northline.example/declared.png': { type: 'image/png', body: await png(8), headers: { 'content-length': String(limits.imageMaxBytes + 1) } },
    'https://www.northline.example/streamed.png': { type: 'image/png', body: Buffer.alloc(limits.imageMaxBytes + 1) },
    'https://www.northline.example/text.png': { type: 'image/png', body: 'not an image' },
    'https://www.northline.example/ico.png': { type: 'image/x-icon', body: await sharp(await png(32)).tiff().toBuffer() },
    'https://www.northline.example/tiny.png': { type: 'image/png', body: await png(8) },
    'https://www.northline.example/one.png': { type: 'image/png', body: same },
    'https://www.northline.example/two.png': { type: 'image/png', body: same },
  })
  expect((await findLogoCandidates('https://www.northline.example/', { ...limits, maxCandidates: 10 }, new AbortController().signal, net)).map(item => item.sourceUrl))
    .toEqual(['https://www.northline.example/one.png'])
})

test('header logos come first, including a logo drawn in the page, and partner or sponsor logos are ignored', async () => {
  const net = network({
    'https://www.northline.example/': html(`<link rel="apple-touch-icon" href="/touch.png"></head><body>
      <header><a class="site-logo" href="/"><img src="/brand/full.png" alt="Northline Outdoors" width="221"></a>
        <svg class="logo-mark" viewBox="0 0 40 20"><rect width="40" height="20" fill="#135331"/><circle cx="10" cy="10" r="6" fill="#ffffff"/></svg></header>
      <img src="/photo.png" alt="A kayak on a lake beside our logo">
      <section class="our-partners"><img class="logo" src="/sponsor-logo.png"></section>`),
    'https://www.northline.example/touch.png': { type: 'image/png', body: await png(180) },
    'https://www.northline.example/brand/full.png': { type: 'image/png', body: await sharp({ create: { width: 400, height: 120, channels: 3, background: '#ffffff' } })
      .composite([{ input: await png(100, '#ff0000'), left: 20, top: 10 }]).png().toBuffer() },
    'https://www.northline.example/photo.png': { type: 'image/png', body: await png(200, '#00ff00') },
    'https://www.northline.example/sponsor-logo.png': { type: 'image/png', body: await png(200, '#0000ff') },
  })
  const found = await lookup(net)
  expect(found.map(item => [item.kind, item.sourceUrl])).toEqual([
    ['logo', 'https://www.northline.example/brand/full.png'],
    ['logo', 'https://www.northline.example/#logo-1'],
    ['app-icon', 'https://www.northline.example/touch.png'],
  ])
  expect(net.requested).not.toContain('https://www.northline.example/photo.png')
  expect(net.requested).not.toContain('https://www.northline.example/sponsor-logo.png')
})

test('the same picture at another size or padding is listed once, and a white logo that vanishes on white is left out', async () => {
  const mark = (size: number, pad: number) => sharp({ create: { width: size, height: size, channels: 3, background: '#ffffff' } })
    .composite([{ input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size - 2 * pad}" height="${size - 2 * pad}" viewBox="0 0 10 10"><path d="M0 10L5 0L10 10z" fill="#135331"/></svg>`), left: pad, top: pad }])
    .png().toBuffer()
  const white = await sharp({ create: { width: 300, height: 100, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } })
    .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="280" height="80"><rect width="280" height="80" fill="#ffffff"/></svg>'), left: 10, top: 10 }])
    .png().toBuffer()
  const net = network({
    'https://www.northline.example/': html('<link rel="apple-touch-icon" href="/big.png" sizes="512x512"><link rel="apple-touch-icon" href="/padded.png" sizes="180x180"><link rel="icon" href="/white.png" sizes="300x300">'),
    'https://www.northline.example/big.png': { type: 'image/png', body: await mark(512, 0) },
    'https://www.northline.example/padded.png': { type: 'image/png', body: await mark(180, 30) },
    'https://www.northline.example/white.png': { type: 'image/png', body: white },
  })
  expect((await lookup(net)).map(item => item.sourceUrl)).toEqual(['https://www.northline.example/big.png'])
})

test('a page with no listed icons falls back to the conventional app icon address', async () => {
  const net = network({
    'https://www.northline.example/': html('<title>No icons</title>'),
    'https://www.northline.example/apple-touch-icon.png': { type: 'image/png', body: await png(180) },
  })
  expect((await lookup(net)).map(item => item.sourceUrl)).toEqual(['https://www.northline.example/apple-touch-icon.png'])
})

test('a lookup refuses an address that is not a canonical https website and a response that is not a web page', async () => {
  await expect(lookup(network({}), 'http://www.northline.example/')).rejects.toThrow('logo:invalid')
  await expect(lookup(network({}), 'https://localhost/')).rejects.toThrow('logo:invalid')
  await expect(lookup(network({ 'https://www.northline.example/': { type: 'application/pdf', body: '%PDF-' } }))).rejects.toThrow('logo:not-page')
})

test.each([
  [404, 'page-missing'], [410, 'page-missing'], [403, 'refused'], [429, 'refused'], [500, 'site-error'], [503, 'site-error'],
] as const)('a homepage answering %i is reported as %s', async (status, problem) => {
  await expect(lookup(network({ 'https://www.northline.example/': { status } }))).rejects.toThrow(`logo:${problem}`)
})

test('a homepage whose name does not resolve, that never connects, or that misses the deadline is reported by cause', async () => {
  const missing = network({})
  missing.resolve = () => Promise.reject(Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' }))
  await expect(lookup(missing)).rejects.toThrow('logo:not-found')
  const refused = network({})
  refused.request = () => Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error('connect'), { code: 'ECONNREFUSED' }) }))
  await expect(lookup(refused)).rejects.toThrow('logo:unreachable')
  const slow = network({})
  slow.request = (_url, _addresses, _headers, signal) => new Promise((_resolve, reject) => {
    signal.addEventListener('abort', () => { reject(new Error('aborted')) })
  })
  await expect(findLogoCandidates('https://www.northline.example/', { ...limits, timeoutMs: 20 }, new AbortController().signal, slow))
    .rejects.toThrow('logo:timeout')
})

test('blurry small icons are dropped when a sharp one exists, and kept when they are all there is', async () => {
  const net = network({
    'https://www.northline.example/': html('<link rel="icon" href="/16.png" sizes="16x16"><link rel="icon" href="/32.png" sizes="32x32"><link rel="apple-touch-icon" href="/touch.png">'),
    'https://www.northline.example/16.png': { type: 'image/png', body: await png(16, '#ff0000') },
    'https://www.northline.example/32.png': { type: 'image/png', body: await png(32, '#0000ff') },
    'https://www.northline.example/touch.png': { type: 'image/png', body: await png(180) },
  })
  expect((await lookup(net)).map(item => item.sourceUrl)).toEqual(['https://www.northline.example/touch.png'])
  const small = network({
    'https://www.northline.example/': html('<link rel="icon" href="/16.png" sizes="16x16"><link rel="icon" href="/32.png" sizes="32x32">'),
    'https://www.northline.example/16.png': { type: 'image/png', body: await png(16, '#ff0000') },
    'https://www.northline.example/32.png': { type: 'image/png', body: await png(32, '#0000ff') },
  })
  expect((await lookup(small)).map(item => item.width)).toEqual([32, 16])
})

test('icons in one group are ordered by their real size, not their declared size', async () => {
  const net = network({
    'https://www.northline.example/': html('<link rel="apple-touch-icon" href="/claims-big.png" sizes="512x512"><link rel="apple-touch-icon" href="/real-big.png" sizes="120x120">'),
    'https://www.northline.example/claims-big.png': { type: 'image/png', body: await png(120, '#ff0000') },
    'https://www.northline.example/real-big.png': { type: 'image/png', body: await png(240) },
  })
  expect((await lookup(net)).map(item => item.sourceUrl)).toEqual(['https://www.northline.example/real-big.png', 'https://www.northline.example/claims-big.png'])
})

test('redrawing keeps only pixels and caps the longest side', async () => {
  const fromSvg = await normalizeLogo(svg)
  expect([fromSvg.width, fromSvg.height]).toEqual([256, 256])
  expect(fromSvg.png.includes(Buffer.from('script'))).toBe(false)
  const wide = await normalizeLogo(await sharp({ create: { width: 1024, height: 512, channels: 4, background: '#135331' } }).webp().toBuffer())
  expect([wide.width, wide.height]).toEqual([256, 128])
  expect(wide.sha256).toBe(createHash('sha256').update(wide.png).digest('hex'))
  await expect(normalizeLogo(await sharp(await png(64)).tiff().toBuffer())).rejects.toThrow('logo:unsupported')
  await expect(normalizeLogo(await png(8))).rejects.toThrow('logo:too-small')
  await expect(normalizeLogo(Buffer.from('nope'))).rejects.toThrow('logo:unreadable')
})

test('a saved logo is written to the partnership folder and read back only while it matches its record', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-logo-files-'))
  try {
    const file = new VaultPortfolioFile(root)
    const partner = createPartnership('real:northline' as PartnershipId, 'Northline Outdoors', calendarDate('2026-10-13'))
    await file.write(0, JSON.stringify({ ...(await file.read()), partners: [partner] }))
    const logos = new LogoFiles(root, limits.imageMaxBytes)
    const logo = await logos.save(partner.id, (await png(512)).toString('base64'), 'https://www.northline.example/android-512.png')
    expect(logo).toMatchObject({ mediaType: 'image/png', sourceUrl: 'https://www.northline.example/android-512.png' })
    const folder = (await findPartnershipFolder(vaultPaths(root), partner.id))!
    const saved = await readFile(join(folder, LOGO_FILE_NAME))
    expect((await sharp(saved).metadata()).width).toBe(256)
    expect(await logos.read(partner.id, logo)).toBe(saved.toString('base64'))
    await writeFile(join(folder, LOGO_FILE_NAME), await png(64, '#ff0000'))
    expect(await logos.read(partner.id, logo)).toBeNull()
    await rm(join(folder, LOGO_FILE_NAME))
    expect(await logos.read(partner.id, logo)).toBeNull()
    await symlink(join(root, 'outside.png'), join(folder, LOGO_FILE_NAME))
    await expect(logos.save(partner.id, (await png(64)).toString('base64'), null)).rejects.toThrow(/symbolic links/)
    await expect(logos.read(partner.id, logo)).rejects.toThrow(/symbolic links/)
    await expect(logos.save('real:missing', (await png(64)).toString('base64'), null)).rejects.toThrow(/not found/)
  } finally { await rm(root, { recursive: true, force: true }) }
})

test('uploaded image bytes must be canonical base64 within the size limit', () => {
  expect(decodeLogoUpload(Buffer.from('logo').toString('base64'), 10)).toEqual(Buffer.from('logo'))
  expect(() => decodeLogoUpload(Buffer.alloc(11).toString('base64'), 10)).toThrow('logo:too-large')
  expect(() => decodeLogoUpload('bG9nbw', 10)).toThrow('logo:unreadable')
  expect(() => decodeLogoUpload('', 10)).toThrow('logo:unreadable')
})

test('a large white logo does not hide a smaller usable one', async () => {
  const white = await sharp({ create: { width: 300, height: 100, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 0 } } })
    .composite([{ input: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="100"><rect x="20" y="20" width="260" height="60" fill="#fff"/></svg>') }])
    .png().toBuffer()
  const net = network({
    'https://www.northline.example/': html('<link rel="icon" href="/white.png" sizes="300x300"><link rel="icon" href="/small.png" sizes="48x48">'),
    'https://www.northline.example/white.png': { type: 'image/png', body: white },
    'https://www.northline.example/small.png': { type: 'image/png', body: await png(48) },
  })
  expect((await lookup(net)).map(item => item.sourceUrl)).toEqual(['https://www.northline.example/small.png'])
})

test('a site that turns away page visits still offers its conventional icons', async () => {
  const damaged = await png(48)
  const net = network({
    'https://www.northline.example/': { status: 403 },
    // Signature without its carriage return, as some sites serve it.
    'https://www.northline.example/favicon.ico': { type: 'image/x-icon', body: Buffer.concat([damaged.subarray(0, 4), damaged.subarray(5)]) },
  })
  const candidates = await lookup(net)
  expect(candidates.map(item => [item.sourceUrl, item.kind, item.width])).toEqual([['https://www.northline.example/favicon.ico', 'app-icon', 48]])
})
