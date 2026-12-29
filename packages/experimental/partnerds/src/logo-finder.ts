/** Logo images a public website publishes, downloaded over address-checked connections and redrawn as small PNGs. */
import { createHash } from 'node:crypto'
import { parse, serializeOuter } from 'parse5'
import type { DefaultTreeAdapterMap } from 'parse5'
import sharp from 'sharp'
import { publicHttpNetwork } from '@deepseek-ai/dsh-web-fetch-http'
import type { PinnedResponse, PublicAddress } from '@deepseek-ai/dsh-web-fetch-http'
import { isCanonicalWebsite } from './domain.ts'
import type { LogoProblem } from './domain.ts'

/** Longest side, in pixels, of a saved logo. */
export const LOGO_SIZE = 256
/** Shortest side, in pixels, a usable logo may have after redrawing. */
export const LOGO_MIN_SIZE = 16
/** Longest side, in pixels, from which a candidate counts as sharp; smaller candidates are dropped when a sharp one exists. */
export const LOGO_SHARP_SIZE = 96
const MAX_REDIRECTS = 3
const MAX_INPUT_PIXELS = 25_000_000
const IMAGE_FORMATS = new Set(['png', 'jpeg', 'webp', 'gif', 'svg'])
const USER_AGENT = 'Partnerds logo lookup (+https://partnerds.ing)'
/** PNG signature missing the carriage return between `PNG` and the line feed. */
const DAMAGED_PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0a, 0x1a, 0x0a])

/** Deployment limits for one logo lookup. */
export interface LogoLookupLimits {
  /** Deadline for the whole lookup in milliseconds. */
  timeoutMs: number
  /** Bytes of a homepage or web app manifest read; later bytes are ignored. */
  pageMaxBytes: number
  /** Largest image download in bytes; larger images are skipped. */
  imageMaxBytes: number
  /** Most images downloaded per lookup. */
  maxCandidates: number
}

/** Failure carrying a {@link LogoProblem}; its message is `logo:<problem>` so the code survives the Remote transport. */
export class LogoError extends Error {
  /** @param problem - Failure code. */
  constructor(readonly problem: LogoProblem) { super(`logo:${problem}`) }
}

/** Address resolution and pinned GET requests; tests replace both. */
export interface LogoNetwork {
  resolve(hostname: string, signal: AbortSignal): Promise<PublicAddress[]>
  request(url: URL, addresses: readonly PublicAddress[], headers: Record<string, string>, signal: AbortSignal): Promise<PinnedResponse>
}

/** Production network: every hop resolves to public addresses and connects only to them. */
export const publicLogoNetwork: LogoNetwork = {
  resolve: (hostname, signal) => publicHttpNetwork.resolve(hostname, signal),
  request: (url, addresses, headers, signal) => publicHttpNetwork.request(url, addresses, headers, signal),
}

/** Where on the website a candidate was found. */
export type LogoKind = 'logo' | 'icon' | 'app-icon' | 'share'

/** Kind of each link rank, in preference order: header logos, SVG icons, app icons, other icons, the conventional app icon, and
 * share images. */
const RANK_KINDS = ['logo', 'icon', 'app-icon', 'icon', 'app-icon', 'share'] as const satisfies readonly LogoKind[]
/** Most header logo images and inline SVG logos read from one homepage. */
const MAX_HEADER_IMAGES = 3
const MAX_INLINE_LOGOS = 2
const MAX_INLINE_SVG_BYTES = 200_000
/** Largest mean thumbnail difference, out of 255, at which two candidates count as the same picture. */
const SAME_PICTURE_DISTANCE = 12
/** Spread of each colour channel, out of 255, under which a near-white picture counts as blank. */
const BLANK_STDEV = 6
/** Mean of every colour channel, out of 255, above which a near-uniform picture counts as blank white. */
const BLANK_MEAN = 235
const LOGO_WORDS = /logo|wordmark/i
/** Sections whose logos belong to other organizations. */
const OTHER_BRANDS = /partner|sponsor|client|customer|carousel|marquee|supporter/i

/** One redrawn image the user may choose as a partner logo. */
export interface LogoCandidate {
  /** Https address the original image was downloaded from; an inline SVG uses the page address with a `#logo-` fragment. */
  sourceUrl: string
  kind: LogoKind
  /** Base64 PNG bytes. */
  base64: string
  width: number
  height: number
}

/** Redrawn PNG bytes and their pixel dimensions. */
export interface NormalizedLogo {
  png: Buffer
  width: number
  height: number
  /** Lowercase hexadecimal SHA-256 of `png`. */
  sha256: string
}

/** Decode an image and redraw it as a PNG no larger than {@link LOGO_SIZE} on either side.
 * Redrawing discards metadata, animation frames, and SVG scripts and links, so only pixels are kept.
 * @param bytes - PNG, JPEG, WebP, GIF, or SVG bytes.
 * @returns PNG bytes; other formats, undecodable data, and images under {@link LOGO_MIN_SIZE} pixels throw a {@link LogoError}.
 */
export async function normalizeLogo(bytes: Buffer): Promise<NormalizedLogo> {
  // Some sites serve a PNG whose signature lost its carriage return in a line-ending conversion; the rest of the file is intact.
  if (bytes.subarray(0, 7).equals(DAMAGED_PNG_SIGNATURE)) {
    bytes = Buffer.concat([bytes.subarray(0, 4), Buffer.from([0x0d]), bytes.subarray(4)])
  }
  const options = { failOn: 'error', limitInputPixels: MAX_INPUT_PIXELS, animated: false } as const
  const metadata = await sharp(bytes, options).metadata().catch(() => { throw new LogoError('unreadable') })
  if (!IMAGE_FORMATS.has(metadata.format)) throw new LogoError('unsupported')
  // SVG renders at 72 dpi by default; scale the density so the longest side renders at the saved size instead of being enlarged afterwards.
  const density = metadata.format === 'svg'
    ? Math.min(2400, Math.max(1, 72 * LOGO_SIZE / Math.max(metadata.width, metadata.height, 1)))
    : undefined
  const image = sharp(bytes, { ...options, ...(density === undefined ? {} : { density }) })
    .resize(LOGO_SIZE, LOGO_SIZE, { fit: 'inside', withoutEnlargement: true, kernel: 'lanczos3' })
  // Shrinking a raster softens edges; a light sharpen restores them. SVG already renders at the saved size.
  const shrunk = density === undefined && Math.max(metadata.width, metadata.height) > LOGO_SIZE
  const { data, info } = await (shrunk ? image.sharpen({ sigma: 0.5 }) : image)
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer({ resolveWithObject: true })
    .catch(() => { throw new LogoError('unreadable') })
  if (info.width < LOGO_MIN_SIZE || info.height < LOGO_MIN_SIZE) throw new LogoError('too-small')
  return { png: data, width: info.width, height: info.height, sha256: createHash('sha256').update(data).digest('hex') }
}

/** Find, download, and redraw the logo images a website publishes in its homepage and web app manifest.
 * @param website - Canonical public https website.
 * @param limits - Lookup deadline, byte caps, and candidate count.
 * @param signal - Caller cancellation.
 * @param network - Address-checked transport.
 * @returns Distinct candidates in preference order: header logos, SVG icons, app icons, other icons, then share images, each group
 * largest first. Candidates under {@link LOGO_SHARP_SIZE} pixels are dropped when a larger one exists, and a picture that looks the
 * same as an earlier candidate at another size is listed once.
 * A homepage that cannot be read throws a {@link LogoError}; an image that fails to download or decode is left out.
 */
export async function findLogoCandidates(
  website: string, limits: LogoLookupLimits, signal: AbortSignal, network: LogoNetwork = publicLogoNetwork,
): Promise<LogoCandidate[]> {
  if (!isCanonicalWebsite(website)) throw new LogoError('invalid')
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(limits.timeoutMs)])
  let page: Awaited<ReturnType<typeof download>>
  try {
    page = await download(new URL(website), 'text/html,application/xhtml+xml', limits.pageMaxBytes, 'truncate', network, deadline)
  } catch (error) {
    const problem = homepageProblem(error, deadline)
    if (problem.problem !== 'refused') throw problem
    // Sites that turn away automatic page visits often still serve their conventional icons.
    const icons = await chooseCandidates([
      { url: new URL('/apple-touch-icon.png', website), rank: 4, size: 180 },
      { url: new URL('/favicon.ico', website), rank: 4, size: 0 },
    ], limits, network, deadline)
    if (icons.length === 0) throw problem
    return icons
  }
  if (!/^\s*(text\/html|application\/xhtml\+xml)\b/i.test(page.contentType ?? '')) throw new LogoError('not-page')
  const found = pageLogoLinks(page.bytes.toString('utf8'), page.url)
  const manifest = found.manifest === null ? [] : await manifestLogoLinks(found.manifest, limits, network, deadline).catch(() => [])
  const links = [...found.links, ...manifest]
  if (!links.some(link => link.rank >= 1 && link.rank <= 3)) links.push({ url: new URL('/apple-touch-icon.png', page.url), rank: 4, size: 180 })
  return chooseCandidates(links, limits, network, deadline)
}

/** Download, redraw, and order logo links into the candidates offered to the user.
 * Pictures that vanish on the white logo tile are left out before blurry ones are weighed, so a large white logo never hides a
 * smaller usable one.
 * @param links - Logo links in any order.
 * @param limits - Deployment limits.
 * @param network - Address-checked transport.
 * @param deadline - Lookup deadline and caller cancellation.
 * @returns Distinct candidates in preference order; an image that fails to download or decode is left out.
 */
async function chooseCandidates(
  links: LogoLink[], limits: LogoLookupLimits, network: LogoNetwork, deadline: AbortSignal,
): Promise<LogoCandidate[]> {
  const ordered = [...new Map(links.sort((a, b) => a.rank - b.rank || b.size - a.size).map(link => [link.url.href, link])).values()]
  const settled = await Promise.allSettled(ordered.slice(0, limits.maxCandidates).map(async (link) => {
    const bytes = link.inline ?? (await download(link.url, 'image/*', limits.imageMaxBytes, 'reject', network, deadline)).bytes
    return { link, logo: await normalizeLogo(bytes) }
  }))
  const seen = new Set<string>()
  const decoded: { link: LogoLink; logo: NormalizedLogo }[] = []
  for (const result of settled) {
    if (result.status !== 'fulfilled' || seen.has(result.value.logo.sha256)) continue
    seen.add(result.value.logo.sha256)
    decoded.push(result.value)
  }
  const decodedLooks = await Promise.all(decoded.map(item => appearance(item.logo.png)))
  const kept = decoded.flatMap((item, index) => {
    const look = decodedLooks[index] ?? null
    return look === null ? [] : [{ ...item, look }]
  })
  const side = (logo: NormalizedLogo) => Math.max(logo.width, logo.height)
  const anySharp = kept.some(item => side(item.logo) >= LOGO_SHARP_SIZE)
  const sorted = kept.filter(item => !anySharp || side(item.logo) >= LOGO_SHARP_SIZE)
    .sort((a, b) => a.link.rank - b.link.rank || side(b.logo) - side(a.logo))
  const shown: Buffer[] = []
  const candidates: LogoCandidate[] = []
  sorted.forEach(({ link, logo, look }) => {
    if (shown.some(earlier => pictureDistance(earlier, look) <= SAME_PICTURE_DISTANCE)) return
    shown.push(look)
    candidates.push({
      sourceUrl: link.url.href, kind: RANK_KINDS.at(link.rank) ?? 'icon', base64: logo.png.toString('base64'), width: logo.width, height: logo.height,
    })
  })
  return candidates
}

/** How a candidate looks on the white tile Partnerds shows logos on.
 * @param png - Redrawn candidate.
 * @returns 16 by 16 grey thumbnail of the picture with its surrounding margin trimmed, so the same mark at another size or padding
 * matches; null when the picture is near-uniform white, such as a white logo made for a dark header.
 */
async function appearance(png: Buffer): Promise<Buffer | null> {
  // Statistics describe the input image, so the white-flattened picture is encoded first.
  const flattened = await sharp(png).flatten({ background: '#ffffff' }).png().toBuffer()
  const { channels } = await sharp(flattened).stats()
  if (channels.slice(0, 3).every(channel => channel.stdev < BLANK_STDEV && channel.mean > BLANK_MEAN)) return null
  const onWhite = await sharp(flattened).greyscale().png().toBuffer()
  const trimmed = await sharp(onWhite).trim({ background: '#ffffff', threshold: 24 }).toBuffer().catch(() => onWhite)
  return sharp(trimmed).resize(16, 16, { fit: 'fill' }).raw().toBuffer()
}

/** Mean brightness difference, out of 255, between two thumbnails from {@link appearance}. */
function pictureDistance(a: Buffer, b: Buffer): number {
  return a.reduce((total, value, index) => total + Math.abs(value - (b[index] ?? value)), 0) / a.length
}

/** Classify a homepage download failure for the user.
 * @param error - Failure from {@link download} or the address-checked transport.
 * @param deadline - Lookup deadline and caller cancellation.
 * @returns Lookup failure with its problem code.
 */
function homepageProblem(error: unknown, deadline: AbortSignal): LogoError {
  if (error instanceof LogoError) return error
  if (deadline.aborted) return new LogoError('timeout')
  const codes: unknown[] = []
  for (let cause: unknown = error; cause instanceof Error && codes.length < 5; cause = cause.cause) {
    codes.push((cause as { code?: unknown }).code)
  }
  if (codes.includes('WEB_BLOCKED_URL')) return new LogoError('private')
  if (codes.some(code => code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'ENODATA') || /resolved to no addresses/.test(String(error))) {
    return new LogoError('not-found')
  }
  return new LogoError('unreachable')
}

interface LogoLink {
  url: URL
  /** SVG markup of a logo drawn inside the page; downloaded links have none. */
  inline?: Buffer
  /** Lower ranks are preferred. */
  rank: number
  /** Declared longest side in pixels; 0 when unknown. */
  size: number
}

type Element = DefaultTreeAdapterMap['element']
type Node = DefaultTreeAdapterMap['node']

/** Collect header logo, icon, app icon, share image, and manifest links from a homepage.
 * @param html - Homepage markup.
 * @param pageUrl - Final homepage address, used to resolve relative links.
 * @returns Https image links and the https manifest address, if any.
 */
export function pageLogoLinks(html: string, pageUrl: URL): { links: LogoLink[]; manifest: URL | null } {
  const elements: Element[] = []
  const visit = (node: Node): void => {
    if ('tagName' in node) elements.push(node)
    if ('childNodes' in node) node.childNodes.forEach(visit)
    if ('content' in node) visit(node.content)
  }
  visit(parse(html))
  const attribute = (element: Element, name: string) => element.attrs.find(attr => attr.name === name)?.value ?? ''
  const baseHref = elements.find(element => element.tagName === 'base' && attribute(element, 'href'))
  const base = (baseHref && httpsUrl(attribute(baseHref, 'href'), pageUrl)) || pageUrl
  const links: LogoLink[] = []
  let manifest: URL | null = null
  let headerImages = 0
  let inlineLogos = 0
  for (const element of elements) {
    if (element.tagName === 'img' && headerImages < MAX_HEADER_IMAGES && isSiteLogo(element)) {
      const url = httpsUrl(attribute(element, 'src') || attribute(element, 'data-src'), base)
      if (url && !links.some(link => link.url.href === url.href)) {
        headerImages++
        links.push({ url, rank: 0, size: Number.parseInt(attribute(element, 'width'), 10) || 0 })
      }
      continue
    }
    if (element.tagName === 'svg' && inlineLogos < MAX_INLINE_LOGOS && isSiteLogo(element)) {
      const markup = serializeOuter(element)
      if (markup.length <= MAX_INLINE_SVG_BYTES) {
        inlineLogos++
        const svg = /\sxmlns=/.test(markup.slice(0, markup.indexOf('>'))) ? markup : markup.replace(/^<svg/, '<svg xmlns="http://www.w3.org/2000/svg"')
        links.push({ url: new URL(`#logo-${inlineLogos}`, pageUrl), rank: 0, size: 0, inline: Buffer.from(svg) })
      }
      continue
    }
    if (element.tagName === 'link') {
      const rel = attribute(element, 'rel').toLowerCase().split(/\s+/)
      const url = httpsUrl(attribute(element, 'href'), base)
      if (!url) continue
      if (rel.includes('manifest')) manifest ??= url
      else if (rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed')) links.push({ url, rank: 2, size: largestSize(attribute(element, 'sizes')) || 180 })
      else if (rel.includes('icon')) {
        const svg = attribute(element, 'type').toLowerCase() === 'image/svg+xml' || url.pathname.toLowerCase().endsWith('.svg')
        links.push({ url, rank: svg ? 1 : 3, size: largestSize(attribute(element, 'sizes')) })
      }
    } else if (element.tagName === 'meta' && ['og:image', 'og:image:secure_url', 'og:logo'].includes(attribute(element, 'property').toLowerCase())) {
      const url = httpsUrl(attribute(element, 'content'), base)
      if (url) links.push({ url, rank: 5, size: 0 })
    }
  }
  return { links, manifest }
}

/** Whether an image or inline SVG is the site's own logo: it, or a close ancestor, is named as a logo or word mark, and no ancestor
 * within six levels is a section of partner, sponsor, or client logos. Alt text is ignored because photographs often describe a
 * logo they show. */
function isSiteLogo(element: Element): boolean {
  const named = (node: Element, names: readonly string[]) => node.attrs.filter(attr => names.includes(attr.name)).map(attr => attr.value).join(' ')
  let own = LOGO_WORDS.test(named(element, ['class', 'id', 'src', 'data-src', 'elementtiming', 'aria-label', 'title']))
  let parent = element.parentNode
  for (let depth = 0; depth < 6 && parent && 'tagName' in parent; depth++, parent = parent.parentNode) {
    const label = named(parent, ['class', 'id', 'aria-label'])
    if (OTHER_BRANDS.test(label)) return false
    if (depth < 3 && LOGO_WORDS.test(label)) own = true
  }
  return own
}

/** Read app icons from a web app manifest; monochrome icons are skipped. */
async function manifestLogoLinks(url: URL, limits: LogoLookupLimits, network: LogoNetwork, signal: AbortSignal): Promise<LogoLink[]> {
  const response = await download(url, 'application/manifest+json,application/json', limits.pageMaxBytes, 'reject', network, signal)
  const value: unknown = JSON.parse(response.bytes.toString('utf8'))
  const icons = typeof value === 'object' && value !== null && 'icons' in value && Array.isArray(value.icons) ? value.icons as unknown[] : []
  const links: LogoLink[] = []
  for (const icon of icons) {
    if (typeof icon !== 'object' || icon === null) continue
    const { src, sizes, purpose } = icon as Record<string, unknown>
    if (typeof src !== 'string' || (typeof purpose === 'string' && purpose.split(/\s+/).includes('monochrome'))) continue
    const iconUrl = httpsUrl(src, response.url)
    if (iconUrl) links.push({ url: iconUrl, rank: 2, size: largestSize(typeof sizes === 'string' ? sizes : '') })
  }
  return links
}

/** Resolve a link and keep it only when it is an https address without credentials. */
function httpsUrl(href: string, base: URL): URL | null {
  if (!href.trim() || !URL.canParse(href.trim(), base)) return null
  const url = new URL(href.trim(), base)
  return url.protocol === 'https:' && !url.username && !url.password ? url : null
}

/** Longest side among `sizes` tokens such as `32x32 192x192`; `any` and malformed tokens count as 0. */
function largestSize(sizes: string): number {
  const matches = sizes.toLowerCase().split(/\s+/).map(token => /^(\d+)x(\d+)$/.exec(token)).filter(match => match !== null)
  return Math.max(0, ...matches.map(match => Math.max(Number(match[1]), Number(match[2]))))
}

/** GET an https address over a pinned connection.
 * Up to {@link MAX_REDIRECTS} https redirects are followed, each repeating the address checks.
 * @param url - Https address.
 * @param accept - `Accept` header.
 * @param maxBytes - Body byte cap.
 * @param overflow - Whether a body past the cap is cut short or rejected.
 * @param network - Address-checked transport.
 * @param signal - Lookup deadline and caller cancellation.
 * @returns Final address, content type, and body bytes of a 2xx response; other statuses throw.
 */
async function download(
  url: URL, accept: string, maxBytes: number, overflow: 'truncate' | 'reject', network: LogoNetwork, signal: AbortSignal,
): Promise<{ url: URL; contentType: string | null; bytes: Buffer }> {
  let current = url
  for (let hop = 0; ; hop++) {
    if (current.protocol !== 'https:' || current.username || current.password) throw new LogoError('private')
    const addresses = await network.resolve(current.hostname, signal)
    const request = await network.request(current, addresses, { accept, 'user-agent': USER_AGENT }, signal)
    try {
      const { response } = request
      const location = response.headers.get('location')
      if ([301, 302, 303, 307, 308].includes(response.status) && location !== null) {
        await response.body?.cancel()
        if (hop >= MAX_REDIRECTS || !URL.canParse(location, current)) throw new LogoError('redirects')
        current = new URL(location, current)
        continue
      }
      if (response.status < 200 || response.status > 299) {
        await response.body?.cancel()
        const { status } = response
        throw new LogoError(status === 404 || status === 410 ? 'page-missing' : [401, 403, 429].includes(status) ? 'refused' : 'site-error')
      }
      const declared = Number(response.headers.get('content-length') ?? Number.NaN)
      if (overflow === 'reject' && declared > maxBytes) {
        await response.body?.cancel()
        throw new LogoError('too-large')
      }
      return { url: current, contentType: response.headers.get('content-type'), bytes: await readCapped(response, maxBytes, overflow) }
    } finally {
      await request.close()
    }
  }
}

/** Read a body up to `maxBytes`, cutting it short or rejecting when it grows past the cap. */
async function readCapped(response: PinnedResponse['response'], maxBytes: number, overflow: 'truncate' | 'reject'): Promise<Buffer> {
  if (response.body === null) return Buffer.alloc(0)
  const chunks: Uint8Array[] = []
  let total = 0
  // Undici types body chunks as `any`; Fetch guarantees they are Uint8Array.
  const reader = response.body.getReader() as ReadableStreamDefaultReader<Uint8Array>
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (total + value.byteLength > maxBytes) {
        if (overflow === 'reject') throw new LogoError('too-large')
        chunks.push(value.subarray(0, maxBytes - total))
        total = maxBytes
        break
      }
      chunks.push(value)
      total += value.byteLength
    }
  } finally {
    // Cancelling after a completed or abandoned read only releases the connection; the bytes already read are kept.
    await reader.cancel().catch(() => undefined)
  }
  return Buffer.concat(chunks, total)
}
