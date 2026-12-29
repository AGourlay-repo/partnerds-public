/** The client asks the Host about external portfolio changes at the configured interval, and stops when the plugin unloads. */
import { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { watchExternalChanges } from '../src/client/external-refresh.ts'
import { PortfolioModel } from '../src/client/model.ts'
import { emptyPortfolio } from '../src/schema.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

/** What the Host answers: the interval, or an error for each of the two requests. */
interface Answers { interval: number | Error; revision: number | Error }

/** A model whose Host answers are controllable, counting `refreshInterval` and `portfolioRevision` calls. */
function hostModel(answers: () => Answers) {
  const asked = vi.fn()
  const intervalAsked = vi.fn()
  const model = new PortfolioModel({
    read: async () => JSON.stringify(emptyPortfolio()),
    write: async () => '',
    revision: async () => {
      asked()
      const { revision } = answers()
      if (revision instanceof Error) throw revision
      return JSON.stringify({ revision })
    },
    interval: async () => {
      intervalAsked()
      const { interval } = answers()
      if (interval instanceof Error) throw interval
      return JSON.stringify({ refreshMs: interval })
    },
  })
  return { model, asked, intervalAsked }
}

test('polling asks at the interval the Host configured, and stops when the plugin unloads', async () => {
  const ctx = new Context()
  const { model, asked } = hostModel(() => ({ interval: 1500, revision: 0 }))
  watchExternalChanges(ctx, model)
  await vi.advanceTimersByTimeAsync(1499)
  expect(asked).toHaveBeenCalledTimes(0)
  await vi.advanceTimersByTimeAsync(1)
  expect(asked).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(3000)
  expect(asked).toHaveBeenCalledTimes(3)

  await ctx.fiber.dispose()
  await vi.advanceTimersByTimeAsync(10000)
  expect(asked).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(0)
})

test('polling keeps its timer through storage failures, shows the error, and clears it when storage returns', async () => {
  const ctx = new Context()
  let revision: number | Error = new Error('Storage is unavailable')
  const { model, asked } = hostModel(() => ({ interval: 1000, revision }))
  watchExternalChanges(ctx, model)
  await vi.advanceTimersByTimeAsync(3000)
  expect(asked).toHaveBeenCalledTimes(3)
  expect(model.snapshot.getSnapshot().error).toContain('Storage is unavailable')

  revision = 0
  await vi.advanceTimersByTimeAsync(1000)
  expect(asked).toHaveBeenCalledTimes(4)
  expect(model.snapshot.getSnapshot().error).toBeNull()
  await ctx.fiber.dispose()
})

test('a reconnect picks up a changed interval without doubling the timers', async () => {
  const ctx = new Context()
  let interval = 1000
  const { model, asked } = hostModel(() => ({ interval, revision: 0 }))
  watchExternalChanges(ctx, model)
  await vi.advanceTimersByTimeAsync(1000)
  expect(asked).toHaveBeenCalledTimes(1)

  interval = 4000
  ctx.emit('connection/reset')
  await vi.advanceTimersByTimeAsync(0)
  expect(vi.getTimerCount()).toBe(1)
  await vi.advanceTimersByTimeAsync(3999)
  expect(asked).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(1)
  expect(asked).toHaveBeenCalledTimes(2)
  await ctx.fiber.dispose()
})

test('a Host that could not be asked for the interval at startup starts polling after the next reconnect', async () => {
  const ctx = new Context()
  let interval: number | Error = new Error('Host unreachable')
  const { model, asked, intervalAsked } = hostModel(() => ({ interval, revision: 0 }))
  watchExternalChanges(ctx, model)
  await vi.advanceTimersByTimeAsync(60000)
  expect(intervalAsked).toHaveBeenCalledTimes(1)
  expect(asked).toHaveBeenCalledTimes(0)
  expect(vi.getTimerCount()).toBe(0)

  interval = 2000
  ctx.emit('connection/reset')
  await vi.advanceTimersByTimeAsync(2000)
  expect(asked).toHaveBeenCalledTimes(1)
  await ctx.fiber.dispose()
})

test('unloading while the interval answer is pending never starts the timer', async () => {
  const ctx = new Context()
  const { model, intervalAsked } = hostModel(() => ({ interval: 1000, revision: 0 }))
  watchExternalChanges(ctx, model)
  const disposing = ctx.fiber.dispose()
  await vi.advanceTimersByTimeAsync(0)
  await disposing
  expect(intervalAsked).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
  await vi.advanceTimersByTimeAsync(5000)
  expect(vi.getTimerCount()).toBe(0)
})
