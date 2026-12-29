// @vitest-environment jsdom
/** A refresh that shows another program's change leaves an open edit dialog and its draft alone. */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { useSyncExternalStore } from 'react'
import { afterEach, expect, test, vi } from 'vitest'
import { Main } from '../src/client/Main.tsx'
import { PortfolioModel } from '../src/client/model.ts'
import { en } from '../src/client/locales.ts'
import type { MainProps } from '../src/client/props.ts'
import { calendarDate, createPartnership } from '../src/domain.ts'
import type { Partnership, PartnershipId } from '../src/domain.ts'
import { emptyPortfolio, parsePortfolio } from '../src/schema.ts'
import type { PortfolioDocument } from '../src/schema.ts'

afterEach(cleanup)
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}

const acme = createPartnership('real:acme' as PartnershipId, 'Acme Foundation', calendarDate('2026-09-01'))

/** Real model over an in-memory file that another program can replace; saves obey the Host's revision check. */
function setup(mode: 'real' | 'examples' = 'real') {
  let stored: PortfolioDocument = { ...emptyPortfolio(), partners: [acme] }
  const model = new PortfolioModel({
    read: async () => JSON.stringify(stored),
    write: async (revision, json) => {
      if (revision !== stored.revision) throw new Error('Portfolio changed. Reload before saving again.')
      stored = { ...parsePortfolio(json), revision: revision + 1 }
      return JSON.stringify(stored)
    },
    revision: async () => JSON.stringify({ revision: stored.revision }),
    interval: async () => JSON.stringify({ refreshMs: 3000 }),
  })
  const view = {
    selected: acme.id, conversationId: null, conversationRefresh: 0, mode,
    page: 'portfolio' as const, adding: false, exampleDocument: emptyPortfolio(),
  }
  const actions = {
    select: vi.fn(), conversation: vi.fn(), refreshConversations: vi.fn(), mode: vi.fn(),
    plugins: vi.fn(), add: vi.fn(), cancel: vi.fn(), customizeExamples: vi.fn(),
  }
  const save = vi.fn((document: PortfolioDocument) => model.save(document))
  render(<Main {...({
    t, actions, save,
    useStore: <S,>(selector: (state: typeof view) => S) => selector(view),
    usePortfolio: <S,>(selector: (state: ReturnType<typeof model.snapshot.getSnapshot>) => S) => useSyncExternalStore(
      listener => model.snapshot.subscribe(listener), () => selector(model.snapshot.getSnapshot()),
    ),
    examples: vi.fn(), reload: vi.fn(), createConversation: vi.fn(), history: async () => '[]', ask: vi.fn(), files: async () => '[]', meetingSuggestions: async () => '[]', resolveSuggestion: vi.fn(), actionItemContext: vi.fn(), openMeetingTranscript: vi.fn(), resolveDeliverableSuggestion: vi.fn(), meetingInsights: vi.fn(), summarizeMeetingNow: vi.fn(),
    models: async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] }),
  } as unknown as MainProps)} />)
  /** Another program replaces the file: Pal records a meeting and a task from it, one revision higher. */
  const palRecordsMeeting = (): Partnership => {
    const meeting = { id: 'pal-meeting', date: calendarDate('2026-10-08'), title: 'Pal recorded call', notes: '', deliverableIds: [], source: 'pal' as const }
    const task = { id: 'pal-task', title: 'Send the Pal recap', owner: 'us' as const, due: null, completed: false, evidence: null, deliverableId: null, meetingId: meeting.id }
    const partner = { ...acme, meetings: [meeting], commitments: [task] }
    stored = { ...stored, revision: stored.revision + 1, partners: [partner] }
    return partner
  }
  return { model, save, palRecordsMeeting, stored: () => stored }
}

test('a refresh keeps the open task dialog and its draft, says the data changed, and saving applies the edit to the latest record', async () => {
  const { model, save, palRecordsMeeting, stored } = setup()
  await act(async () => { await model.load() })
  expect(screen.queryByRole('status')).toBeNull()
  fireEvent.click(within(await screen.findByRole('region', { name: 'Coming up' })).getByRole('button', { name: 'Add commitment' }))
  const dialog = screen.getByRole('dialog', { name: 'Add a task' })
  fireEvent.change(within(dialog).getByLabelText('Task'), { target: { value: 'Draft in progress' } })

  palRecordsMeeting()
  expect(await act(() => model.refresh())).toBe(true)

  expect(screen.getByRole('status').textContent).toBe(en.updatedElsewhere)
  expect(en.updatedElsewhere).toBe('Updated from another app')
  expect(within(screen.getByRole('dialog', { name: 'Add a task' })).getByLabelText('Task')).toHaveProperty('value', 'Draft in progress')
  expect(within(screen.getByRole('region', { name: 'Coming up' })).getByText('Send the Pal recap')).toBeTruthy()

  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Save changes' }))
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  await waitFor(() => { expect(screen.queryByRole('dialog')).toBeNull() })
  const saved = stored().partners[0]!
  expect(saved.meetings.map(item => item.id)).toEqual(['pal-meeting'])
  expect(saved.commitments.map(item => item.title)).toEqual(['Send the Pal recap', 'Draft in progress'])
  expect(screen.queryByRole('status')).toBeNull()
})

test('the example portfolio never shows the changed-elsewhere status', async () => {
  const { model, palRecordsMeeting } = setup('examples')
  await act(async () => { await model.load() })
  palRecordsMeeting()
  await act(() => model.refresh())
  expect(model.snapshot.getSnapshot().updatedElsewhere).toBe(true)
  expect(screen.queryByRole('status')).toBeNull()
})
