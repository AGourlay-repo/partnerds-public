// @vitest-environment jsdom
/** The portfolio list shows each partner's most urgent open task as its next action. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { Main } from '../src/client/Main.tsx'
import { en } from '../src/client/locales.ts'
import type { MainProps } from '../src/client/props.ts'
import type { Partnership } from '../src/domain.ts'
import { validateExtraction } from '../src/agreement-context.ts'
import { examplePortfolio } from '../src/examples.ts'
import { dashboardFor } from '../src/dashboard.ts'
import { defaultDashboard, emptyPortfolio } from '../src/schema.ts'
import type { PortfolioDocument } from '../src/schema.ts'

afterEach(cleanup)
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}

interface Setup { page?: 'portfolio' | 'chat'; document?: PortfolioDocument; selected?: string; adding?: boolean; mode?: 'real' | 'examples'; extractContextDraft?: MainProps['extractContextDraft'] }
function renderPortfolio(examples: Partnership[] = examplePortfolio(), setup: Setup = {}) {
  const view = {
    selected: setup.selected ?? null, conversationId: null, conversationRefresh: 0, mode: setup.mode ?? 'examples',
    page: setup.page ?? 'portfolio', adding: setup.adding ?? false, exampleDocument: setup.document ?? emptyPortfolio(),
  }
  const portfolio = {
    document: setup.document ?? emptyPortfolio(), examples, loading: false, busy: false, error: null, updatedElsewhere: false,
  }
  const ask = vi.fn()
  const save = vi.fn(async (_document: PortfolioDocument) => true)
  const examplesFn = vi.fn((_partners: Partnership[]) => {})
  const actions = {
    select: vi.fn(), conversation: vi.fn(), refreshConversations: vi.fn(), mode: vi.fn(),
    plugins: vi.fn(), add: vi.fn(), cancel: vi.fn(), customizeExamples: vi.fn(), directory: vi.fn(),
  }
  render(<Main {...({
    t, actions,
    useStore: <S,>(selector: (state: typeof view) => S) => selector(view),
    usePortfolio: <S,>(selector: (state: typeof portfolio) => S) => selector(portfolio),
    save, examples: examplesFn, extractContextDraft: setup.extractContextDraft, reload: vi.fn(), createConversation: vi.fn(),
    history: async () => '[]', ask, files: async () => '[]', meetingSuggestions: async () => '[]', resolveSuggestion: vi.fn(), actionItemContext: vi.fn(), openMeetingTranscript: vi.fn(), resolveDeliverableSuggestion: vi.fn(), meetingInsights: vi.fn(), summarizeMeetingNow: vi.fn(),
    models: async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] }),
  } as unknown as MainProps)} />)
  return { actions, save, ask, examples: examplesFn }
}
test('Portfolio shows Option A layout without legacy report or customize disclosures', () => {
  renderPortfolio()
  expect(screen.queryByText(en.portfolioReports)).toBeNull()
  expect(screen.queryByText(en.customize)).toBeNull()
  expect(screen.queryByText(en.day)).toBeNull()
  expect(screen.getByRole('button', { name: en.viewSettings })).toBeTruthy()
})

test('Example portfolio top bar offers compact mobile copy alongside desktop copy and switches to My Portfolio', () => {
  const { actions } = renderPortfolio()
  expect(screen.getByText(en.exampleNotice)).toBeTruthy()
  expect(screen.getByText(en.exampleNoticeShort)).toBeTruthy()
  const switchButton = screen.getByText(en.openMyPortfolioShort).closest('button')
  expect(switchButton).toBeTruthy()
  if (!switchButton) return
  expect(switchButton.textContent).toContain(en.openMyPortfolio)
  fireEvent.click(switchButton)
  expect(actions.mode).toHaveBeenCalledWith('real')
})

test('Chat opens one local briefing, keeps the draft and links overdue commitments to their partner', () => {
  const records = examplePortfolio()
  const { actions, ask } = renderPortfolio(records, { page: 'chat' })
  const toggle = screen.getByRole('button', { name: en.day, expanded: false })
  const draft = screen.getByRole('textbox') as HTMLTextAreaElement
  fireEvent.change(draft, { target: { value: 'Unsent question' } })
  expect(screen.queryByRole('region', { name: en.day })).toBeNull()
  fireEvent.click(toggle)
  const panel = screen.getByRole('region', { name: en.day })
  expect(toggle.getAttribute('aria-controls')).toBe(panel.id)
  expect(toggle.getAttribute('aria-expanded')).toBe('true')
  expect(within(panel).getByRole('heading').textContent).toBe('1 overdue')
  expect(within(panel).getAllByRole('button').map(row => row.textContent)).toMatchInlineSnapshot(`
    [
      "Confirm the fall planning meetingNorthline Outdoors · 2026-09-09 ↗",
    ]
  `)
  fireEvent.click(toggle)
  expect(screen.queryByRole('region', { name: en.day })).toBeNull()
  fireEvent.click(toggle)
  fireEvent.click(within(screen.getByRole('region', { name: en.day })).getByRole('button'))
  expect(actions.select).toHaveBeenCalledWith(records.find(p => p.name === 'Northline Outdoors')!.id)
  expect(draft.value).toBe('Unsent question')
  expect(ask).not.toHaveBeenCalled()
})

test('Chat shows an empty local briefing when nothing is overdue', () => {
  const { ask } = renderPortfolio([], { page: 'chat' })
  fireEvent.click(screen.getByRole('button', { name: en.day }))
  expect(screen.getByText(en.noFocus)).toBeTruthy()
  expect(ask).not.toHaveBeenCalled()
})

test('Portfolio size focus shows size KPIs, pipeline stages, and the portfolio growth chart', () => {
  const { actions } = renderPortfolio()
  expect(tile(en.metricActiveRenewal)).toEqual(['3', '2 active · 1 renewal'])
  expect(tile(en.metricTotalOpen)).toEqual(['4', '0 added this month'])
  expect(tile(en.metricProspects)).toEqual(['1', en.metricOpenPipeline])
  expect(tile(en.metricClosed)).toEqual(['0', en.metricClosedSub])
  const growth = screen.getByRole('img', { name: en.growth })
  expect(growth.querySelector('title')?.textContent).toBe('2026-06-15: 1; 2026-07-10: 2; 2026-08-04: 3; 2026-08-20: 4; 2026-09-11: 4')
  const pipeline = screen.getByText(en.pipeline).closest('div')!
  expect(Array.from(pipeline.querySelectorAll('button')).map(row => row.textContent))
    .toEqual(['Prospect1', 'Active2', 'Renewal1', 'Closed0'])
  expect(Array.from(pipeline.querySelectorAll('i')).map(bar => bar.style.width)).toEqual(['50%', '100%', '50%', '0%'])
  fireEvent.click(within(pipeline).getByRole('button', { name: /Prospect/ }))
  expect(actions.directory).toHaveBeenCalledWith('prospect')
})

test('View settings popover opens, changes portfolioFocus, persists in real mode, and closes on Escape or outside click', async () => {
  const partner = savedPartner()
  const document = { ...emptyPortfolio(), partners: [partner] }
  const { save } = renderPortfolio([], { mode: 'real', document })

  const trigger = screen.getByRole('button', { name: en.viewSettings })
  fireEvent.click(trigger)
  const popover = screen.getByRole('dialog', { name: en.viewSettings })
  const select = within(popover).getByLabelText(en.whatIsImportant) as HTMLSelectElement
  expect(select.value).toBe('size')

  fireEvent.change(select, { target: { value: 'revenue' } })
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  expect(save.mock.calls[0]![0].view.portfolioFocus).toBe('revenue')

  fireEvent.keyDown(select, { key: 'Escape' })
  expect(screen.queryByRole('dialog', { name: en.viewSettings })).toBeNull()

  fireEvent.click(trigger)
  expect(screen.getByRole('dialog', { name: en.viewSettings })).toBeTruthy()
  fireEvent.pointerDown(screen.getByRole('heading', { name: en.portfolio }))
  expect(screen.queryByRole('dialog', { name: en.viewSettings })).toBeNull()
})

test('Revenue generating for year focus displays honest coverage, summed annual values, and missing-value rows', () => {
  const { actions } = renderPortfolio(undefined, {
    document: { ...emptyPortfolio(), view: { ...defaultDashboard(), portfolioFocus: 'revenue' } },
  })
  expect(tile('Annual revenue (2026)')).toEqual(['$33,000', '2 of 3 values recorded'])
  expect(tile('Active in 2026')).toEqual(['3', 'Active & renewal overlapping 2026'])
  expect(tile(en.metricValuesRecorded)).toEqual(['2 of 3', '1 without annual value'])
  expect(tile('Renewing in 2026')).toEqual(['1', '$8,000 recorded'])
  expect(screen.getByText('$25,000/yr')).toBeTruthy()
  expect(screen.getByText('$8,000/yr')).toBeTruthy()
  expect(screen.getByText(en.noAnnualValueYet)).toBeTruthy()
  expect(screen.getByText('Agreement: $12,000')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /Harbour Supply/ }))
  expect(actions.select).toHaveBeenCalledWith('example:harbour')
})

test('Engagement focus shows meetings, going quiet list, open tasks, and relationship health', () => {
  const { actions } = renderPortfolio(undefined, {
    document: { ...emptyPortfolio(), view: { ...defaultDashboard(), portfolioFocus: 'engagement' } },
  })
  expect(tile(en.metricMeetings)).toEqual(['1', '1 last month'])
  expect(tile(en.metricQuiet)).toEqual(['2', 'No meeting in 30 days'])
  expect(tile(en.metricOpen)).toEqual(['9', '1 overdue'])
  expect(tile(en.metricNeedsAttention)).toEqual(['2', '1 at risk'])
  expect(screen.getByText(en.health)).toBeTruthy()
  const quietSection = screen.getByRole('region', { name: 'Going quiet (30+ days)' })
  expect(within(quietSection).getByText('Cedar Coffee')).toBeTruthy()
  expect(within(quietSection).getByText('Fieldwork Co.')).toBeTruthy()
  fireEvent.click(within(quietSection).getByRole('button', { name: /Cedar Coffee/ }))
  expect(actions.select).toHaveBeenCalledWith('example:cedar')
})

test('Leads focus shows prospect KPIs, prospect rows, and links to filtered Partnerships directory', () => {
  const { actions } = renderPortfolio(undefined, {
    document: { ...emptyPortfolio(), view: { ...defaultDashboard(), portfolioFocus: 'leads' } },
  })
  expect(tile(en.metricActiveProspects)).toEqual(['1', en.metricViewInPartnerships])
  expect(tile(en.metricAddedMonth)).toEqual(['0', '1 added in 2026'])
  expect(tile(en.metricQuietProspects)).toEqual(['1', 'No meeting in 30 days'])
  expect(tile('Won in 2026')).toEqual(['0', en.metricConvertedActive])
  expect(screen.getByText('Fieldwork Co.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.viewProspects }))
  expect(actions.directory).toHaveBeenCalledWith('prospect')
})

const notes = 'Spring cleanup event is due April 15, 2027.'
const context = validateExtraction({
  summary: 'Pasted summary.', value: null, term: { start: null, end: null }, deliverables: [], items: [],
}, [notes])

test('Add partnership opens the walkthrough instead of an inline form', () => {
  const { actions } = renderPortfolio(undefined, { adding: true })
  expect(screen.getByRole('dialog', { name: en.addTitle })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.cancel }))
  expect(actions.cancel).toHaveBeenCalledTimes(1)
})

test('an example partnership is added to the examples with a blank start, then selected', async () => {
  const { actions, examples, save } = renderPortfolio([], { adding: true })
  fireEvent.change(screen.getByLabelText(en.addNameHelp), { target: { value: 'Harbour Trust' } })
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.addBlank) }))
  await waitFor(() => { expect(actions.select).toHaveBeenCalledTimes(1) })
  expect(examples.mock.calls[0]![0].map(item => [item.name, item.example])).toEqual([['Harbour Trust', true]])
  expect(save).not.toHaveBeenCalled()
})

test('a real partnership is saved with its chosen dashboard sections as one reversible change', async () => {
  const extractContextDraft = vi.fn(async () => JSON.stringify({ extraction: context }))
  const { actions, save } = renderPortfolio([], { adding: true, mode: 'real', extractContextDraft })
  fireEvent.change(screen.getByLabelText(en.addNameHelp), { target: { value: 'Harbour Trust' } })
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.addPaste) }))
  fireEvent.change(screen.getByLabelText(en.pasteAnswer), { target: { value: notes } })
  fireEvent.click(screen.getByRole('button', { name: en.continue }))
  await screen.findByRole('region', { name: en.reviewTitle })
  fireEvent.click(screen.getByRole('button', { name: en.createDashboard }))
  await waitFor(() => { expect(actions.select).toHaveBeenCalledTimes(1) })
  const saved = save.mock.calls[0]![0]
  const record = saved.partners[0]!
  expect(record.name).toBe('Harbour Trust')
  expect(saved.partnerDashboards[record.id]!.view).toMatchObject({ health: false, summary: true, commitments: true })
  expect(saved.partnerDashboards[record.id]!.versions.map(item => item.name)).toEqual([en.setupLayout])
  expect(actions.select).toHaveBeenCalledWith(record.id)
})

test('a real blank start keeps the default dashboard without a restore point', async () => {
  const { actions, save } = renderPortfolio([], { adding: true, mode: 'real' })
  fireEvent.change(screen.getByLabelText(en.addNameHelp), { target: { value: 'Harbour Trust' } })
  fireEvent.click(screen.getByRole('button', { name: new RegExp(en.addBlank) }))
  await waitFor(() => { expect(actions.select).toHaveBeenCalledTimes(1) })
  const saved = save.mock.calls[0]![0]
  expect(saved.partners.map(item => item.name)).toEqual(['Harbour Trust'])
  expect(saved.partnerDashboards).toEqual({})
})

const savedPartner = (): Partnership => ({ ...examplePortfolio()[0]!, example: false })
const field = (name: string) => screen.getByLabelText(name)

test('a real partner layout change saves for that partner only, with a restore point', async () => {
  const partner = savedPartner()
  const document = { ...emptyPortfolio(), partners: [partner] }
  const { save } = renderPortfolio([], { mode: 'real', selected: partner.id, document })
  fireEvent.change(field(en.optLaneOrder), { target: { value: 'due' } })
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  const saved = save.mock.calls[0]![0]
  expect(dashboardFor(saved, partner.id).view).toEqual({ ...defaultDashboard(), laneOrder: 'due' })
  expect(dashboardFor(saved, partner.id).versions).toHaveLength(1)
  expect(dashboardFor(saved, partner.id).versions[0]!.view).toEqual(defaultDashboard())
  expect(saved.view).toEqual(document.view)
})

test('Undo last change and Restore default save the earlier and default layouts for the partner', async () => {
  const partner = savedPartner()
  const earlier = { ...defaultDashboard(), comingUpDays: 7 as const }
  const document: PortfolioDocument = { ...emptyPortfolio(), partners: [partner], partnerDashboards: {
    [partner.id]: { view: { ...earlier, laneOrder: 'behind' }, versions: [{ id: 'v1', name: 'x', createdAt: '2026-09-11T00:00:00.000Z', prompt: 'x', view: earlier }] },
  } }
  const { save } = renderPortfolio([], { mode: 'real', selected: partner.id, document })
  const controls = within(screen.getByText(en.customize).closest('details')!)
  fireEvent.click(controls.getByRole('button', { name: en.undoLayout }))
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  expect(dashboardFor(save.mock.calls[0]![0], partner.id).view).toEqual(earlier)
  fireEvent.click(controls.getByRole('button', { name: en.restore }))
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(2) })
  expect(dashboardFor(save.mock.calls[1]![0], partner.id).view).toEqual(defaultDashboard())
})

test('example mode keeps a partner layout change in memory without saving', async () => {
  const partner = examplePortfolio()[0]!
  const { actions, save } = renderPortfolio(examplePortfolio(), { mode: 'examples', selected: partner.id })
  fireEvent.click(screen.getByRole('checkbox', { name: en.showMeetingsRow }))
  await waitFor(() => { expect(actions.customizeExamples).toHaveBeenCalledTimes(1) })
  const updated = actions.customizeExamples.mock.calls[0]![0] as PortfolioDocument
  expect(dashboardFor(updated, partner.id).view.meetingsRow).toBe(false)
  expect(save).not.toHaveBeenCalled()
})

/** The number and note shown on one overview tile. */
function tile(label: string): (string | null | undefined)[] {
  const strip = screen.getByRole('region', { name: en.metrics })
  const item = within(strip).getByText(label).closest('[class*="metric"]')!
  return [item.querySelector('strong')?.textContent, item.querySelector('small')?.textContent]
}
