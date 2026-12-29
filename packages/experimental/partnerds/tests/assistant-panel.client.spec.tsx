// @vitest-environment jsdom
/** Dashboard quick questions and dedicated conversation histories. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AssistantPanel } from '../src/client/AssistantPanel.tsx'
import { en } from '../src/client/locales.ts'
import { calendarDate } from '../src/domain.ts'
import type { Meeting } from '../src/domain.ts'
import { defaultDashboard } from '../src/schema.ts'

afterEach(cleanup)

const dictionary: Readonly<Record<string, string>> = en

const translate = (key: string, params?: Record<string, string | number>) =>
  Object.entries(params ?? {}).reduce((text, [name, value]) => text.replace(`{${name}}`, String(value)), dictionary[key] ?? key)

const turn = (prompt: string) => ({ id: prompt, prompt, answer: `Answer: ${prompt}`, dashboard: null, createdAt: '2026-10-02', sessionId: 'fixture', provider: 'fixture', model: 'fixture' })

function setup(quick = true, meetings?: Meeting[]) {
  const create = vi.fn().mockResolvedValueOnce('first-chat').mockResolvedValueOnce('second-chat')
  const open = vi.fn()
  const history = vi.fn().mockResolvedValue(JSON.stringify([turn('Saved question')]))
  const ask = vi.fn(async (request: { prompt: string }) => JSON.stringify(turn(request.prompt)))
  render(<AssistantPanel scope="fixture" meetings={meetings} conversationId={quick ? undefined : 'original'} chatOnly={!quick}
    quickChat={quick ? { create, open } : undefined} label="Fixture" examples={false}
    view={defaultDashboard()} versions={[]} busy={false} ask={ask} history={history}
    models={async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] })}
    apply={async () => true} t={key => dictionary[key] ?? key} />)
  return { create, open, history, ask }
}

it('accepts the visible question once without starting a chat or sending it', async () => {
  const { create, ask } = setup()
  const field = screen.getByRole<HTMLTextAreaElement>('textbox')
  field.focus()
  expect(fireEvent.keyDown(field, { key: 'Tab' })).toBe(false)
  expect(field.value).toBe(field.placeholder)
  expect(field.value).toMatchInlineSnapshot('"What should I focus on before the next conversation?"')
  expect(document.activeElement).toBe(field)
  expect(fireEvent.keyDown(field, { key: 'Tab' })).toBe(true)
  expect(create).not.toHaveBeenCalled()
  expect(ask).not.toHaveBeenCalled()
  fireEvent.keyDown(field, { key: 'Enter' })
  await screen.findByText(`Answer: ${en.askExample}`)
  expect(ask).toHaveBeenCalledOnce()
})

it('leaves modified Tab, composition, drafts and dashboard instructions alone', () => {
  setup()
  const field = screen.getByRole<HTMLTextAreaElement>('textbox')
  for (const flags of [
    { shiftKey: true }, { ctrlKey: true }, { altKey: true }, { metaKey: true },
    { isComposing: true }, { keyCode: 229 }, { repeat: true },
  ]) {
    expect(fireEvent.keyDown(field, { key: 'Tab', ...flags })).toBe(true)
    expect(field.value).toBe('')
  }
  for (const value of ['My question', ' ']) {
    fireEvent.change(field, { target: { value } })
    expect(fireEvent.keyDown(field, { key: 'Tab' })).toBe(true)
    expect(field.value).toBe(value)
  }
  fireEvent.change(field, { target: { value: '' } })
  fireEvent.change(screen.getByLabelText(en.promptMode), { target: { value: 'design' } })
  expect(field.placeholder).toBe(en.designExample)
  expect(fireEvent.keyDown(field, { key: 'Tab' })).toBe(true)
  expect(field.value).toBe('')
})

it('keeps Tab traversal on the generic workspace prompt', () => {
  render(<AssistantPanel scope={null} landing={{ empty: true, header: null }} chatOnly label="Fixture" examples
    view={defaultDashboard()} versions={[]} busy={false} ask={vi.fn()} history={async () => '[]'}
    models={async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] })}
    apply={async () => false} t={key => dictionary[key] ?? key} />)
  const field = screen.getByRole<HTMLTextAreaElement>('textbox')
  expect(field.placeholder).toBe(en.workspaceChatPlaceholder)
  expect(fireEvent.keyDown(field, { key: 'Tab' })).toBe(true)
  expect(field.value).toBe('')
})

async function send(prompt: string) {
  fireEvent.change(screen.getByRole('textbox'), { target: { value: prompt } })
  fireEvent.click(screen.getByRole('button', { name: en.sendQuestion }))
  await screen.findByText(`Answer: ${prompt}`)
}

it('keeps dashboard questions separate and displays only the latest answer', async () => {
  const { create, open, history, ask } = setup()
  await send('First question')
  await send('Second question')
  expect(history).not.toHaveBeenCalled()
  expect(create).toHaveBeenCalledTimes(2)
  expect(ask.mock.calls.map(([request]) => request)).toMatchObject([
    { conversationId: 'first-chat', prompt: 'First question' },
    { conversationId: 'second-chat', prompt: 'Second question' },
  ])
  expect(screen.queryByText('Answer: First question')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: en.openConversation }))
  expect(open).toHaveBeenCalledWith('second-chat')
  expect({ latest: screen.getByText('Answer: Second question').textContent, newChat: screen.getByRole('button', { name: en.newConversation }).textContent, continueChat: screen.getByRole('button', { name: en.openConversation }).textContent }).toMatchInlineSnapshot(`
    {
      "continueChat": "Continue in chat",
      "latest": "Answer: Second question",
      "newChat": "New chat",
    }
  `)
})

it('includes only the explicitly selected transcript in the next partnership question', async () => {
  const record = { id: 'pal-call', title: 'Sample call', date: calendarDate('2026-12-09'), notes: 'Transcript: sample.txt', deliverableIds: [], source: 'pal' as const }
  const { ask } = setup(false, [record, { ...record, id: 'manual', title: 'Manual call', source: 'manual' }])
  const source = screen.getByLabelText(en.attachMeetingTranscript) as HTMLSelectElement
  expect(source.value).toBe('')
  expect(screen.queryByRole('option', { name: /Manual call/ })).toBeNull()
  fireEvent.change(source, { target: { value: record.id } })
  expect(screen.getByText(en.transcriptProviderNotice)).toBeTruthy()
  await send('Draft from transcript')
  expect(ask.mock.calls[0]?.[0]).toMatchObject({ transcriptMeetingId: record.id })
  expect(source.value).toBe('')
  await send('Other question')
  expect(ask.mock.calls[1]?.[0]).not.toHaveProperty('transcriptMeetingId')
})

it('opens a new dedicated chat without sending a model request', async () => {
  const { create, open, ask } = setup()
  fireEvent.click(screen.getByRole('button', { name: en.newConversation }))
  await waitFor(() => { expect(open).toHaveBeenCalledWith('first-chat') })
  expect(create).toHaveBeenCalledOnce()
  expect(ask).not.toHaveBeenCalled()
})

it('loads saved history and appends replies in the dedicated conversation', async () => {
  const { create, history, ask } = setup(false)
  await screen.findByText('Answer: Saved question')
  await send('Follow-up')
  expect(history).toHaveBeenCalledWith('fixture', false, 'original', undefined)
  expect(create).not.toHaveBeenCalled()
  expect(ask.mock.calls[0]?.[0]).toMatchObject({ conversationId: 'original' })
  expect(screen.getByText('Answer: Saved question')).toBeTruthy()
  expect(screen.getByText('Answer: Follow-up')).toBeTruthy()
})

it('names the commitments widget by its Overview heading in the suggested layout preview', async () => {
  const ask = vi.fn(async (request: { prompt: string }) => JSON.stringify({ ...turn(request.prompt), dashboard: defaultDashboard() }))
  render(<AssistantPanel scope="fixture" quickChat={{ create: vi.fn().mockResolvedValue('chat'), open: vi.fn() }} label="Fixture" examples={false}
    view={defaultDashboard()} versions={[]} busy={false} ask={ask} history={vi.fn()}
    models={async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] })}
    apply={async () => true} t={key => dictionary[key] ?? key} />)
  await send('Show everything')
  expect(screen.getByText(`${en.comingUp} · ${en.visibleWidget}`)).toBeTruthy()
  expect(screen.queryByText(`${en.commitments} · ${en.visibleWidget}`)).toBeNull()
})

it('lists every partner layout option with a readable value in the suggested layout preview', async () => {
  const proposal = {
    ...defaultDashboard(), timelineZoom: 'month', meetingsRow: false, completedDeliverables: 'collapsed', comingUpDays: 30,
    comingUpOwner: 'partner', recentMeetings: true, recentMeetingsCount: 5, laneOrder: 'behind',
  }
  const ask = vi.fn(async (request: { prompt: string }) => JSON.stringify({ ...turn(request.prompt), dashboard: proposal }))
  render(<AssistantPanel scope="fixture" quickChat={{ create: vi.fn().mockResolvedValue('chat'), open: vi.fn() }} label="Fixture" examples={false}
    view={defaultDashboard()} versions={[]} busy={false} ask={ask} history={vi.fn()}
    models={async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] })}
    apply={async () => true} t={translate as never} />)
  await send('Change the layout')
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual([
    'Timeline zoom · Month', 'Meetings row · Hidden', 'Completed goals · Collapsed into one group',
    'Coming up · Next 30 days · Partner tasks', 'Recent meetings · Latest 5', 'Lane order · Behind schedule first',
  ])
})

it('shows Hidden for Coming up when the proposal turns it off', async () => {
  const dashboard = { ...defaultDashboard(), commitments: false }
  const ask = vi.fn(async (request: { prompt: string }) => JSON.stringify({ ...turn(request.prompt), dashboard }))
  render(<AssistantPanel scope="fixture" quickChat={{ create: vi.fn().mockResolvedValue('chat'), open: vi.fn() }} label="Fixture" examples={false}
    view={defaultDashboard()} versions={[]} busy={false} ask={ask} history={vi.fn()}
    models={async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] })}
    apply={async () => true} t={translate as never} />)
  await send('Hide coming up')
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toContain('Coming up · Hidden')
})

it('hides the recent meetings count and shows the portfolio preview without partner options', async () => {
  const dashboard = { ...defaultDashboard(), recentMeetings: false }
  const ask = vi.fn(async (request: { prompt: string }) => JSON.stringify({ ...turn(request.prompt), dashboard }))
  const quickChat = { create: vi.fn().mockResolvedValue('chat'), open: vi.fn() }
  const render1 = (scope: string | null) => render(<AssistantPanel scope={scope} quickChat={quickChat} label="Fixture" examples={false}
    view={defaultDashboard()} versions={[]} busy={false} ask={ask} history={vi.fn()}
    models={async () => JSON.stringify({ default: { provider: 'fixture', model: 'fixture' }, groups: [] })}
    apply={async () => true} t={translate as never} />)
  render1('fixture')
  await send('Hide meetings')
  expect(screen.getAllByRole('listitem').map(item => item.textContent)).toContain('Recent meetings · Hidden')
  cleanup()
  render1(null)
  await send('Hide meetings')
  expect(screen.queryAllByRole('listitem')).toEqual([])
})
