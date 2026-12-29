/** Sanitized Partnerds HTML head and manifest metadata preventing DeepSeek mobile install prompts. */

/** Clean Partnerds web app manifest with non-installable `browser` display and zero DeepSeek strings. */
export const PARTNERDS_WEB_MANIFEST = JSON.stringify({
  id: '/',
  name: 'Partnerds',
  short_name: 'Partnerds',
  start_url: '/',
  scope: '/',
  display: 'browser',
  icons: [
    {
      src: '/favicon.svg',
      sizes: 'any',
      type: 'image/svg+xml',
      purpose: 'any',
    },
  ],
}, null, 2) + '\n'

const MANIFEST_LINK_PATTERN = /<link\b[^>]*\brel\s*=\s*["']?manifest["']?[^>]*>\s*/gi
const SMART_BANNER_PATTERN = /<meta\b[^>]*\bname\s*=\s*["']?apple-itunes-app["']?[^>]*>\s*/gi
const APPLE_TITLE_PATTERN = /<meta\b[^>]*\bname\s*=\s*["']?apple-mobile-web-app-title["']?[^>]*>/i
const TITLE_TAG_PATTERN = /<title>[\s\S]*?<\/title>/i

/** Rewrite served HTML head metadata for Partnerds and strip manifest/Smart-App-Banner prompts.
 * @param html - Raw or injected index.html string served by the host web server.
 * @returns Sanitized HTML titled `Partnerds` with `apple-mobile-web-app-title` and no install prompt tags.
 */
export function applyPartnerdsIndexMetadata(html: string): string {
  let out = html
    .replace(MANIFEST_LINK_PATTERN, '')
    .replace(SMART_BANNER_PATTERN, '')
  if (TITLE_TAG_PATTERN.test(out)) {
    out = out.replace(TITLE_TAG_PATTERN, '<title>Partnerds</title>')
  } else {
    out = out.replace(/<head(?:\s[^>]*)?>/i, open => `${open}<title>Partnerds</title>`)
  }
  if (APPLE_TITLE_PATTERN.test(out)) {
    out = out.replace(APPLE_TITLE_PATTERN, '<meta name="apple-mobile-web-app-title" content="Partnerds" />')
  } else {
    out = out.replace(/<head(?:\s[^>]*)?>/i, open => `${open}<meta name="apple-mobile-web-app-title" content="Partnerds" />`)
  }
  return out
}
