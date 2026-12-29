/** Client composition: the Host's portfolio revision feeds the model through the generated Remote, and unloading stops polling. */
import { Context } from '@deepseek-ai/cordis'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { apply, inject } from '../src/client/index.ts'
import { emptyPortfolio } from '../src/schema.ts'

// The generated Remote contribution exists only in the built lib; the double below stands in for mounting it.
vi.mock('@deepseek-ai/dsh-experimental-partnerds/remote', () => ({ default: {} }))

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

type Reply = { ok: true; value: string } | { ok: false; error: Error }
const ok = (value: unknown): Reply => ({ ok: true, value: JSON.stringify(value) })
const failed: Reply = { ok: false, error: new Error('Host unreachable') }

/** A Context with the services `apply` injects, and a scripted `partnerds` Remote namespace. */
async function bench(revision: () => Reply, interval: () => Reply) {
  const ctx = new Context()
  const read = vi.fn(async () => ok(emptyPortfolio()))
  const portfolioRevision = vi.fn(async () => revision())
  const refreshInterval = vi.fn(async () => interval())
  const unmount = vi.fn(async () => {})
  const partnerds = { read, write: vi.fn(), portfolioRevision, refreshInterval }
  ctx.provide('remote', { $mount: async () => unmount, $host: { isLoopback: true }, partnerds })
  ctx.provide('remote.partnerds', partnerds)
  ctx.provide('slots', { inject: () => () => {}, register: () => () => {} })
  ctx.provide('layout', { selectPanel: vi.fn(), toggleSidebar: vi.fn() })
  ctx.provide('locale', { register: () => () => {} })
  const dispose = await apply(ctx)
  return { ctx, read, portfolioRevision, refreshInterval, unmount, dispose }
}

test('the client loads the portfolio, then polls the Host revision at the configured interval until unloaded', async () => {
  expect(inject).toEqual(['remote'])
  const { ctx, read, portfolioRevision, unmount, dispose } = await bench(() => ok({ revision: 0 }), () => ok({ refreshMs: 2500 }))
  await vi.advanceTimersByTimeAsync(0)
  expect(read).toHaveBeenCalledTimes(1)
  expect(portfolioRevision).toHaveBeenCalledTimes(0)
  await vi.advanceTimersByTimeAsync(2500)
  expect(portfolioRevision).toHaveBeenCalledTimes(1)

  await dispose()
  await ctx.fiber.dispose()
  await vi.advanceTimersByTimeAsync(10000)
  expect(portfolioRevision).toHaveBeenCalledTimes(1)
  expect(unmount).toHaveBeenCalledTimes(1)
})

test('polling continues after the Host rejects revision requests, because the interval does not depend on storage', async () => {
  const { ctx, portfolioRevision, dispose } = await bench(() => failed, () => ok({ refreshMs: 1000 }))
  await vi.advanceTimersByTimeAsync(3000)
  expect(portfolioRevision).toHaveBeenCalledTimes(3)
  await dispose()
  await ctx.fiber.dispose()
})

test('a Host that rejects the interval request leaves the portfolio loaded and polling stopped', async () => {
  const { ctx, read, portfolioRevision, refreshInterval, dispose } = await bench(() => ok({ revision: 0 }), () => failed)
  await vi.advanceTimersByTimeAsync(10000)
  expect(read).toHaveBeenCalledTimes(1)
  expect(refreshInterval).toHaveBeenCalledTimes(1)
  expect(portfolioRevision).toHaveBeenCalledTimes(0)
  await dispose()
  await ctx.fiber.dispose()
})
