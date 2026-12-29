import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const DIST_ROOT = fileURLToPath(new URL('../dist', import.meta.url))

it('ships Partnerds mobile web metadata without DeepSeek install or Smart App Banner prompts', async () => {
  const index = await readFile(join(DIST_ROOT, 'index.html'), 'utf8')
  expect(index).toContain('<title>Partnerds</title>')
  expect(index).toContain('<meta name="apple-mobile-web-app-title" content="Partnerds" />')
  expect(index).not.toMatch(/<link\b[^>]*rel=["']manifest["']/i)
  expect(index).not.toMatch(/apple-itunes-app/i)
  expect(index).not.toMatch(/DeepSeek/i)
  expect(index).not.toMatch(/DSH Local Build/i)

  const manifestText = await readFile(join(DIST_ROOT, 'manifest.webmanifest'), 'utf8')
  expect(manifestText).not.toMatch(/DeepSeek/i)
  expect(manifestText).not.toMatch(/\bDSH\b/)
  const manifest: unknown = JSON.parse(manifestText)
  expect(manifest).toEqual({
    id: '/',
    name: 'Partnerds',
    short_name: 'Partnerds',
    start_url: '/',
    scope: '/',
    display: 'browser',
    icons: [{
      src: '/favicon.svg',
      sizes: 'any',
      type: 'image/svg+xml',
      purpose: 'any',
    }],
  })
})

it('ships a favicon that switches to a light mark under dark color scheme', async () => {
  const favicon = await readFile(join(DIST_ROOT, 'favicon.svg'), 'utf8')
  // The light fill must live inside the dark-scheme media query, so the icon
  // stays black in light mode and only turns white under a dark scheme.
  expect(favicon).toMatch(/@media \(prefers-color-scheme: dark\)\s*{\s*path\s*{[^}]*fill:\s*#fff/i)
  expect(favicon).toContain('fill="#000"')
})
