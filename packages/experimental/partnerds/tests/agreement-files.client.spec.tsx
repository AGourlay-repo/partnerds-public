// @vitest-environment jsdom
/** A processed agreement opens the review on the Agreement tab; the Overview lists only agreements waiting for review or processing. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { AgreementFiles } from '../src/client/AgreementFiles.tsx'
import { assignAll } from './assign-all.client.ts'
import { fullDate } from '../src/client/format.ts'
import { en } from '../src/client/locales.ts'
import type { AgreementReport } from '../src/agreement-context.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { Partnership, PartnershipId } from '../src/domain.ts'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}
const quote = 'Tidewater Outfitters will co-host a spring cleanup event by April 15, 2027.'
const report = (reviewed: boolean): AgreementReport => ({
  status: 'ready', reviewed, error: null, pages: [quote], processedAt: '2026-10-08T00:00:00.000Z', sessionId: null,
  extraction: {
    summary: '', value: null, term: { start: null, end: null },
    deliverables: [{ title: 'Spring cleanup event', start: null, due: calendarDate('2027-04-15'), page: 1, quote }],
    items: [{ title: 'Co-host the spring cleanup event', owner: 'Tidewater Outfitters', due: calendarDate('2027-04-15'), timing: null, deliverable: 'Spring cleanup event', page: 1, quote }],
  },
})
const failed: AgreementReport = { status: 'error', reviewed: false, error: 'Model unavailable', pages: [], extraction: null, processedAt: '2026-10-08T00:00:00.000Z', sessionId: null }
const partner = (): Partnership => createPartnership('real:tidewater' as PartnershipId, 'Tidewater Outfitters', calendarDate('2026-10-08'))
const item = (id: string, name: string, itemReport: AgreementReport) => ({ id, name, bytes: 100, createdAt: '2026-10-08', report: itemReport })

function renderFiles(items: unknown[], compact: boolean) {
  const update = vi.fn(async (_record: Partnership) => true)
  const processAgreement = vi.fn(async (_partner: string, _id: string, review: boolean) => JSON.stringify(report(review)))
  const onReview = vi.fn()
  const view = render(<AgreementFiles partner={partner()} busy={false} update={update} onReview={onReview} compact={compact} t={t as never}
    files={async () => JSON.stringify(items)} attach={async () => ''} processAgreement={processAgreement} />)
  return { update, processAgreement, onReview, view }
}

test('a processed agreement opens the review, and adding its items marks it reviewed', async () => {
  const { update, processAgreement } = renderFiles([item('doc-1', 'tidewater.pdf', report(false))], false)
  fireEvent.click(await screen.findByRole('button', { name: en.reviewForDashboard }))
  const review = screen.getByRole('region', { name: en.reviewTitle })
  await assignAll(review)
  fireEvent.click(within(review).getByRole('button', { name: en.addToDashboard }))
  await waitFor(() => { expect(processAgreement).toHaveBeenCalledWith('real:tidewater', 'doc-1', true, expect.any(AbortSignal)) })
  const saved = update.mock.calls[0]![0]
  expect(saved.deliverables.map(entry => entry.id)).toEqual(['doc-1:deliverable:1'])
  expect(saved.commitments.map(entry => [entry.id, entry.owner, entry.deliverableId])).toEqual([['doc-1:task:1', 'partner', 'doc-1:deliverable:1']])
  expect(await screen.findByText(en.reviewedAgreement)).toBeTruthy()
})

test('a reviewed agreement can be reviewed again without marking it twice', async () => {
  const { processAgreement } = renderFiles([item('doc-1', 'tidewater.pdf', report(true))], false)
  fireEvent.click(await screen.findByRole('button', { name: en.reviewAgain }))
  await assignAll(screen.getByRole('region', { name: en.reviewTitle }))
  fireEvent.click(screen.getByRole('button', { name: en.addToDashboard }))
  await waitFor(() => { expect(screen.getByRole('status').textContent).toBe(en.addedToDashboard) })
  expect(processAgreement).not.toHaveBeenCalled()
})

test('the Overview lists agreements waiting for review or processing and hides reviewed ones', async () => {
  const { onReview } = renderFiles([
    item('a', 'waiting.pdf', report(false)), item('b', 'done.pdf', report(true)), item('c', 'failed.pdf', failed),
  ], true)
  expect(await screen.findByText('waiting.pdf')).toBeTruthy()
  expect(screen.getByText(en.readyToReview)).toBeTruthy()
  expect(screen.queryByText('done.pdf')).toBeNull()
  expect(screen.getByText('Model unavailable')).toBeTruthy()
  expect(screen.getByRole('button', { name: en.processAgreement })).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.downloadOriginal })).toBeNull()
  expect(screen.getByRole('heading', { name: en.agreementsToReview })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.reviewNow }))
  expect(onReview).toHaveBeenCalledWith('a')
})

test('Review in the Overview opens that agreement\'s checklist once the Agreement tab shows', async () => {
  const files = async () => JSON.stringify([item('a', 'waiting.pdf', report(false))])
  const props = { partner: partner(), busy: false, update: vi.fn(async () => true), onReview: vi.fn(), t: t as never, files, attach: async () => '', processAgreement: vi.fn() }
  const view = render(<AgreementFiles {...props} compact />)
  fireEvent.click(await screen.findByRole('button', { name: en.reviewNow }))
  view.rerender(<AgreementFiles {...props} compact={false} />)
  expect(screen.getByRole('region', { name: en.reviewTitle })).toBeTruthy()
})

test('an agreement with nothing to add can be marked reviewed from its empty review', async () => {
  const empty: AgreementReport = { ...report(false), extraction: { summary: '', value: null, term: { start: null, end: null }, deliverables: [], items: [] } }
  const { processAgreement } = renderFiles([item('doc-1', 'empty.pdf', empty)], false)
  fireEvent.click(await screen.findByRole('button', { name: en.reviewForDashboard }))
  fireEvent.click(screen.getByRole('button', { name: en.markReviewed }))
  await waitFor(() => { expect(processAgreement).toHaveBeenCalledWith('real:tidewater', 'doc-1', true, expect.any(AbortSignal)) })
  expect(await screen.findByText(en.reviewedAgreement)).toBeTruthy()
  expect(screen.queryByRole('region', { name: en.reviewTitle })).toBeNull()
})

test('with nothing selected or assigned, the review offers marking the agreement reviewed', async () => {
  const { processAgreement } = renderFiles([item('doc-1', 'tidewater.pdf', report(false))], false)
  fireEvent.click(await screen.findByRole('button', { name: en.reviewForDashboard }))
  const review = screen.getByRole('region', { name: en.reviewTitle })
  expect((within(review).getByRole('button', { name: en.addToDashboard }) as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(within(review).getByRole('button', { name: en.markReviewed }))
  await waitFor(() => { expect(processAgreement).toHaveBeenCalledWith('real:tidewater', 'doc-1', true, expect.any(AbortSignal)) })
})

test('a reviewed agreement offers no mark-reviewed action', async () => {
  renderFiles([item('doc-1', 'tidewater.pdf', report(true))], false)
  fireEvent.click(await screen.findByRole('button', { name: en.reviewAgain }))
  const review = screen.getByRole('region', { name: en.reviewTitle })
  expect((within(review).getByRole('button', { name: en.addToDashboard }) as HTMLButtonElement).disabled).toBe(true)
  expect(within(review).queryByRole('button', { name: en.markReviewed })).toBeNull()
})

test('the Overview shows nothing when every agreement is reviewed', async () => {
  const files = vi.fn(async () => JSON.stringify([item('b', 'done.pdf', report(true))]))
  const { container } = render(<AgreementFiles partner={partner()} busy={false} update={vi.fn()} onReview={vi.fn()} compact t={t as never}
    files={files} attach={async () => ''} processAgreement={vi.fn()} />)
  await waitFor(() => { expect(files).toHaveBeenCalled() })
  expect(container.textContent).toBe('')
})

type Extraction = NonNullable<AgreementReport['extraction']>
const withExtraction = (extraction: Extraction, pageStates?: AgreementReport['pageStates']): AgreementReport => ({
  ...report(false), extraction, ...pageStates ? { pageStates } : {},
})
const cited = { page: 1, quote }
const bare: Extraction = { summary: '', value: null, term: { start: null, end: null }, deliverables: [], items: [] }

/** Render with every command replaceable, for the upload, download, and failure paths. */
function mount(overrides: Partial<React.ComponentProps<typeof AgreementFiles>> = {}) {
  const props = {
    partner: partner(), busy: false, update: vi.fn(async () => true), onReview: vi.fn(), compact: false, t: t as never,
    files: vi.fn(async () => JSON.stringify([])), attach: vi.fn(async () => ''), processAgreement: vi.fn(async () => ''), ...overrides,
  }
  return { props, ...render(<AgreementFiles {...props} />) }
}

test('the overview shows the value, the full term, dated milestones, relative timing, and shared items', async () => {
  const detailed = withExtraction({
    summary: 'A one-year sponsorship.', value: { display: '$18,000 CAD', ...cited },
    term: { start: { date: calendarDate('2026-11-01'), ...cited }, end: { date: calendarDate('2027-10-31'), ...cited } },
    deliverables: [],
    items: [
      { title: 'Co-host the spring cleanup event', owner: 'Tidewater Outfitters', due: calendarDate('2027-04-15'), timing: null, deliverable: null, ...cited },
      { title: 'Send the quarterly impact report', owner: 'Our team', due: null, timing: 'Every quarter', deliverable: null, ...cited },
      { title: 'Agree on logo use', owner: null, due: null, timing: null, deliverable: null, ...cited },
    ],
  })
  mount({ files: async () => JSON.stringify([item('doc-1', 'tidewater.pdf', detailed)]) })
  expect(await screen.findByText('$18,000 CAD')).toBeTruthy()
  expect(screen.getByText(`${fullDate(calendarDate('2026-11-01'))} – ${fullDate(calendarDate('2027-10-31'))}`)).toBeTruthy()
  const due = fullDate(calendarDate('2027-04-15'))
  expect(screen.getByText(due, { selector: 'time' }).getAttribute('datetime')).toBe('2027-04-15')
  expect(screen.getAllByText(due)).toHaveLength(2)
  expect(screen.getAllByText('Every quarter')).toHaveLength(2)
  expect(screen.getByText(`${en.relativeTiming} · 1`)).toBeTruthy()
  expect(screen.getByText('Agree on logo use')).toBeTruthy()
  expect(screen.getByText(`${en.sharedDeliverables} · 1`)).toBeTruthy()
})

test.each([
  ['only a start', { start: { date: calendarDate('2026-11-01'), ...cited }, end: null }, fullDate(calendarDate('2026-11-01'))],
  ['only an end', { start: null, end: { date: calendarDate('2027-10-31'), ...cited } }, fullDate(calendarDate('2027-10-31'))],
  ['neither date', { start: null, end: null }, en.notSpecified],
])('an agreement stating %s shows that term', async (_name, term, expected) => {
  mount({ files: async () => JSON.stringify([item('doc-1', 'tidewater.pdf', withExtraction({ ...bare, term }))]) })
  const label = await screen.findByText(en.agreementTerm)
  expect(label.nextElementSibling!.textContent).toBe(expected)
})

test.each([
  ['sparse', en.readingSparse], ['readable', en.readingComplete],
] as const)('a %s page reading is described in the reading results', async (status, message) => {
  const reading = { ...report(true), pageStates: [{ page: 1, status, error: null }] }
  mount({ files: async () => JSON.stringify([item('doc-1', 'tidewater.pdf', reading)]) })
  expect(await screen.findByText(message)).toBeTruthy()
})

test('reviewing the same agreement twice closes the review again', async () => {
  mount({ files: async () => JSON.stringify([item('doc-1', 'tidewater.pdf', report(false))]) })
  const toggle = await screen.findByRole('button', { name: en.reviewForDashboard })
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('region', { name: en.reviewTitle })).toBeTruthy()
  fireEvent.click(toggle)
  expect(toggle.getAttribute('aria-expanded')).toBe('false')
  expect(screen.queryByRole('region', { name: en.reviewTitle })).toBeNull()
})

test('while a portfolio save is in progress the review cannot be submitted', async () => {
  mount({ busy: true, files: async () => JSON.stringify([item('doc-1', 'tidewater.pdf', report(false))]) })
  fireEvent.click(await screen.findByRole('button', { name: en.reviewForDashboard }))
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.addToDashboard }).disabled).toBe(true)
})

test('an example partnership explains that its agreement is fictional and offers no upload or file list', () => {
  const { props } = mount({ partner: { ...partner(), example: true } })
  expect(screen.getByText(en.attachmentExample)).toBeTruthy()
  expect(screen.queryByLabelText(en.browseAgreement)).toBeNull()
  expect(props.files).not.toHaveBeenCalled()
})

test('a chosen PDF is saved, read, and offered for review', async () => {
  let finish!: (json: string) => void
  const attach = vi.fn(() => new Promise<string>((resolve) => { finish = resolve }))
  const processAgreement = vi.fn(async () => JSON.stringify(report(false)))
  mount({ attach, processAgreement })
  const picker = await screen.findByLabelText<HTMLInputElement>(en.browseAgreement)
  fireEvent.change(picker, { target: { files: [new File(['PDF'], 'new.pdf', { type: 'application/pdf' })] } })
  expect(await screen.findByText(en.saving)).toBeTruthy()
  await waitFor(() => { expect(attach).toHaveBeenCalledWith('real:tidewater', 'new.pdf', 'UERG') })
  await act(async () => { finish(JSON.stringify({ id: 'doc-2', name: 'new.pdf', bytes: 3, createdAt: '2026-10-08' })) })
  expect(await screen.findByRole('button', { name: en.reviewForDashboard })).toBeTruthy()
  expect(processAgreement).toHaveBeenCalledWith('real:tidewater', 'doc-2', false, expect.any(AbortSignal))
  expect(screen.getByText('new.pdf')).toBeTruthy()
})

test('choosing no file changes nothing', async () => {
  const { props } = mount()
  fireEvent.change(await screen.findByLabelText(en.browseAgreement), { target: { files: [] } })
  expect(props.attach).not.toHaveBeenCalled()
})

test('a file the browser cannot read is reported', async () => {
  vi.stubGlobal('FileReader', class { onerror: (() => void) | null = null; readAsDataURL() { this.onerror?.() } })
  const { props } = mount()
  fireEvent.change(await screen.findByLabelText(en.browseAgreement), { target: { files: [new File(['PDF'], 'new.pdf')] } })
  expect((await screen.findByRole('alert')).textContent).toContain(en.fileReadError)
  expect(props.attach).not.toHaveBeenCalled()
})

test('reading an agreement shows progress, and a failure is reported', async () => {
  let fail!: (reason: Error) => void
  const processAgreement = vi.fn(() => new Promise<string>((_resolve, reject) => { fail = reject }))
  mount({ processAgreement, files: async () => JSON.stringify([item('c', 'failed.pdf', failed)]) })
  fireEvent.click(await screen.findByRole('button', { name: en.processAgreement }))
  expect(screen.getByRole('status').textContent).toBe(en.processingAgreement)
  expect(screen.getByLabelText<HTMLInputElement>(en.browseAgreement).disabled).toBe(true)
  await act(async () => { fail(new Error('Model unavailable')) })
  expect(screen.getByRole('alert').textContent).toContain('Model unavailable')
  expect(screen.queryByRole('status')).toBeNull()
})

test.each([true, false])('a file list that cannot be loaded is reported (compact: %s)', async (compact) => {
  mount({ compact, files: vi.fn(async () => { throw new Error('Storage unavailable') }) })
  expect((await screen.findByRole('alert')).textContent).toContain('Storage unavailable')
})

test.each(['resolves', 'rejects'] as const)('a file list that %s after the view closed is ignored', async (outcome) => {
  const spy = vi.spyOn(console, 'error')
  let settle!: () => void
  const files = vi.fn(() => new Promise<string>((resolve, reject) => {
    settle = () => { if (outcome === 'resolves') resolve('[]'); else reject(new Error('late')) }
  }))
  const { unmount } = mount({ files })
  unmount()
  await act(async () => { settle() })
  expect(spy).not.toHaveBeenCalled()
})

test('the original PDF downloads under its file name, and the temporary link is released after ten seconds', async () => {
  const create = vi.fn(() => 'blob:original')
  const revoke = vi.fn()
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }))
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  const files = vi.fn(async (_id: string, document: string | null) => document === null
    ? JSON.stringify([item('doc-1', 'tidewater.pdf', report(true))]) : JSON.stringify({ base64: 'UERG' }))
  mount({ files })
  const download = await screen.findByRole('button', { name: en.downloadOriginal })
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  await act(async () => { fireEvent.click(download) })
  expect(files).toHaveBeenLastCalledWith('real:tidewater', 'doc-1')
  expect(create).toHaveBeenCalledTimes(1)
  const [blob] = create.mock.calls[0] as unknown as [Blob]
  expect([blob.type, blob.size]).toEqual(['application/pdf', 3])
  expect(click).toHaveBeenCalledTimes(1)
  expect(revoke).not.toHaveBeenCalled()
  vi.advanceTimersByTime(10_000)
  expect(revoke).toHaveBeenCalledWith('blob:original')
})

test('an original that cannot be downloaded is reported', async () => {
  const files = vi.fn(async (_id: string, document: string | null) => {
    if (document === null) return JSON.stringify([item('doc-1', 'tidewater.pdf', report(true))])
    throw new Error('Original missing')
  })
  mount({ files })
  fireEvent.click(await screen.findByRole('button', { name: en.downloadOriginal }))
  expect((await screen.findByRole('alert')).textContent).toContain('Original missing')
})

test('processing one agreement leaves the other agreements as they were', async () => {
  const processAgreement = vi.fn(async () => JSON.stringify(report(false)))
  mount({ processAgreement, files: async () => JSON.stringify([item('a', 'first.pdf', failed), item('b', 'second.pdf', failed)]) })
  fireEvent.click((await screen.findAllByRole('button', { name: en.processAgreement }))[0]!)
  expect(await screen.findByRole('button', { name: en.reviewForDashboard })).toBeTruthy()
  expect(processAgreement).toHaveBeenCalledWith('real:tidewater', 'a', false, expect.any(AbortSignal))
  expect(screen.getAllByRole('button', { name: en.processAgreement })).toHaveLength(1)
  expect(screen.getByText('Model unavailable')).toBeTruthy()
})
