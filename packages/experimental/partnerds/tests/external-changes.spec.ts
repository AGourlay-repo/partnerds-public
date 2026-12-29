/** The Host reports another program's portfolio changes, rebuilds readable copies for them, and validates the poll interval. */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { expect, test, vi } from 'vitest'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { PartnershipId } from '../src/domain.ts'
import Partnerds from '../src/index.ts'
import { parsePortfolio } from '../src/schema.ts'
import { VaultPortfolioFile, stableIdSuffix } from '../src/vault-storage.ts'

test('the poll interval defaults to three seconds and rejects less than 500 milliseconds', () => {
  expect(Partnerds.Config({} as never)).toMatchObject({ externalRefreshMs: 3000 })
  expect(Partnerds.Config({ externalRefreshMs: 500 } as never)).toMatchObject({ externalRefreshMs: 500 })
  expect(() => Partnerds.Config({ externalRefreshMs: 499 } as never)).toThrow()
  expect(() => Partnerds.Config({ externalRefreshMs: 1000.5 } as never)).toThrow()
})

test('portfolioRevision reports the stored revision, and projects a change made by another program', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-remote-revision-'))
  const ctx = new Context()
  try {
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: root, externalRefreshMs: 1200 } as never))
    expect(JSON.parse(await service.portfolioRevision())).toEqual({ revision: 0 })

    const path = join(root, '.partnerds', 'portfolio.json')
    const added = createPartnership('pal-added' as PartnershipId, 'Added By Pal', calendarDate('2026-10-08'))
    const external = { ...parsePortfolio(await readFile(path, 'utf8')), revision: 1, partners: [added] }
    await writeFile(path, JSON.stringify(external, null, 2) + '\n')
    expect(JSON.parse(await service.portfolioRevision())).toEqual({ revision: 1 })
    const folder = join(root, 'Partnerships', `Added By Pal--${stableIdSuffix(added.id)}`)
    expect(await readFile(join(folder, 'Partnership.md'), 'utf8')).toContain('# Added By Pal')
    expect(parsePortfolio(await service.read()).partners.map(item => item.name)).toEqual(['Added By Pal'])
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})

test('portfolioRevision rejects with a bad-request error when the stored portfolio is unusable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-remote-revision-bad-'))
  const ctx = new Context()
  try {
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: root } as never))
    await service.portfolioRevision()
    await writeFile(join(root, '.partnerds', 'portfolio.json'), '{broken')
    await expect(service.portfolioRevision()).rejects.toMatchObject({ code: 'gateway/bad-request' })
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})

test('portfolioRevision rejects with a bad-request error when the data folder is misconfigured', async () => {
  const ctx = new Context()
  try {
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: 'relative' } as never))
    await expect(service.portfolioRevision()).rejects.toMatchObject({ code: 'gateway/bad-request', message: 'Partnerds dataDirectory must be a non-empty absolute path.' })
  } finally { await ctx.fiber.dispose() }
})

test('portfolioRevision reports a failure that is not an Error by its text', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-remote-revision-text-'))
  const ctx = new Context()
  const refresh = vi.spyOn(VaultPortfolioFile.prototype, 'refreshProjection').mockRejectedValueOnce('disk full')
  try {
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: root } as never))
    await expect(service.portfolioRevision()).rejects.toMatchObject({ code: 'gateway/bad-request', message: 'disk full' })
  } finally { refresh.mockRestore(); await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})

test('refreshInterval answers with the configured interval while storage is unusable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-remote-interval-'))
  const ctx = new Context()
  try {
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: root, externalRefreshMs: 1200 } as never))
    await service.portfolioRevision()
    await writeFile(join(root, '.partnerds', 'portfolio.json'), '{broken')
    await expect(service.portfolioRevision()).rejects.toMatchObject({ code: 'gateway/bad-request' })
    expect(JSON.parse(await service.refreshInterval())).toEqual({ refreshMs: 1200 })
  } finally { await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})

test('refreshInterval answers with the default interval when the data folder is misconfigured', async () => {
  const ctx = new Context()
  try {
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: 'relative' } as never))
    expect(JSON.parse(await service.refreshInterval())).toEqual({ refreshMs: 3000 })
  } finally { await ctx.fiber.dispose() }
})

test('a startup that failed on a held writer lock retries on the next request once the lock is gone, sharing one attempt among concurrent callers', async () => {
  const root = await mkdtemp(join(tmpdir(), 'partnerds-startup-lock-'))
  const ctx = new Context()
  const ready = vi.spyOn(VaultPortfolioFile.prototype, 'ready')
  try {
    await mkdir(join(root, '.partnerds'), { recursive: true })
    const lock = join(root, '.partnerds', 'portfolio.json.lock')
    await writeFile(lock, '99999\n', { mode: 0o600, flag: 'wx' })
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: root } as never))
    const held = [service.read(), service.portfolioRevision()]
    await expect(held[0]).rejects.toThrow(/timed out waiting for the writer lock/)
    await expect(held[1]).rejects.toMatchObject({ code: 'gateway/bad-request', message: expect.stringContaining('timed out') as string })
    expect(ready).toHaveBeenCalledTimes(1)

    await rm(lock)
    expect(parsePortfolio(await service.read()).revision).toBe(0)
    expect(JSON.parse(await service.portfolioRevision())).toEqual({ revision: 0 })
    expect(ready).toHaveBeenCalledTimes(2)
  } finally { ready.mockRestore(); await ctx.fiber.dispose(); await rm(root, { recursive: true, force: true }) }
})

test('a startup that failed because the data folder could not be created retries once it can', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'partnerds-startup-folder-'))
  const ctx = new Context()
  try {
    await writeFile(join(parent, 'drive'), 'not a folder')
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: join(parent, 'drive', 'Partnerds') } as never))
    await expect(service.read()).rejects.toThrow()
    await expect(service.portfolioRevision()).rejects.toMatchObject({ code: 'gateway/bad-request' })
    await rm(join(parent, 'drive'))
    expect(JSON.parse(await service.portfolioRevision())).toEqual({ revision: 0 })
    expect(parsePortfolio(await service.read()).partners).toEqual([])
  } finally { await ctx.fiber.dispose(); await rm(parent, { recursive: true, force: true }) }
})
