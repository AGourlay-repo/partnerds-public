/** Folder access remains independent of canonical portfolio loading. */
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, test, vi } from 'vitest'
import { openNativePath } from '@deepseek-ai/dsh-native-command'
import Partnerds from '../src/index.ts'

vi.mock('@deepseek-ai/dsh-native-command', () => ({
  canOpenNativePath: () => true, nativeFileManager: () => 'Finder', openNativePath: vi.fn(),
}))

test('failed portfolio loading does not block folder information or opening', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-folder-access-'))
  const ctx = new Context()
  try {
    await mkdir(join(root, '.partnerds'))
    const path = join(root, '.partnerds', 'portfolio.json')
    await writeFile(path, '{broken')
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: root } as never))
    await expect(service.read()).rejects.toThrow()
    expect(JSON.parse(await service.storageInfo())).toMatchObject({ absolutePath: root, canOpen: true })
    const signal = new AbortController().signal
    await service.openDataFolder(signal)
    expect(openNativePath).toHaveBeenLastCalledWith(root, signal)
    expect(await readFile(path, 'utf8')).toBe('{broken')
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})

test('invalid directory configuration cannot expose or open a fallback folder', async () => {
  const ctx = new Context()
  const opener = vi.mocked(openNativePath)
  opener.mockClear()
  try {
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: 'relative' } as never))
    await expect(service.read()).rejects.toThrow(/absolute/)
    await expect(service.storageInfo()).rejects.toThrow(/absolute/)
    await expect(service.openDataFolder(new AbortController().signal)).rejects.toThrow(/absolute/)
    expect(opener).not.toHaveBeenCalled()
  } finally { await ctx.fiber.dispose() }
})
