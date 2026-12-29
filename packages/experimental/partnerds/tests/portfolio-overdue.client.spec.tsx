// @vitest-environment jsdom
/** Inline check-off controls on Portfolio Home's Overdue card and the clickable overdue metric indicator. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useSyncExternalStore } from 'react'
import { ScheduleList } from '../src/client/Destinations.tsx'
import { Main } from '../src/client/Main.tsx'
import { en } from '../src/client/locales.ts'
import { PortfolioModel, type PortfolioSnapshot, type PortfolioTransport } from '../src/client/model.ts'
import type { MainProps } from '../src/client/props.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { Partnership, PartnershipId } from '../src/domain.ts'
import type { PortfolioScheduleItem } from '../src/portfolio-schedule.ts'
import { defaultDashboard, emptyPortfolio } from '../src/schema.ts'
import type { PortfolioDocument, PortfolioFocus } from '../src/schema.ts'

afterEach(cleanup)

const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}

function makePartner(id: string, name: string, commitments: Partnership['commitments']): Partnership {
  return {
    ...createPartnership(id as PartnershipId, name, calendarDate('2025-01-01')),
    stageHistory: [{ date: calendarDate('2025-01-01'), stage: 'active' }],
    commitments,
  }
}

function renderRealPortfolio(partners: Partnership[], persist?: PortfolioTransport['write'], portfolioFocus: PortfolioFocus = 'size') {
  const write = vi.fn(persist ?? (async (revision: number, json: string) =>
    JSON.stringify({ ...JSON.parse(json) as PortfolioDocument, revision: revision + 1 })))
  const model = new PortfolioModel({ read: vi.fn(), write, revision: vi.fn(), interval: vi.fn() })
  const store = model.snapshot
  const subscribe = (notify: () => void) => store.subscribe(notify)
  store.update((state) => {
    state.document = { ...emptyPortfolio(), revision: 4, partners, view: { ...defaultDashboard(), portfolioFocus } }
    state.loading = false
  })
  const view = {
    selected: null, conversationId: null, conversationRefresh: 0, mode: 'real' as const,
    page: 'portfolio' as const, adding: false, exampleDocument: emptyPortfolio(), welcomeOpen: false,
    directoryStage: '' as const,
  }
  const actions = {
    select: vi.fn(), conversation: vi.fn(), refreshConversations: vi.fn(), mode: vi.fn(),
    plugins: vi.fn(), add: vi.fn(), cancel: vi.fn(), customizeExamples: vi.fn(),
    directory: vi.fn(), stage: vi.fn(), dismissWelcome: vi.fn(),
  }

  function Wrapper() {
    return <Main {...({
      t, actions,
      useStore: <S,>(selector: (state: typeof view) => S) => selector(view),
      usePortfolio: <S,>(selector: (state: PortfolioSnapshot) => S) => selector(useSyncExternalStore(subscribe, () => store.getSnapshot())),
      save: (next: PortfolioDocument) => model.save(next), examples: vi.fn(), reload: vi.fn(), createConversation: vi.fn(),
      history: async () => '[]', ask: vi.fn(), files: async () => '[]',
      meetingSuggestions: async () => '[]', resolveSuggestion: vi.fn(), actionItemContext: vi.fn(),
      openMeetingTranscript: vi.fn(), resolveDeliverableSuggestion: vi.fn(), meetingInsights: vi.fn(),
      summarizeMeetingNow: vi.fn(), findLogos: vi.fn(), saveLogo: vi.fn(), logoImage: async () => '',
      models: async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] }),
    } as unknown as MainProps)} />
  }

  render(<Wrapper />)
  return { actions, write }
}

test('Overdue card shows inline check-off controls for overdue tasks, persists check-off without navigating, and row text still opens partner', async () => {
  const partners = [
    makePartner('partner-a', 'Cascade Trail Co.', [
      { id: 'task-overdue-1', title: 'Send hang-tag proofs', owner: 'us', due: calendarDate('2025-02-01'), completed: false, evidence: null, deliverableId: null, meetingId: null },
      { id: 'task-upcoming-1', title: 'Confirm winter shipment', owner: 'us', due: calendarDate('2099-02-02'), completed: false, evidence: null, deliverableId: null, meetingId: null },
    ]),
    makePartner('partner-b', 'Harbourview Roasters', [
      { id: 'task-overdue-2', title: 'Share renewal draft', owner: 'partner', due: calendarDate('2025-02-03'), completed: false, evidence: null, deliverableId: null, meetingId: null },
    ]),
  ]
  const { actions, write } = renderRealPortfolio(partners)
  const overdueCard = screen.getByRole('region', { name: en.overdueSchedule })
  expect(within(overdueCard).getByRole('button', { name: 'Mark complete: Send hang-tag proofs' })).toBeTruthy()
  expect(within(overdueCard).getByRole('button', { name: 'Mark complete: Share renewal draft' })).toBeTruthy()

  fireEvent.click(within(overdueCard).getByText('Share renewal draft'))
  expect(actions.select).toHaveBeenCalledTimes(1)
  expect(actions.select).toHaveBeenCalledWith('partner-b')

  fireEvent.click(within(overdueCard).getByRole('button', { name: 'Mark complete: Send hang-tag proofs' }))
  await waitFor(() => { expect(write).toHaveBeenCalledTimes(1) })
  expect(actions.select).toHaveBeenCalledTimes(1)

  const [revision, json] = write.mock.calls[0]!
  expect(revision).toBe(4)
  const savedDoc = JSON.parse(json) as PortfolioDocument
  expect(savedDoc.revision).toBe(4)
  const cascade = savedDoc.partners.find(p => p.id === 'partner-a')!
  expect(cascade.commitments.find(c => c.id === 'task-overdue-1')?.completed).toBe(true)
  expect(cascade.commitments.find(c => c.id === 'task-upcoming-1')?.completed).toBe(false)

  await waitFor(() => {
    expect(within(overdueCard).queryByText('Send hang-tag proofs')).toBeNull()
  })
  expect(within(overdueCard).getByText('Share renewal draft')).toBeTruthy()
})

test('ScheduleList renders check-off buttons only for tasks and handles goal/meeting items cleanly', () => {
  const partner = makePartner('partner-mix', 'Summit Gear Lab', [])
  const items: PortfolioScheduleItem[] = [
    { partner, kind: 'scheduleCommitment', id: 'task-1', title: 'Verify invoice', date: calendarDate('2025-02-01') },
    { partner, kind: 'scheduleDeliverable', id: 'goal-1', title: 'Q4 field testing wrap-up', date: calendarDate('2025-02-02') },
    { partner, kind: 'scheduleMeeting', id: 'mtg-1', title: 'Kickoff call', date: calendarDate('2025-02-03') },
  ]
  const open = vi.fn()
  const onComplete = vi.fn(async () => true)

  render(<ScheduleList items={items} t={t as MainProps['t']} open={open} onComplete={onComplete} />)

  expect(screen.getByRole('button', { name: 'Mark complete: Verify invoice' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: /Mark complete: Q4 field testing wrap-up/ })).toBeNull()
  expect(screen.queryByRole('button', { name: /Mark complete: Kickoff call/ })).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: /Q4 field testing wrap-up/ }))
  fireEvent.click(screen.getByRole('button', { name: /Kickoff call/ }))
  expect(open).toHaveBeenCalledTimes(2)
  expect(open).toHaveBeenCalledWith('partner-mix')
  expect(onComplete).not.toHaveBeenCalled()
})

test('inline check-off prevents double-submit while saving and surfaces save failures cleanly', async () => {
  const pending = Promise.withResolvers<string>()
  const partner = makePartner('partner-guard', 'Cascade Trail Co.', [
    { id: 'task-1', title: 'Send hang-tag proofs', owner: 'us', due: calendarDate('2025-02-01'), completed: false, evidence: null, deliverableId: null, meetingId: null },
  ])
  const { write } = renderRealPortfolio([partner], () => pending.promise)
  const overdueCard = screen.getByRole('region', { name: en.overdueSchedule })
  const checkButton = within(overdueCard).getByRole('button', { name: 'Mark complete: Send hang-tag proofs' })

  fireEvent.click(checkButton)
  fireEvent.click(checkButton)
  expect(write).toHaveBeenCalledTimes(1)
  expect((checkButton as HTMLButtonElement).disabled).toBe(true)
  expect(checkButton.getAttribute('aria-busy')).toBe('true')

  await act(async () => { pending.reject(new Error('Revision conflict')) })

  await waitFor(() => {
    expect(screen.getByRole('alert').textContent).toContain('Revision conflict')
  })
  expect((checkButton as HTMLButtonElement).disabled).toBe(false)
})

test('clicking the overdue indicator in Open tasks smoothly scrolls to and focuses the Overdue card', () => {
  const partner = makePartner('partner-scroll', 'Cascade Trail Co.', [
    { id: 'task-1', title: 'Send hang-tag proofs', owner: 'us', due: calendarDate('2025-02-01'), completed: false, evidence: null, deliverableId: null, meetingId: null },
  ])
  renderRealPortfolio([partner], undefined, 'engagement')
  const overdueCard = screen.getByRole('region', { name: en.overdueSchedule })
  const scrollIntoView = vi.fn()
  overdueCard.scrollIntoView = scrollIntoView

  const indicatorButton = screen.getByRole('button', { name: '1 overdue' })
  fireEvent.click(indicatorButton)

  expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
  expect(document.activeElement).toBe(overdueCard)
})

test('when there are zero overdue tasks, the indicator in Open tasks is plain text rather than a button', () => {
  const partner = makePartner('partner-zero', 'Cascade Trail Co.', [
    { id: 'task-future', title: 'Future milestone', owner: 'us', due: calendarDate('2099-01-15'), completed: false, evidence: null, deliverableId: null, meetingId: null },
  ])
  renderRealPortfolio([partner], undefined, 'engagement')
  expect(screen.queryByRole('button', { name: '0 overdue' })).toBeNull()
  expect(screen.getByText('0 overdue').getAttribute('data-alert')).toBe('false')
})
