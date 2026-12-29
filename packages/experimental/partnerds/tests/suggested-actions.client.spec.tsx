// @vitest-environment jsdom
/** An opened Pal meeting shows its summary, and Assign tasks adds its suggested goals and tasks goal by goal, or dismisses them. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { DateField } from '../src/client/DateField.tsx'
import { RecentMeetings } from '../src/client/PartnerActivity.tsx'
import { MeetingInsights } from '../src/client/SuggestedActions.tsx'
import type { MeetingInsightsState, SuggestionHandlers } from '../src/client/SuggestedActions.tsx'
import type { ActionItem, DeliverableSuggestion } from '../src/meeting-summary.ts'
import { fullDate } from '../src/client/format.ts'
import { en } from '../src/client/locales.ts'
import { calendarDate } from '../src/domain.ts'
import type { Meeting, Partnership } from '../src/domain.ts'
import { addMeetingGoalWithTasks, addMeetingTask } from '../src/editing.ts'
import { examplePortfolio } from '../src/examples.ts'
import { defaultDashboard } from '../src/schema.ts'

afterEach(cleanup)
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}
const translate = t as never
const today = calendarDate('2026-11-13')
const meeting: Meeting = {
  id: 'm-pal', date: calendarDate('2026-10-26'), title: 'Call with Cedar · 10:00', deliverableIds: [], source: 'pal',
  notes: 'AI summary\nOld.\n\nRecorded with Partnerds Pal: 57 min, You and Them.\n\nTranscript: call transcript.txt',
}
const partner = (): Partnership => ({ ...examplePortfolio()[0]!, example: false, meetings: [meeting] })
const firstGoal = () => partner().deliverables[0]!
const summary = 'A renewal call about the spring label.\nDiscussed:\n- Spring label\n- Order sizes\nDecisions:\nNone stated.\nFollow-ups:\n- Send proof'
const tasks: ActionItem[] = [
  { id: 'a1', title: 'Send the spring label proof', owner: 'us', due: calendarDate('2026-11-20'), quote: 'We want to renew.', status: 'pending',
    deliverableId: firstGoal().id, suggestedDeliverableId: null, goalTitle: null },
  { id: 'a2', title: 'Confirm the order size', owner: null, due: null, quote: null, status: 'pending', deliverableId: 'deleted-goal',
    suggestedDeliverableId: null, goalTitle: null },
]
const ready = (deliverables: DeliverableSuggestion[] = [], items: ActionItem[] = tasks): MeetingInsightsState =>
  ({ state: 'ready', summary, deliverables, items })

function handlers(overrides: Partial<SuggestionHandlers> = {}): SuggestionHandlers {
  return {
    assign: vi.fn(async () => true), dismiss: vi.fn(async () => undefined),
    dismissDeliverable: vi.fn(async () => undefined), context: vi.fn(async () => '{"lines":[]}'), openTranscript: vi.fn(async () => undefined),
    ...overrides,
  }
}

interface Opening { load: () => Promise<string>; summarize?: () => Promise<string>; handlers?: SuggestionHandlers; onChanged?: () => void }
function open(states: Opening) {
  render(<MeetingInsights partner={partner()} meetingId="m-pal" busy={false} t={translate} load={states.load}
    summarize={states.summarize ?? vi.fn()} handlers={states.handlers ?? handlers()} onChanged={states.onChanged ?? vi.fn()} />)
}
const rowOf = (title: string) => screen.getByDisplayValue(title).closest('li') as HTMLElement
/** Opens the Assign tasks form once the summary is ready. */
async function openForm(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: en.assignTasks }))
  return screen.getByRole('region', { name: en.assignTasks })
}
const ticked = (form: HTMLElement) => within(form).getAllByRole<HTMLInputElement>('checkbox').filter(box => box.checked)
  .map(box => box.getAttribute('aria-label'))

test('a ready summary reads as an opening sentence and headed lists, with empty headings left out', async () => {
  open({ load: async () => JSON.stringify(ready()) })
  expect(await screen.findByText('A renewal call about the spring label.')).toBeTruthy()
  const discussed = screen.getByRole('region', { name: en.summaryDiscussed })
  expect(within(discussed).getAllByRole('listitem').map(item => item.textContent)).toEqual(['Spring label', 'Order sizes'])
  expect(screen.queryByRole('region', { name: en.summaryDecisions })).toBeNull()
  expect(screen.getByRole('region', { name: en.summaryFollowUps })).toBeTruthy()
  expect(screen.getByText('Suggested: 0 goals · 2 tasks')).toBeTruthy()
  expect(screen.queryByRole('region', { name: en.assignTasks })).toBeNull()
})

test('a meeting without a summary is summarized on opening, and a failed summary offers Try again', async () => {
  let finish: (json: string) => void = () => undefined
  const summarize = vi.fn(() => new Promise<string>((resolve) => { finish = resolve }))
  const onChanged = vi.fn()
  open({ load: async () => '{"state":"none"}', summarize, onChanged })
  expect(await screen.findByRole('status')).toHaveProperty('textContent', en.summarizingCall)
  finish(JSON.stringify(ready()))
  expect(await screen.findByText('A renewal call about the spring label.')).toBeTruthy()
  expect(onChanged).toHaveBeenCalledTimes(1)
  cleanup()
  const retry = vi.fn(async () => JSON.stringify(ready()))
  open({ load: async () => '{"state":"error","error":"The model was busy."}', summarize: retry })
  expect((await screen.findByRole('alert')).textContent).toBe('The summary did not finish: The model was busy.')
  fireEvent.click(screen.getByRole('button', { name: en.tryAgain }))
  expect(await screen.findByText('A renewal call about the spring label.')).toBeTruthy()
  expect(retry).toHaveBeenCalledWith(false)
})

test('Summarize again reruns a finished summary and shows the fresh one', async () => {
  const summarize = vi.fn(async () => JSON.stringify({ ...ready(), summary: 'A fresh summary.' }))
  const onChanged = vi.fn()
  open({ load: async () => JSON.stringify(ready()), summarize, onChanged })
  fireEvent.click(await screen.findByRole('button', { name: en.summarizeAgain }))
  expect(await screen.findByText('A fresh summary.')).toBeTruthy()
  expect(summarize).toHaveBeenCalledWith(true)
  expect(onChanged).toHaveBeenCalledTimes(1)
})

test('a meeting without a Pal transcript renders nothing', async () => {
  const load = vi.fn(async () => '{"state":"unavailable"}')
  const { container } = render(<MeetingInsights partner={partner()} meetingId="m-pal" busy={false} t={translate} load={load}
    summarize={vi.fn()} handlers={handlers()} onChanged={vi.fn()} />)
  await waitFor(() => { expect(load).toHaveBeenCalled() })
  await waitFor(() => { expect(container.textContent).toBe('') })
})

const spring: DeliverableSuggestion = {
  id: 's1', title: 'Grow the spring label', start: null, due: calendarDate('2027-04-30'), quote: 'Lets do a spring label.', status: 'pending',
  deliverableId: null,
}
const springTasks: ActionItem[] = [
  { id: 'b1', title: 'Send the label proof', owner: 'us', due: null, quote: null, status: 'pending', deliverableId: null, suggestedDeliverableId: 's1', goalTitle: null },
  { id: 'b2', title: 'Confirm the order size', owner: 'partner', due: calendarDate('2026-12-01'), quote: null, status: 'pending', deliverableId: null, suggestedDeliverableId: 's1', goalTitle: null },
  { id: 'b3', title: 'Book the next call', owner: null, due: null, quote: null, status: 'pending', deliverableId: null, suggestedDeliverableId: null, goalTitle: null },
]

test('Assign tasks starts on the first suggested goal, with its tasks ticked and every other task unticked below', async () => {
  open({ load: async () => JSON.stringify(ready([spring], springTasks)) })
  const form = await openForm()
  expect(within(form).getByLabelText<HTMLSelectElement>('Goal').selectedOptions[0]!.text).toBe('Grow the spring label')
  expect(within(form).getByLabelText<HTMLInputElement>('Goal name').value).toBe('Grow the spring label')
  expect(within(form).getByText('From the call: “Lets do a spring label.”')).toBeTruthy()
  expect(within(form).getByText('3 tasks left to assign')).toBeTruthy()
  const matched = within(form).getByRole('list', { name: en.suggestedForGoal })
  expect(within(matched).getAllByRole('listitem')).toHaveLength(2)
  const others = within(form).getByRole('list', { name: en.otherTasks })
  expect(within(others).getByDisplayValue('Book the next call')).toBeTruthy()
  expect(ticked(form)).toEqual(['Include: Send the label proof', 'Include: Confirm the order size'])
  expect(within(form).getByRole('button', { name: 'Add goal and 2 tasks' })).toBeTruthy()
  expect(within(rowOf('Book the next call')).getByText(en.ownerNotStated)).toBeTruthy()
  expect(within(rowOf('Send the label proof')).getByText(`Due with the goal: ${fullDate(calendarDate('2027-04-30'))}`)).toBeTruthy()
  expect(within(rowOf('Confirm the order size')).queryByText(/Due with the goal/)).toBeNull()
})

test('adding a goal sends its edited fields and the ticked tasks, and a ticked task with no date takes the goal date', async () => {
  let state = ready([spring], springTasks)
  const assign = vi.fn(async () => { state = ready([], [springTasks[2]!]); return true })
  const onChanged = vi.fn()
  open({ load: async () => JSON.stringify(state), handlers: handlers({ assign }), onChanged })
  const form = await openForm()
  fireEvent.click(within(form).getByRole('checkbox', { name: 'Include: Confirm the order size' }))
  fireEvent.click(within(form).getByRole('checkbox', { name: 'Include: Book the next call' }))
  fireEvent.change(within(rowOf('Book the next call')).getByLabelText('Owner'), { target: { value: 'partner' } })
  fireEvent.change(within(rowOf('Send the label proof')).getByLabelText('Task'), { target: { value: ' Send the final label proof ' } })
  fireEvent.change(within(form).getByLabelText('Goal name'), { target: { value: '  Spring campaign  ' } })
  fireEvent.click(within(form).getByRole('button', { name: 'Add goal and 2 tasks' }))
  await waitFor(() => { expect(assign).toHaveBeenCalledTimes(1) })
  expect(assign).toHaveBeenCalledWith('m-pal', { title: 'Spring campaign', start: null, due: '2027-04-30' }, spring, [
    { item: springTasks[0], title: 'Send the final label proof', owner: 'us', due: '2027-04-30' },
    { item: springTasks[2], title: 'Book the next call', owner: 'partner', due: '2027-04-30' },
  ])
  await waitFor(() => { expect(screen.queryByDisplayValue('Send the final label proof')).toBeNull() })
  expect(onChanged).toHaveBeenCalledTimes(1)
})

test('a new goal needs a name and a due date on or after its start, and a ticked task needs a name', async () => {
  const assign = vi.fn(async () => true)
  open({ load: async () => JSON.stringify(ready([spring], springTasks)), handlers: handlers({ assign }) })
  const form = await openForm()
  const add = () => { fireEvent.click(within(form).getByRole('button', { name: /^Add goal/ })) }
  fireEvent.change(within(form).getByLabelText('Goal name'), { target: { value: ' ' } })
  add()
  expect(within(form).getByRole('alert').textContent).toBe(en.newGoalNameRequired)
  fireEvent.change(within(form).getByLabelText('Goal name'), { target: { value: 'Spring' } })
  fireEvent.change(within(form).getByLabelText('Start date'), { target: { value: '2027-05-01' } })
  add()
  expect(within(form).getByRole('alert').textContent).toBe(en.dueBeforeStart)
  fireEvent.change(within(form).getByLabelText('Start date'), { target: { value: '' } })
  fireEvent.change(within(rowOf('Send the label proof')).getByLabelText('Task'), { target: { value: ' ' } })
  add()
  expect(within(form).getByRole('alert').textContent).toBe(en.titleRequired)
  fireEvent.click(within(form).getByRole('button', { name: en.untickAll }))
  expect(within(form).getByRole('button', { name: en.addDeliverableOnly })).toBeTruthy()
  expect(assign).not.toHaveBeenCalled()
})

test('a goal already on the record that the call matched is offered, and its tasks are added under it', async () => {
  const assign = vi.fn(async () => true)
  open({ load: async () => JSON.stringify(ready()), handlers: handlers({ assign }) })
  const form = await openForm()
  expect(within(form).getByLabelText<HTMLSelectElement>('Goal').value).toBe(`e:${firstGoal().id}`)
  expect(within(form).queryByLabelText('Goal name')).toBeNull()
  expect(ticked(form)).toEqual(['Include: Send the spring label proof'])
  fireEvent.click(within(form).getByRole('button', { name: en.untickAll }))
  expect(within(form).getByRole<HTMLButtonElement>('button', { name: `Add 0 tasks to ${firstGoal().title}` }).disabled).toBe(true)
  fireEvent.click(within(form).getByRole('button', { name: en.tickAll }))
  fireEvent.click(within(form).getByRole('button', { name: `Add 2 tasks to ${firstGoal().title}` }))
  await waitFor(() => { expect(assign).toHaveBeenCalledTimes(1) })
  expect(assign).toHaveBeenCalledWith('m-pal', { deliverableId: firstGoal().id }, null, [
    { item: tasks[0], title: 'Send the spring label proof', owner: 'us', due: '2026-11-20' },
    { item: tasks[1], title: 'Confirm the order size', owner: 'us', due: firstGoal().due },
  ])
})

test('tasks that share a goal name the call gave are grouped under it as a new goal, and Skip this goal ungroups them', async () => {
  const named: ActionItem[] = [
    { ...tasks[1]!, deliverableId: null, goalTitle: 'Grow wholesale reach' },
    { ...tasks[1]!, id: 'a3', title: 'Book the next call', deliverableId: null, goalTitle: ' grow wholesale reach' },
  ]
  const dismissDeliverable = vi.fn(async () => undefined)
  open({ load: async () => JSON.stringify(ready([], named)), handlers: handlers({ dismissDeliverable }) })
  const form = await openForm()
  expect(within(form).getByLabelText<HTMLSelectElement>('Goal').selectedOptions[0]!.text).toBe('Grow wholesale reach')
  expect(ticked(form)).toHaveLength(2)
  fireEvent.click(within(form).getByRole('button', { name: en.skipGoal }))
  await waitFor(() => { expect(within(form).getByLabelText<HTMLSelectElement>('Goal').value).toBe('new') })
  expect(ticked(form)).toEqual([])
  expect(dismissDeliverable).not.toHaveBeenCalled()
})

test('Skip this goal on a suggested goal records the dismissal', async () => {
  let state = ready([spring], springTasks)
  const dismissDeliverable = vi.fn(async () => { state = ready([], springTasks.map(item => ({ ...item, suggestedDeliverableId: null }))) })
  open({ load: async () => JSON.stringify(state), handlers: handlers({ dismissDeliverable }) })
  const form = await openForm()
  fireEvent.click(within(form).getByRole('button', { name: en.skipGoal }))
  await waitFor(() => { expect(dismissDeliverable).toHaveBeenCalledWith('m-pal', 's1') })
  await waitFor(() => { expect(screen.getByText('Suggested: 0 goals · 3 tasks')).toBeTruthy() })
})

test('the rest can be added without a goal or dismissed in one step, and a failed save shows its error', async () => {
  let state = ready([spring], springTasks)
  const assign = vi.fn(async () => { throw new Error('Portfolio changed.') })
  const dismiss = vi.fn(async () => { state = ready([], []) })
  const dismissDeliverable = vi.fn(async () => undefined)
  open({ load: async () => JSON.stringify(state), handlers: handlers({ assign, dismiss, dismissDeliverable }) })
  let form = await openForm()
  fireEvent.click(within(form).getByRole('button', { name: 'Add the 3 left without a goal' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Portfolio changed.')
  expect(assign).toHaveBeenCalledWith('m-pal', { deliverableId: null }, null, [
    { item: springTasks[0], title: 'Send the label proof', owner: 'us', due: null },
    { item: springTasks[1], title: 'Confirm the order size', owner: 'partner', due: '2026-12-01' },
    { item: springTasks[2], title: 'Book the next call', owner: 'us', due: null },
  ])
  form = screen.getByRole('region', { name: en.assignTasks })
  fireEvent.click(within(form).getByRole('button', { name: en.dismissRest }))
  expect(await screen.findByText(en.noSuggestions)).toBeTruthy()
  expect(dismissDeliverable).toHaveBeenCalledWith('m-pal', 's1')
  expect(dismiss).toHaveBeenCalledWith('m-pal', ['b1', 'b2', 'b3'])
})

test('Show in transcript loads the lines around the quote once, marks the quoted line, and opens the full transcript', async () => {
  const lines = [{ text: '[00:01] You: Thanks for joining.', match: false }, { text: '[00:05] Them: We want to renew.', match: true }]
  const context = vi.fn(async () => JSON.stringify({ transcript: 'call transcript.txt', lines }))
  const openTranscript = vi.fn(async () => undefined)
  open({ load: async () => JSON.stringify(ready()), handlers: handlers({ context, openTranscript }) })
  await openForm()
  const row = rowOf('Send the spring label proof')
  fireEvent.click(within(row).getByRole('button', { name: en.showInTranscript }))
  const excerpt = await within(row).findByRole('list', { name: en.transcriptExcerpt })
  expect(within(excerpt).getAllByRole('listitem').map(item => item.textContent)).toEqual(lines.map(line => line.text))
  expect(excerpt.querySelector('mark')?.textContent).toBe('[00:05] Them: We want to renew.')
  expect(context).toHaveBeenCalledWith('m-pal', 'a1')
  fireEvent.click(within(row).getByRole('button', { name: en.openTranscript }))
  await waitFor(() => { expect(openTranscript).toHaveBeenCalledWith('m-pal') })
  fireEvent.click(within(row).getByRole('button', { name: en.hideTranscript }))
  fireEvent.click(within(row).getByRole('button', { name: en.showInTranscript }))
  expect(await within(row).findByRole('list', { name: en.transcriptExcerpt })).toBeTruthy()
  expect(context).toHaveBeenCalledTimes(1)
})

test('a quote missing from the transcript shows the quote itself, and a failed opener shows its error', async () => {
  open({ load: async () => JSON.stringify(ready()), handlers: handlers({ openTranscript: vi.fn(async () => { throw new Error('No opener.') }) }) })
  await openForm()
  const row = rowOf('Send the spring label proof')
  fireEvent.click(within(row).getByRole('button', { name: en.showInTranscript }))
  expect(await within(row).findByText(en.transcriptNoMatch)).toBeTruthy()
  expect(within(row).getByText('We want to renew.')).toBeTruthy()
  fireEvent.click(within(row).getByRole('button', { name: en.openTranscript }))
  await waitFor(() => { expect(within(row).getByRole('alert').textContent).toBe('No opener.') })
})

test('Recent meetings shows suggestion counts and renders a Pal meeting summary only while it is open, in place of its notes', () => {
  const renderInsights = vi.fn((item: Meeting) => <p>Insights for {item.id}</p>)
  const manual: Meeting = { ...meeting, id: 'm-manual', title: 'Hand-written call', source: 'manual', notes: 'Typed notes.' }
  const record = { ...partner(), meetings: [meeting, manual] }
  render(<RecentMeetings layout={defaultDashboard()} partner={record} today={today} busy={false} t={translate} onEdit={vi.fn()}
    suggestionCounts={{ 'm-pal': 3, 'm-manual': 1 }} renderInsights={renderInsights} />)
  expect(screen.getByText('3 suggestions')).toBeTruthy()
  expect(screen.getByText('1 suggestion')).toBeTruthy()
  expect(screen.queryByText('Insights for m-pal')).toBeNull()
  const palDetails = screen.getByText('Call with Cedar · 10:00').closest('details') as HTMLDetailsElement
  palDetails.open = true
  fireEvent(palDetails, new Event('toggle'))
  expect(screen.getByText('Insights for m-pal')).toBeTruthy()
  expect(screen.queryByText(/Recorded with Partnerds Pal/)).toBeNull()
  expect(screen.getByText('Typed notes.')).toBeTruthy()
  expect(renderInsights).not.toHaveBeenCalledWith(manual)
})

test('a goal and its tasks are added in one record, with a new goal created first and every task linked to the meeting', () => {
  const tasksIn = [{ title: 'Send proof', owner: 'partner' as const, due: null }, { title: 'Book call', owner: 'us' as const, due: calendarDate('2026-12-01') }]
  const added = addMeetingGoalWithTasks(partner(), 'm-pal', { title: '  Wholesale growth ', start: null, due: calendarDate('2027-01-31') },
    tasksIn, { goal: 'g-new', tasks: ['t-1', 't-2'] })
  expect(added.deliverableId).toBe('g-new')
  expect(added.partner.deliverables.at(-1)).toMatchObject({ id: 'g-new', title: 'Wholesale growth', start: null, due: '2027-01-31', source: 'manual' })
  expect(added.partner.deliverables.at(-1)!.color).not.toBe(partner().deliverables[0]!.color)
  expect(added.partner.commitments.slice(-2)).toMatchObject([
    { id: 't-1', deliverableId: 'g-new', meetingId: 'm-pal', owner: 'partner' }, { id: 't-2', deliverableId: 'g-new', due: '2026-12-01' },
  ])
  expect(added.partner.meetings[0]!.deliverableIds).toEqual(['g-new'])
  const loose = addMeetingGoalWithTasks(partner(), 'm-pal', { deliverableId: null }, tasksIn, { goal: 'g-2', tasks: ['t-3', 't-4'] })
  expect(loose.deliverableId).toBeNull()
  expect(loose.partner.deliverables).toHaveLength(partner().deliverables.length)
  expect(() => addMeetingGoalWithTasks(partner(), 'm-pal', { title: ' ', start: null, due: null }, [], { goal: 'g-3', tasks: [] }))
    .toThrow('Name the new goal')
  expect(() => addMeetingGoalWithTasks(partner(), 'm-pal', { deliverableId: null }, tasksIn, { goal: 'g-4', tasks: ['t-5'] }))
    .toThrow('Each task needs an id')
})

test('an added suggestion becomes an open task linked to its meeting, and its goal counts as discussed there', () => {
  const record = addMeetingTask(partner(), 'm-pal', { title: '  Send proof  ', owner: 'us', due: null, deliverableId: null }, 't-new')
  expect(record.commitments.at(-1)).toEqual({
    id: 't-new', title: 'Send proof', owner: 'us', due: null, completed: false, evidence: null, deliverableId: null, meetingId: 'm-pal',
  })
  expect(record.meetings[0]!.deliverableIds).toEqual([])
  const goal = firstGoal().id
  const linked = addMeetingTask(record, 'm-pal', { title: 'Approve', owner: 'partner', due: null, deliverableId: goal }, 't-two')
  expect(linked.commitments.at(-1)?.deliverableId).toBe(goal)
  expect(linked.meetings[0]!.deliverableIds).toEqual([goal])
  expect(addMeetingTask(linked, 'm-pal', { title: 'Again', owner: 'us', due: null, deliverableId: goal }, 't-3').meetings[0]!.deliverableIds)
    .toEqual([goal])
  expect(() => addMeetingTask(partner(), 'm-pal', { title: 'x', owner: 'us', due: null, deliverableId: 'missing' }, 't-4')).toThrow()
  expect(() => addMeetingTask(partner(), 'm-missing', { title: 'x', owner: 'us', due: null, deliverableId: null }, 't-5')).toThrow()
})

test('an empty date field is marked empty with no Clear button, and Clear date empties a set date', () => {
  const onChange = vi.fn()
  const { rerender } = render(<DateField label="Due date" value="" onChange={onChange} t={translate} />)
  const input = screen.getByLabelText<HTMLInputElement>('Due date')
  expect(input.closest('[data-empty]')?.getAttribute('data-placeholder')).toBe(en.noDate)
  expect(screen.queryByRole('button', { name: 'Clear Due date' })).toBeNull()
  rerender(<DateField label="Due date" value="2026-11-20" onChange={onChange} t={translate} />)
  expect(screen.getByLabelText('Due date').closest('[data-empty]')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Clear Due date' }))
  expect(onChange).toHaveBeenCalledWith('')
})
