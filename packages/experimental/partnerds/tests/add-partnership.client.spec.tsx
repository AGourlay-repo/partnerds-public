// @vitest-environment jsdom
/** The Add Partnership walkthrough reads an agreement or pasted context, shows the shared review, and saves only on Create dashboard. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { validateExtraction } from '../src/agreement-context.ts'
import { AddPartnership, READ_DEADLINE_MS, SLOW_STEP_MS } from '../src/client/AddPartnership.tsx'
import { assignAll } from './assign-all.client.ts'
import { en } from '../src/client/locales.ts'
import { calendarDate } from '../src/domain.ts'
import type { Partnership } from '../src/domain.ts'
import { defaultDashboard } from '../src/schema.ts'
import type { DashboardView } from '../src/schema.ts'

afterEach(() => { cleanup(); vi.restoreAllMocks() })
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}

const pages = [
  'Sponsorship agreement between Tidewater Outfitters and the Example Trust. The term begins November 1, 2026 and ends October 31, 2027. The total sponsorship value is $18,000 CAD.',
  'Tidewater Outfitters will co-host a spring cleanup event by April 15, 2027. The Example Trust will send a quarterly impact report by January 31, 2027.',
]
const pageStates = pages.map((_, index) => ({ page: index + 1, status: 'readable', error: null }))
const termQuote = 'The term begins November 1, 2026 and ends October 31, 2027.'
const eventQuote = 'Tidewater Outfitters will co-host a spring cleanup event by April 15, 2027.'
const reportQuote = 'The Example Trust will send a quarterly impact report by January 31, 2027.'
const extractionFor = (source: string[], summary = 'A one-year sponsorship.') => validateExtraction({
  summary,
  value: { display: '$18,000 CAD', page: 1, quote: 'The total sponsorship value is $18,000 CAD.' },
  term: { start: { date: '2026-11-01', page: 1, quote: termQuote }, end: { date: '2027-10-31', page: 1, quote: termQuote } },
  deliverables: [
    { title: 'Spring cleanup event', start: null, due: '2027-04-15', page: 2, quote: eventQuote },
    { title: 'Impact reporting', start: '2026-11-01', due: '2027-10-31', page: 2, quote: reportQuote },
  ],
  items: [
    { title: 'Co-host the spring cleanup event', owner: 'Tidewater Outfitters', due: '2027-04-15', timing: null, deliverable: 'Spring cleanup event', page: 2, quote: eventQuote },
    { title: 'Send the quarterly impact report', owner: 'The Example Trust', due: '2027-01-31', timing: null, deliverable: null, page: 2, quote: reportQuote },
  ],
}, source)
const extraction = extractionFor(pages)
const pasted = [pages.join(' ')]
const pastedExtraction = validateExtraction({
  summary: 'Pasted summary.', value: null, term: { start: null, end: null },
  deliverables: [{ title: 'Spring cleanup event', start: null, due: '2027-04-15', page: 1, quote: eventQuote }],
  items: [{ title: 'Send the quarterly impact report', owner: 'us', due: '2027-01-31', timing: null, deliverable: null, page: 1, quote: reportQuote }],
}, pasted)

function setup(overrides: Record<string, unknown> = {}) {
  const props = {
    open: true, examples: false, today: calendarDate('2026-10-08'), busy: false, t: t as never,
    readAgreementDraft: vi.fn(async (_base64: string, _signal: AbortSignal) => JSON.stringify({ pages, pageStates })),
    extractAgreementDraft: vi.fn(async (..._args: [string, string, AbortSignal]) => JSON.stringify({ pages, pageStates, extraction })),
    extractContextDraft: vi.fn(async (..._args: [string, string, AbortSignal]) => JSON.stringify({ extraction: pastedExtraction })),
    attachReviewed: vi.fn(async (..._args: string[]) => '{}'),
    create: vi.fn(async (_record: Partnership, _view: DashboardView) => true),
    onCreated: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  }
  render(<AddPartnership {...props} />)
  return props
}
const typeName = (name = 'Tidewater Outfitters') => { fireEvent.change(screen.getByLabelText(en.addNameHelp), { target: { value: name } }) }
const pdf = () => new File(['%PDF'], 'agreement.pdf', { type: 'application/pdf' })
const chooseFile = () => { fireEvent.change(screen.getByLabelText(en.addUpload), { target: { files: [pdf()] } }) }
// Choice cards also read their help text, so buttons match on the start of their name.
const click = (name: string) => { fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}`) })) }
const review = () => screen.findByRole('region', { name: en.reviewTitle })
const sections = () => within(screen.getByRole('group', { name: en.dashboardSections }))

test('nothing renders while closed', () => {
  setup({ open: false })
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('Start blank creates an empty partnership with the trimmed name and the default view', async () => {
  const { create, onCreated } = setup()
  typeName('  Tidewater Outfitters  ')
  click(en.addBlank)
  await waitFor(() => { expect(onCreated).toHaveBeenCalledTimes(1) })
  const [record, view] = create.mock.calls[0]!
  expect(record).toMatchObject({ name: 'Tidewater Outfitters', example: false, created: '2026-10-08', deliverables: [], commitments: [] })
  expect(view).toEqual(defaultDashboard())
  expect(onCreated).toHaveBeenCalledWith(record.id)
})

test('a blank start that does not save keeps the walkthrough open', async () => {
  const { create, onCreated } = setup({ create: vi.fn(async () => false) })
  typeName()
  click(en.addBlank)
  await waitFor(() => { expect(create).toHaveBeenCalledTimes(1) })
  expect(onCreated).not.toHaveBeenCalled()
  expect(screen.getByRole('dialog', { name: en.addTitle })).toBeTruthy()
})

test('upload and paste stay disabled until the partner has a name', () => {
  setup()
  expect(screen.getByLabelText<HTMLInputElement>(en.addUpload).disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: new RegExp(en.addPaste) }).disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: new RegExp(en.addBlank) }).disabled).toBe(true)
  typeName('   ')
  expect(screen.getByLabelText<HTMLInputElement>(en.addUpload).disabled).toBe(true)
  typeName('Tidewater Outfitters')
  expect(screen.getByLabelText<HTMLInputElement>(en.addUpload).disabled).toBe(false)
  expect(screen.getByLabelText<HTMLInputElement>(en.addUpload).accept).toBe('application/pdf,.pdf')
  fireEvent.change(screen.getByLabelText(en.addUpload), { target: { files: [] } })
  expect(screen.getByLabelText(en.addNameHelp)).toBeTruthy()
})

test('example mode offers only Start blank, with a note, and marks the record as an example', async () => {
  const { create } = setup({ examples: true })
  expect(screen.getByText(en.addExamplesBlankOnly)).toBeTruthy()
  expect(screen.queryByLabelText(en.addUpload)).toBeNull()
  expect(screen.queryByRole('button', { name: new RegExp(en.addPaste) })).toBeNull()
  typeName()
  click(en.addBlank)
  await waitFor(() => { expect(create).toHaveBeenCalledTimes(1) })
  expect(create.mock.calls[0]![0].example).toBe(true)
})

test('an uploaded agreement is read in stages, reviewed, and saved only on Create dashboard, then stored under the same id', async () => {
  let finishRead!: (json: string) => void
  let finishExtract!: (json: string) => void
  const readAgreementDraft = vi.fn(
    (_base64: string, _signal: AbortSignal) => new Promise<string>((resolve) => { finishRead = resolve }),
  )
  const extractAgreementDraft = vi.fn(
    (..._args: [string, string, AbortSignal]) => new Promise<string>((resolve) => { finishExtract = resolve }),
  )
  const { create, attachReviewed, onCreated } = setup({ readAgreementDraft, extractAgreementDraft })
  typeName()
  chooseFile()
  await screen.findByText(en.readingAgreement)
  expect(screen.getByRole('status').getAttribute('aria-live')).toBe('polite')
  await waitFor(() => { expect(readAgreementDraft).toHaveBeenCalledWith('JVBERg==', expect.any(AbortSignal)) })
  finishRead(JSON.stringify({ pages, pageStates }))
  await screen.findByText('Read 2 page(s)')
  await screen.findByText(en.findingItems)
  expect(extractAgreementDraft).toHaveBeenCalledWith('Tidewater Outfitters', 'JVBERg==', expect.any(AbortSignal))
  finishExtract(JSON.stringify({ pages, pageStates, extraction }))
  const shown = await review()
  expect(screen.getByText('Found 2 goal(s) and 2 task(s)')).toBeTruthy()
  expect(create).not.toHaveBeenCalled()
  expect(within(shown).getByText('Suggested: 2 goals · 2 tasks')).toBeTruthy()
  await assignAll(shown)
  expect(within(shown).getByText(/^Spring cleanup event ·/)).toBeTruthy()
  expect(sections().getByRole<HTMLInputElement>('checkbox', { name: en.showComingUp }).checked).toBe(true)
  expect(sections().getByRole<HTMLInputElement>('checkbox', { name: en.showSummary }).checked).toBe(true)
  expect(sections().getByRole<HTMLInputElement>('checkbox', { name: en.showHealth }).checked).toBe(false)
  fireEvent.click(sections().getByRole('checkbox', { name: en.showHealth }))
  fireEvent.click(sections().getByRole('checkbox', { name: en.showHealth }))
  click(en.createDashboard)
  await waitFor(() => { expect(onCreated).toHaveBeenCalledTimes(1) })
  const [record, view] = create.mock.calls[0]!
  expect(view).toEqual({ ...defaultDashboard(), health: false })
  expect(record.term).toMatchObject({ start: '2026-11-01', end: '2027-10-31', value: '$18,000 CAD' })
  expect(record.deliverables.map(item => item.title)).toEqual(['Spring cleanup event', 'Impact reporting'])
  expect(record.commitments).toHaveLength(2)
  const agreementId = record.deliverables[0]!.evidence!.documentId
  expect(record.commitments[0]!.evidence!.documentId).toBe(agreementId)
  expect(attachReviewed).toHaveBeenCalledWith(record.id, agreementId, 'agreement.pdf', 'JVBERg==', JSON.stringify(extraction))
  expect(onCreated).toHaveBeenCalledWith(record.id)
})

test('section choices travel with the created partnership, and a proposal without a summary leaves that section off', async () => {
  const quiet = extractionFor(pages, '')
  const { create } = setup({ extractAgreementDraft: vi.fn(async () => JSON.stringify({ pages, pageStates, extraction: quiet })) })
  typeName()
  chooseFile()
  await review()
  expect(sections().getByRole<HTMLInputElement>('checkbox', { name: en.showSummary }).checked).toBe(false)
  fireEvent.click(sections().getByRole('checkbox', { name: en.showHealth }))
  fireEvent.click(sections().getByRole('checkbox', { name: en.showComingUp }))
  fireEvent.click(sections().getByRole('checkbox', { name: en.showSummary }))
  click(en.createDashboard)
  await waitFor(() => { expect(create).toHaveBeenCalledTimes(1) })
  expect(create.mock.calls[0]![1]).toEqual({ ...defaultDashboard(), commitments: false, summary: true, health: true })
})

test('pasted context: Copy puts the prompt with the name on the clipboard, and the answer is read without evidence', async () => {
  const writeText = vi.fn(async (_text: string) => {})
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  const { create, attachReviewed, extractContextDraft } = setup()
  typeName()
  click(en.addPaste)
  expect(screen.getByText(en.pasteIntro)).toBeTruthy()
  const prompt = screen.getByRole<HTMLTextAreaElement>('textbox', { name: en.copyPrompt })
  expect(prompt.readOnly).toBe(true)
  expect(prompt.value).toBe(t('contextPrompt', { name: 'Tidewater Outfitters' }))
  click(en.copyPrompt)
  await screen.findByRole('button', { name: en.copied })
  expect(writeText).toHaveBeenCalledWith(prompt.value)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.continue }).disabled).toBe(true)
  fireEvent.change(screen.getByLabelText(en.pasteAnswer), { target: { value: 'Notes from another AI' } })
  click(en.continue)
  await screen.findByText(en.readingContext)
  await screen.findByText('Found 1 goal(s) and 1 task(s)')
  expect(extractContextDraft).toHaveBeenCalledWith('Tidewater Outfitters', 'Notes from another AI', expect.any(AbortSignal))
  await assignAll(await review())
  click(en.createDashboard)
  await waitFor(() => { expect(create).toHaveBeenCalledTimes(1) })
  const record = create.mock.calls[0]![0]
  expect(record.summary).toBe('Pasted summary.')
  expect(record.deliverables).toHaveLength(1)
  expect(record.deliverables.every(item => item.evidence === null)).toBe(true)
  expect(record.commitments.every(item => item.evidence === null)).toBe(true)
  expect(attachReviewed).not.toHaveBeenCalled()
})

test('a refused clipboard write shows nothing extra, and Back returns to the start', async () => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => { throw new Error('denied') }) }, configurable: true })
  setup()
  typeName()
  click(en.addPaste)
  click(en.copyPrompt)
  await waitFor(() => { expect(screen.getByRole('button', { name: en.copyPrompt })).toBeTruthy() })
  expect(screen.queryByRole('button', { name: en.copied })).toBeNull()
  click(en.back)
  expect(screen.getByLabelText<HTMLInputElement>(en.addNameHelp).value).toBe('Tidewater Outfitters')
})

test('closing during reading aborts the request and creates and stores nothing', async () => {
  const extractAgreementDraft = vi.fn((..._args: [string, string, AbortSignal]) => new Promise<string>(() => {}))
  const { create, attachReviewed, onClose } = setup({ extractAgreementDraft })
  typeName()
  chooseFile()
  await waitFor(() => { expect(extractAgreementDraft).toHaveBeenCalledTimes(1) })
  const signal = extractAgreementDraft.mock.calls[0]![2]
  expect(signal.aborted).toBe(false)
  click(en.cancel)
  expect(signal.aborted).toBe(true)
  expect(onClose).toHaveBeenCalledTimes(1)
  expect(create).not.toHaveBeenCalled()
  expect(attachReviewed).not.toHaveBeenCalled()
})

test('an answer that arrives after cancelling is ignored, and so is an abort error', async () => {
  let finish!: (json: string) => void
  let fail!: (reason: unknown) => void
  const first = vi.fn((..._args: [string, string, AbortSignal]) => new Promise<string>((resolve) => { finish = resolve }))
  const { onClose } = setup({ extractAgreementDraft: first })
  typeName()
  chooseFile()
  await waitFor(() => { expect(first).toHaveBeenCalledTimes(1) })
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(1)
  finish(JSON.stringify({ pages, pageStates, extraction }))
  await waitFor(() => { expect(screen.queryByRole('region', { name: en.reviewTitle })).toBeNull() })
  cleanup()
  const second = vi.fn((..._args: [string, string, AbortSignal]) => new Promise<string>((_resolve, reject) => { fail = reject }))
  setup({ extractAgreementDraft: second })
  typeName()
  chooseFile()
  await waitFor(() => { expect(second).toHaveBeenCalledTimes(1) })
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  fail(new DOMException('aborted', 'AbortError'))
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  expect(screen.queryByText(en.readProblem)).toBeNull()
})

test('a read that finishes after cancelling does not start the extraction', async () => {
  let finish!: (json: string) => void
  const readAgreementDraft = vi.fn((_base64: string, _signal: AbortSignal) => new Promise<string>((resolve) => { finish = resolve }))
  const { extractAgreementDraft } = setup({ readAgreementDraft })
  typeName()
  chooseFile()
  await waitFor(() => { expect(readAgreementDraft).toHaveBeenCalledTimes(1) })
  click(en.cancel)
  finish(JSON.stringify({ pages, pageStates }))
  await new Promise((resolve) => { setTimeout(resolve, 0) })
  expect(extractAgreementDraft).not.toHaveBeenCalled()
})

test('a slow AI answer shows the elapsed time and a note, and one that never comes ends in the problem step', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] })
  try {
    // The first extraction never answers; Try again gets an answer.
    const extractAgreementDraft = vi.fn((..._args: [string, string, AbortSignal]) => new Promise<string>(() => {}))
    extractAgreementDraft.mockImplementationOnce(() => new Promise<string>(() => {}))
    extractAgreementDraft.mockResolvedValueOnce(JSON.stringify({ pages, pageStates, extraction }))
    const { create } = setup({ extractAgreementDraft })
    typeName()
    chooseFile()
    await vi.waitFor(() => { expect(extractAgreementDraft).toHaveBeenCalledTimes(1) })
    expect(screen.queryByText(en.findingItemsSlow)).toBeNull()
    await act(async () => { await vi.advanceTimersByTimeAsync(SLOW_STEP_MS + 5000) })
    expect(screen.getByText(en.findingItemsSlow)).toBeTruthy()
    expect(screen.getByText(/^0:1\d$/)).toBeTruthy()
    const signal = extractAgreementDraft.mock.calls[0]![2]
    await act(async () => { await vi.advanceTimersByTimeAsync(READ_DEADLINE_MS) })
    expect(signal.aborted).toBe(true)
    expect(screen.getByText(en.readTimedOut)).toBeTruthy()
    expect(screen.getByText(t('readTimedOutDetails', { time: '5:00' }))).toBeTruthy()
    expect(create).not.toHaveBeenCalled()
    click(en.tryAgain)
    await vi.waitFor(() => { expect(screen.getByRole('region', { name: en.reviewTitle })).toBeTruthy() })
    expect(extractAgreementDraft).toHaveBeenCalledTimes(2)
  } finally { vi.useRealTimers() }
})

test('a rejected read opens the problem step; Try again repeats the read, and the provider message sits in the details', async () => {
  const extractAgreementDraft = vi.fn(async (..._args: [string, string, AbortSignal]): Promise<string> => { throw new Error('Invalid API key') })
  extractAgreementDraft.mockRejectedValueOnce(new Error('Invalid API key'))
  extractAgreementDraft.mockResolvedValueOnce(JSON.stringify({ pages, pageStates, extraction }))
  setup({ extractAgreementDraft })
  typeName()
  chooseFile()
  await screen.findByText(en.readProblem)
  const details = screen.getByText(en.readProblemDetails).closest('details')!
  expect(within(details).getByText('Invalid API key')).toBeTruthy()
  click(en.tryAgain)
  await review()
  expect(extractAgreementDraft).toHaveBeenCalledTimes(2)
})

test('from the problem step, Start blank creates an empty partnership and Back returns to the start', async () => {
  const extractContextDraft = vi.fn(async (): Promise<string> => { throw 'Model offline' })
  const { create, onCreated } = setup({ extractContextDraft })
  typeName()
  click(en.addPaste)
  fireEvent.change(screen.getByLabelText(en.pasteAnswer), { target: { value: 'Notes' } })
  click(en.continue)
  await screen.findByText(en.readProblem)
  expect(screen.getByText('Model offline')).toBeTruthy()
  click(en.back)
  expect(screen.getByLabelText<HTMLInputElement>(en.addNameHelp).value).toBe('Tidewater Outfitters')
  click(en.addPaste)
  fireEvent.change(screen.getByLabelText(en.pasteAnswer), { target: { value: 'Notes' } })
  click(en.continue)
  await screen.findByText(en.readProblem)
  click(en.addBlank)
  await waitFor(() => { expect(onCreated).toHaveBeenCalledTimes(1) })
  expect(create.mock.calls[0]![0]).toMatchObject({ name: 'Tidewater Outfitters', deliverables: [] })
})

test('a file the browser cannot read opens the problem step', async () => {
  vi.spyOn(FileReader.prototype, 'readAsDataURL').mockImplementation(function (this: FileReader) { this.onerror?.(new ProgressEvent('error') as ProgressEvent<FileReader>) })
  const { readAgreementDraft } = setup()
  typeName()
  chooseFile()
  await screen.findByText(en.readFileProblem)
  expect(screen.getByText(en.fileReadError)).toBeTruthy()
  expect(readAgreementDraft).not.toHaveBeenCalled()
})

test('a local read failure blames the file, not the AI provider, and offers only Back and Start blank', async () => {
  const readAgreementDraft = vi.fn(async (): Promise<string> => { throw new Error('No readable PDF text was found.') })
  const { extractAgreementDraft, create } = setup({ readAgreementDraft })
  typeName()
  chooseFile()
  await screen.findByText(en.readFileProblem)
  expect(screen.queryByText(en.readProblem)).toBeNull()
  const details = screen.getByText(en.readFileDetails).closest('details')!
  expect(within(details).getByText('No readable PDF text was found.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.tryAgain })).toBeNull()
  expect(extractAgreementDraft).not.toHaveBeenCalled()
  click(en.addBlank)
  await waitFor(() => { expect(create).toHaveBeenCalledTimes(1) })
})

test('a provider failure after a successful local read keeps the provider text and all three choices', async () => {
  setup({ extractAgreementDraft: vi.fn(async (): Promise<string> => { throw new Error('Invalid API key') }) })
  typeName()
  chooseFile()
  await screen.findByText(en.readProblem)
  expect(screen.queryByText(en.readFileProblem)).toBeNull()
  for (const name of [en.tryAgain, en.addBlank, en.back]) expect(screen.getByRole('button', { name: new RegExp(`^${name}`) })).toBeTruthy()
})

test('a create that does not save keeps the review open and stores no file', async () => {
  const { attachReviewed, onCreated, create } = setup({ create: vi.fn(async () => false) })
  typeName()
  chooseFile()
  await review()
  click(en.createDashboard)
  await waitFor(() => { expect(create).toHaveBeenCalledTimes(1) })
  expect(attachReviewed).not.toHaveBeenCalled()
  expect(onCreated).not.toHaveBeenCalled()
  expect(screen.getByRole('region', { name: en.reviewTitle })).toBeTruthy()
})

test('when the file cannot be stored after the dashboard exists, the dialog says so and Open dashboard continues', async () => {
  const attachReviewed = vi.fn(async (..._args: string[]): Promise<string> => { throw new Error('Disk full') })
  const { create, onCreated } = setup({ attachReviewed })
  typeName()
  chooseFile()
  await review()
  click(en.createDashboard)
  const alert = await screen.findByRole('alert')
  expect(alert.textContent).toBe(t('attachAfterCreateFailed', { message: 'Disk full' }))
  expect(onCreated).not.toHaveBeenCalled()
  expect(screen.queryByRole('region', { name: en.reviewTitle })).toBeNull()
  click(en.openNewDashboard)
  expect(onCreated).toHaveBeenCalledWith(create.mock.calls[0]![0].id)
})

test('Try saving the file again repeats the store with the same agreement id, fails again with the new message, then succeeds', async () => {
  const attachReviewed = vi.fn(async (..._args: string[]): Promise<string> => '{}')
  attachReviewed.mockRejectedValueOnce(new Error('Disk full'))
  attachReviewed.mockRejectedValueOnce(new Error('Still full'))
  const { create, onCreated } = setup({ attachReviewed })
  typeName()
  chooseFile()
  await review()
  click(en.createDashboard)
  await screen.findByText(t('attachAfterCreateFailed', { message: 'Disk full' }))
  click(en.retryAttach)
  await screen.findByText(t('attachAfterCreateFailed', { message: 'Still full' }))
  expect(onCreated).not.toHaveBeenCalled()
  click(en.retryAttach)
  await waitFor(() => { expect(onCreated).toHaveBeenCalledWith(create.mock.calls[0]![0].id) })
  expect(attachReviewed).toHaveBeenCalledTimes(3)
  expect(attachReviewed.mock.calls[1]).toEqual(attachReviewed.mock.calls[0])
  expect(attachReviewed.mock.calls[2]).toEqual(attachReviewed.mock.calls[0])
})

test('closing is ignored while a save is in progress, so a failed file store is still shown', async () => {
  let finishCreate!: (saved: boolean) => void
  const create = vi.fn(() => new Promise<boolean>((resolve) => { finishCreate = resolve }))
  const attachReviewed = vi.fn(async (..._args: string[]): Promise<string> => { throw new Error('Disk full') })
  const { onClose } = setup({ create, attachReviewed })
  typeName()
  chooseFile()
  await review()
  click(en.createDashboard)
  await waitFor(() => { expect(create).toHaveBeenCalledTimes(1) })
  fireEvent.keyDown(document, { key: 'Escape' })
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  expect(onClose).not.toHaveBeenCalled()
  finishCreate(true)
  await screen.findByRole('alert')
  expect(onClose).not.toHaveBeenCalled()
})

test('on the review step a click on the page mask is ignored, while Escape and the close button still close', async () => {
  const mask = () => document.querySelector('[role="presentation"] > [aria-hidden="true"]') as HTMLElement
  const { onClose } = setup()
  typeName()
  fireEvent.click(mask())
  expect(onClose).toHaveBeenCalledTimes(1)
  chooseFile()
  await review()
  fireEvent.click(mask())
  expect(onClose).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: en.close }))
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(onClose).toHaveBeenCalledTimes(3)
})

test('the review says Create dashboard, not Add to dashboard, when nothing is saved yet', async () => {
  setup()
  typeName()
  chooseFile()
  const shown = await review()
  expect(within(shown).getByText(en.createHelp)).toBeTruthy()
  expect(within(shown).queryByText(en.reviewHelp)).toBeNull()
})

test('focus starts in the name input and moves to each step\'s heading or first control', async () => {
  setup()
  expect(document.activeElement).toBe(screen.getByLabelText(en.addNameHelp))
  typeName()
  click(en.addPaste)
  expect(document.activeElement).toBe(screen.getByRole('textbox', { name: en.copyPrompt }))
  click(en.back)
  expect(document.activeElement).toBe(screen.getByLabelText(en.addNameHelp))
  chooseFile()
  await review()
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: en.reviewTitle }))
  expect(document.activeElement?.getAttribute('tabindex')).toBe('-1')
})

test('a storage failure that is not an Error reports its text', async () => {
  const attachReviewed = vi.fn(async (..._args: string[]): Promise<string> => { throw 'Quota' })
  setup({ attachReviewed })
  typeName()
  chooseFile()
  await review()
  click(en.createDashboard)
  expect((await screen.findByRole('alert')).textContent).toBe(t('attachAfterCreateFailed', { message: 'Quota' }))
})

test('an empty reading still offers a way out: Start blank creates a blank partnership with the default sections', async () => {
  const empty = validateExtraction({ summary: '', value: null, term: { start: null, end: null }, deliverables: [], items: [] }, pages)
  const extractAgreementDraft = vi.fn(async () => JSON.stringify({ pages, pageStates, extraction: empty }))
  const { create, onCreated } = setup({ extractAgreementDraft })
  typeName()
  chooseFile()
  await review()
  expect(screen.getByText(en.noExtractedItems)).toBeTruthy()
  click(en.addBlank)
  await waitFor(() => { expect(onCreated).toHaveBeenCalledTimes(1) })
  expect(create.mock.calls[0]![0]).toMatchObject({ name: 'Tidewater Outfitters', deliverables: [], commitments: [] })
  expect(create.mock.calls[0]![1]).toEqual(defaultDashboard())
})

test('Back from the review returns to the start step with the name kept', async () => {
  const { create } = setup()
  typeName()
  chooseFile()
  await review()
  click(en.back)
  expect(screen.getByLabelText<HTMLInputElement>(en.addNameHelp).value).toBe('Tidewater Outfitters')
  expect(screen.queryByRole('region', { name: en.reviewTitle })).toBeNull()
  expect(create).not.toHaveBeenCalled()
})
