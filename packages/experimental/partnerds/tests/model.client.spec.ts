/** Client projection, example isolation, and visible portfolio output. */
import { expect, test, vi } from 'vitest'
import { PortfolioModel } from '../src/client/model.ts'
import type { PortfolioTransport } from '../src/client/model.ts'
import { emptyPortfolio, parsePortfolio } from '../src/schema.ts'
import type { PortfolioDocument } from '../src/schema.ts'
import { calendarDate, partnershipAttention, portfolioGrowth, stageAt } from '../src/domain.ts'

/** The Host's `portfolioRevision` answer. */
function revisionJson(revision: number): string { return JSON.stringify({ revision }) }
const intervalJson = (refreshMs = 3000): string => JSON.stringify({ refreshMs })

test('example edits never invoke real storage', async () => {
  let writes = 0
  const model = new PortfolioModel({ read: async () => JSON.stringify(emptyPortfolio()), write: async () => { writes++; throw new Error('unexpected') }, revision: async () => revisionJson(0), interval: async () => intervalJson() })
  await model.load()
  model.setExamples([])
  expect(model.snapshot.getSnapshot().examples).toEqual([])
  expect(model.snapshot.getSnapshot().document).toEqual(emptyPortfolio())
  expect(writes).toBe(0)
})

test('failed saves retain the last durable document and expose an error', async () => {
  const model = new PortfolioModel({ read: async () => JSON.stringify(emptyPortfolio()), write: async () => { throw new Error('Portfolio changed') }, revision: async () => revisionJson(0), interval: async () => intervalJson() })
  await model.load()
  expect(await model.save({ ...emptyPortfolio(), view: { ...emptyPortfolio().view, group: 'attention', growth: false, health: false } })).toBe(false)
  expect(model.snapshot.getSnapshot().document).toEqual(emptyPortfolio())
  expect(model.snapshot.getSnapshot().busy).toBe(false)
  expect(model.snapshot.getSnapshot().error).toContain('Portfolio changed')
})

test('a read completing after disposal cannot publish', async () => {
  let finish!: (value: string) => void
  const model = new PortfolioModel({ read: () => new Promise((resolve) => { finish = resolve }), write: async () => '', revision: async () => revisionJson(0), interval: async () => intervalJson() })
  const pending = model.load()
  model.dispose()
  finish(JSON.stringify({ ...emptyPortfolio(), revision: 9 }))
  await pending
  expect(model.snapshot.getSnapshot().document.revision).toBe(0)
})

test('the fictional portfolio has reproducible visible stages, attention, and growth', () => {
  const model = new PortfolioModel({ read: async () => '', write: async () => '', revision: async () => revisionJson(0), interval: async () => intervalJson() })
  const partners = model.snapshot.getSnapshot().examples
  const today = calendarDate('2026-09-11')
  expect({
    rows: partners.map(partner => ({
      name: partner.name,
      example: partner.example,
      stage: stageAt(partner, today),
      attention: partnershipAttention(partner, today),
    })),
    growth: portfolioGrowth(partners, ['2026-06-01', '2026-07-01', '2026-08-01', '2026-09-11'].map(calendarDate)),
  }).toMatchSnapshot()
})

/** A transport over an in-memory "file" that another program can replace, counting every call. */
function externalTransport() {
  let stored: PortfolioDocument = emptyPortfolio()
  const calls = { read: 0, write: 0, revision: 0 }
  const transport: PortfolioTransport = {
    read: async () => { calls.read++; return JSON.stringify(stored) },
    write: async (revision, json) => {
      calls.write++
      if (revision !== stored.revision) throw new Error('Portfolio changed. Reload before saving again.')
      stored = { ...parsePortfolio(json), revision: revision + 1 }
      return JSON.stringify(stored)
    },
    revision: async () => { calls.revision++; return revisionJson(stored.revision) },
    interval: async () => intervalJson(1500),
  }
  return { transport, calls, replace: (next: PortfolioDocument) => { stored = next } }
}

test('refresh reloads only when the Host holds a newer revision, and says so', async () => {
  const { transport, calls, replace } = externalTransport()
  const model = new PortfolioModel(transport)
  await model.load()
  expect(await model.refresh()).toBe(false)
  expect(calls).toEqual({ read: 1, write: 0, revision: 1 })
  expect(model.snapshot.getSnapshot().updatedElsewhere).toBe(false)

  replace({ ...emptyPortfolio(), revision: 1, view: { ...emptyPortfolio().view, group: 'attention' } })
  expect(await model.refresh()).toBe(true)
  expect(calls.read).toBe(2)
  expect(model.snapshot.getSnapshot().document.revision).toBe(1)
  expect(model.snapshot.getSnapshot().document.view.group).toBe('attention')
  expect(model.snapshot.getSnapshot().updatedElsewhere).toBe(true)

  expect(await model.refresh()).toBe(false)
  expect(calls.read).toBe(2)
  expect(model.snapshot.getSnapshot().updatedElsewhere).toBe(true)
  await model.load()
  expect(model.snapshot.getSnapshot().updatedElsewhere).toBe(false)
})

test('refresh does nothing while a save is in flight or another refresh is still asking', async () => {
  const { transport, calls } = externalTransport()
  let finish!: (value: string) => void
  const model = new PortfolioModel({ ...transport, write: () => new Promise((resolve) => { finish = resolve }) })
  await model.load()
  const saving = model.save(model.snapshot.getSnapshot().document)
  expect(await model.refresh()).toBe(false)
  expect(calls.revision).toBe(0)
  finish(JSON.stringify({ ...emptyPortfolio(), revision: 1 }))
  await saving

  let answer!: (value: string) => void
  const slow = new PortfolioModel({ ...transport, revision: () => new Promise((resolve) => { answer = resolve }) })
  const first = slow.refresh()
  expect(await slow.refresh()).toBe(false)
  answer(revisionJson(0))
  expect(await first).toBe(false)
})

test('a save that starts while refresh is reading wins over the stale read', async () => {
  const { transport, replace } = externalTransport()
  let release!: (value: string) => void
  const model = new PortfolioModel({ ...transport, read: () => new Promise((resolve) => { release = resolve }) })
  replace({ ...emptyPortfolio(), revision: 2 })
  const refreshing = model.refresh()
  await vi.waitFor(() => { expect(release).toBeTypeOf('function') })
  const saved = model.save({ ...emptyPortfolio(), revision: 2 })
  release(JSON.stringify({ ...emptyPortfolio(), revision: 2 }))
  expect(await refreshing).toBe(false)
  expect(await saved).toBe(true)
  expect(model.snapshot.getSnapshot().document.revision).toBe(3)
})

test('refresh reports a Host failure as the portfolio error and reports a failed reload as not reloaded', async () => {
  const { transport, replace } = externalTransport()
  const model = new PortfolioModel({ ...transport, revision: async () => { throw new Error('Host unreachable') } })
  expect(await model.refresh()).toBe(false)
  expect(model.snapshot.getSnapshot().error).toContain('Host unreachable')

  const invalid = new PortfolioModel({ ...transport, revision: async () => '{"revision":"one"}' })
  expect(await invalid.refresh()).toBe(false)
  expect(invalid.snapshot.getSnapshot().error).not.toBeNull()

  const unreadable = new PortfolioModel({ ...transport, read: async () => { throw new Error('Read failed') } })
  replace({ ...emptyPortfolio(), revision: 1 })
  expect(await unreadable.refresh()).toBe(false)
  expect(unreadable.snapshot.getSnapshot().error).toContain('Read failed')
  expect(unreadable.snapshot.getSnapshot().updatedElsewhere).toBe(false)
})

test('a disposed model ignores refresh, including one already asking', async () => {
  const { transport, calls } = externalTransport()
  const model = new PortfolioModel(transport)
  let answer!: (value: string) => void
  const pending = new PortfolioModel({ ...transport, revision: () => new Promise((resolve) => { answer = resolve }) })
  const asking = pending.refresh()
  pending.dispose()
  answer(revisionJson(5))
  expect(await asking).toBe(false)
  expect(pending.snapshot.getSnapshot().document.revision).toBe(0)
  let fail!: (reason: Error) => void
  const failing = new PortfolioModel({ ...transport, revision: () => new Promise((_resolve, reject) => { fail = reject }) })
  const lateFailure = failing.refresh()
  failing.dispose()
  fail(new Error('late'))
  expect(await lateFailure).toBe(false)
  expect(failing.snapshot.getSnapshot().error).toBeNull()
  model.dispose()
  expect(await model.refresh()).toBe(false)
  expect(calls.revision).toBe(0)
})

test('load does nothing while a save is in flight, and a save finishing after disposal publishes nothing', async () => {
  const { transport, calls } = externalTransport()
  let finish!: (value: string) => void
  let fail!: (reason: Error) => void
  const model = new PortfolioModel({ ...transport, write: () => new Promise((resolve) => { finish = resolve }) })
  const saving = model.save(emptyPortfolio())
  await model.load()
  expect(calls.read).toBe(0)
  expect(await model.save(emptyPortfolio())).toBe(false)
  expect(calls.write).toBe(0)
  model.dispose()
  finish(JSON.stringify({ ...emptyPortfolio(), revision: 1 }))
  expect(await saving).toBe(true)
  expect(model.snapshot.getSnapshot()).toMatchObject({ busy: true, document: { revision: 0 } })

  const failing = new PortfolioModel({ ...transport, write: () => new Promise((_resolve, reject) => { fail = reject }) })
  const failed = failing.save(emptyPortfolio())
  failing.dispose()
  fail(new Error('late'))
  expect(await failed).toBe(false)
  expect(failing.snapshot.getSnapshot().error).toBeNull()
})

test('a read that fails after disposal or after a save began reports nothing', async () => {
  const { transport } = externalTransport()
  let fail!: (reason: Error) => void
  const read = () => new Promise<string>((_resolve, reject) => { fail = reject })
  const disposed = new PortfolioModel({ ...transport, read })
  const lateRead = disposed.load()
  disposed.dispose()
  fail(new Error('late'))
  await lateRead
  expect(disposed.snapshot.getSnapshot().error).toBeNull()

  const overtaken = new PortfolioModel({ ...transport, read })
  const overtakenRead = overtaken.load()
  await overtaken.save(emptyPortfolio())
  fail(new Error('stale'))
  await overtakenRead
  expect(overtaken.snapshot.getSnapshot().error).toBeNull()
})

test('a stale save after an external change fails with the revision error, and the next refresh recovers', async () => {
  const { transport, replace } = externalTransport()
  const model = new PortfolioModel(transport)
  await model.load()
  const observed = model.snapshot.getSnapshot().document
  // Another program saved the file, adding a layout change, after this client last read it.
  replace({ ...emptyPortfolio(), revision: 1, view: { ...emptyPortfolio().view, group: 'attention' } })

  expect(await model.save({ ...observed, view: { ...observed.view, health: false } })).toBe(false)
  expect(model.snapshot.getSnapshot().error).toContain('Portfolio changed. Reload before saving again.')
  expect(model.snapshot.getSnapshot().document.revision).toBe(0)

  expect(await model.refresh()).toBe(true)
  expect(model.snapshot.getSnapshot().error).toBeNull()
  const latest = model.snapshot.getSnapshot().document
  expect(latest).toMatchObject({ revision: 1, view: { group: 'attention' } })
  expect(await model.save({ ...latest, view: { ...latest.view, health: false } })).toBe(true)
  expect(model.snapshot.getSnapshot()).toMatchObject({
    document: { revision: 2, view: { group: 'attention', health: false } }, updatedElsewhere: false, error: null,
  })
})

test('the refresh interval is the Host answer, or null when the Host cannot be asked or answers nonsense', async () => {
  const { transport } = externalTransport()
  expect(await new PortfolioModel(transport).refreshInterval()).toBe(1500)
  expect(await new PortfolioModel({ ...transport, interval: async () => { throw new Error('Host unreachable') } }).refreshInterval()).toBeNull()
  expect(await new PortfolioModel({ ...transport, interval: async () => '{"refreshMs":0}' }).refreshInterval()).toBeNull()
  expect(await new PortfolioModel({ ...transport, interval: async () => 'not json' }).refreshInterval()).toBeNull()
})

test('a revision answer that beats the first load does not claim another app changed anything', async () => {
  const { transport, replace } = externalTransport()
  replace({ ...emptyPortfolio(), revision: 3 })
  const reads: ((value: string) => void)[] = []
  const model = new PortfolioModel({ ...transport, read: () => new Promise((resolve) => { reads.push(resolve) }) })
  const loading = model.load()
  const refreshing = model.refresh()
  await vi.waitFor(() => { expect(reads).toHaveLength(2) })
  reads[1]!(JSON.stringify({ ...emptyPortfolio(), revision: 3 }))
  expect(await refreshing).toBe(true)
  reads[0]!(JSON.stringify({ ...emptyPortfolio(), revision: 3 }))
  await loading
  expect(model.snapshot.getSnapshot()).toMatchObject({ loading: false, updatedElsewhere: false, document: { revision: 3 } })

  replace({ ...emptyPortfolio(), revision: 4 })
  const again = model.refresh()
  await vi.waitFor(() => { expect(reads).toHaveLength(3) })
  reads[2]!(JSON.stringify({ ...emptyPortfolio(), revision: 4 }))
  expect(await again).toBe(true)
  expect(model.snapshot.getSnapshot().updatedElsewhere).toBe(true)
})

test('an error from a failed refresh clears on the next good answer, but a different error stays', async () => {
  const { transport } = externalTransport()
  let failure: Error | null = new Error('Storage is unavailable')
  const model = new PortfolioModel({
    ...transport,
    revision: async () => { if (failure) throw failure; return revisionJson(0) },
  })
  await model.load()
  expect(await model.refresh()).toBe(false)
  expect(model.snapshot.getSnapshot().error).toContain('Storage is unavailable')
  failure = null
  expect(await model.refresh()).toBe(false)
  expect(model.snapshot.getSnapshot().error).toBeNull()

  failure = new Error('Storage is unavailable')
  await model.refresh()
  const failedSave = new PortfolioModel({ ...transport, write: async () => { throw new Error('Portfolio changed') } })
  await failedSave.load()
  await failedSave.save(emptyPortfolio())
  expect(await failedSave.refresh()).toBe(false)
  failure = null
  expect(failedSave.snapshot.getSnapshot().error).toContain('Portfolio changed')
  expect(model.snapshot.getSnapshot().error).toContain('Storage is unavailable')
  model.snapshot.update((state) => { state.error = 'Portfolio changed' })
  await model.refresh()
  expect(model.snapshot.getSnapshot().error).toBe('Portfolio changed')
})
