// @vitest-environment jsdom
/** The agreement review adds the ticked term and summary and the goals and tasks assigned with Assign tasks, and leaves out what is
 * already on the dashboard. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { AgreementReview } from '../src/client/AgreementReview.tsx'
import { fullDate } from '../src/client/format.ts'
import { en } from '../src/client/locales.ts'
import { acceptAgreement, calendarDate, createPartnership, emptyTerm } from '../src/domain.ts'
import type { AgreementProposal, Partnership, PartnershipId } from '../src/domain.ts'

afterEach(cleanup)
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}
const cite = (page: number, quote: string) => ({ documentId: 'doc-1', version: 1, page, quote })
const partner = (): Partnership => createPartnership('real:tidewater' as PartnershipId, 'Tidewater Outfitters', calendarDate('2026-10-08'))
const proposal = (record: Partnership): AgreementProposal => ({
  id: 'doc-1:proposal', partnershipId: record.id,
  summary: { value: 'A one-year sponsorship.', evidence: null },
  term: {
    start: calendarDate('2026-11-01'), startEvidence: cite(1, 'The term begins November 1, 2026.'),
    end: calendarDate('2027-10-31'), endEvidence: cite(1, 'The term ends October 31, 2027.'),
    value: '$18,000 CAD', valueEvidence: cite(1, 'The total value is $18,000 CAD.'),
  },
  deliverables: [{ id: 'doc-1:deliverable:1', title: 'Spring cleanup event', start: null, due: calendarDate('2027-04-15'), color: 'lime', source: 'agreement', evidence: cite(2, 'Host a spring cleanup event by April 15, 2027.') }],
  commitments: [
    { id: 'doc-1:task:1', title: 'Co-host the spring cleanup event', owner: 'partner', due: calendarDate('2027-04-15'), completed: false, evidence: cite(2, 'Host a spring cleanup event by April 15, 2027.'), deliverableId: 'doc-1:deliverable:1', meetingId: null },
    { id: 'doc-1:task:2', title: 'Send the quarterly impact report', owner: 'us', due: null, completed: false, evidence: cite(2, 'Send a quarterly impact report.'), deliverableId: null, meetingId: null },
  ],
})
const all = (_record: Partnership) => ({ summary: true, term: true, deliverableIds: ['doc-1:deliverable:1'], commitmentIds: ['doc-1:task:1', 'doc-1:task:2'] })

/** Opens Assign tasks inside the review. */
function openForm(): HTMLElement {
  fireEvent.click(screen.getByRole('button', { name: en.assignTasks }))
  return screen.getByRole('region', { name: en.assignTasks })
}

function renderReview(record = partner(), shown = proposal(record), save = vi.fn(async (_record: Partnership) => true)) {
  const onSaved = vi.fn()
  render(<AgreementReview partner={record} proposal={shown} busy={false} save={save} onSaved={onSaved} t={t as never} />)
  return { save, onSaved }
}

test('the term and summary start ticked, and only goals and tasks assigned under Ready to add are saved', async () => {
  const { save, onSaved } = renderReview()
  const review = screen.getByRole('region', { name: en.reviewTitle })
  for (const box of within(review).getAllByRole('checkbox')) expect((box as HTMLInputElement).checked).toBe(true)
  expect(within(review).getByText('Suggested: 1 goals · 2 tasks')).toBeTruthy()
  const form = openForm()
  expect(within(form).getByLabelText<HTMLSelectElement>('Goal').selectedOptions[0]!.text).toBe('Spring cleanup event')
  expect(within(form).getByText('From the agreement: “Host a spring cleanup event by April 15, 2027.”')).toBeTruthy()
  expect(within(form).getByRole<HTMLInputElement>('checkbox', { name: 'Include: Co-host the spring cleanup event' }).checked).toBe(true)
  expect(within(form).getByRole<HTMLInputElement>('checkbox', { name: 'Include: Send the quarterly impact report' }).checked).toBe(false)
  fireEvent.click(within(form).getByRole('button', { name: 'Add goal and 1 task' }))
  const ready = within(review).getByRole('list', { name: en.readyToAdd })
  expect(within(ready).getByText('Spring cleanup event · 1 tasks').getAttribute('data-color')).toBe('lime')
  expect(within(review).getByText('1 tasks are not assigned yet. Only the goals and tasks under Ready to add are saved.')).toBeTruthy()
  fireEvent.click(within(review).getByRole('button', { name: en.addToDashboard }))
  await waitFor(() => { expect(onSaved).toHaveBeenCalledTimes(1) })
  const saved = save.mock.calls[0]![0]
  expect(saved.term).toMatchObject({ start: '2026-11-01', end: '2027-10-31', value: '$18,000 CAD' })
  expect(saved.deliverables).toMatchObject([{ id: 'doc-1:deliverable:1', title: 'Spring cleanup event', color: 'lime', evidence: { page: 2 } }])
  expect(saved.commitments.map(item => [item.id, item.deliverableId])).toEqual([['doc-1:task:1', 'doc-1:deliverable:1']])
  expect(saved.summary).toBe('A one-year sponsorship.')
  expect(within(review).getByRole('status').textContent).toBe(en.addedToDashboard)
})

test('edits to a goal and its tasks are saved, and a task with no date takes the goal date', async () => {
  const { save } = renderReview()
  const form = openForm()
  fireEvent.change(within(form).getByLabelText('Goal name'), { target: { value: ' Spring cleanup ' } })
  fireEvent.change(within(form).getAllByLabelText('Due date')[0]!, { target: { value: '2027-05-01' } })
  fireEvent.click(within(form).getByRole('checkbox', { name: 'Include: Send the quarterly impact report' }))
  fireEvent.change(screen.getByDisplayValue('Send the quarterly impact report'), { target: { value: 'Send the impact report' } })
  fireEvent.change(within(screen.getByDisplayValue('Send the impact report').closest('li')!).getByLabelText('Owner'), { target: { value: 'partner' } })
  fireEvent.click(within(form).getByRole('button', { name: 'Add goal and 2 tasks' }))
  fireEvent.click(screen.getByRole('button', { name: en.addToDashboard }))
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  const saved = save.mock.calls[0]![0]
  expect(saved.deliverables).toMatchObject([{ id: 'doc-1:deliverable:1', title: 'Spring cleanup', due: '2027-05-01' }])
  expect(saved.commitments).toMatchObject([
    { id: 'doc-1:task:1', due: '2027-04-15', deliverableId: 'doc-1:deliverable:1' },
    { id: 'doc-1:task:2', title: 'Send the impact report', owner: 'partner', due: '2027-05-01', deliverableId: 'doc-1:deliverable:1' },
  ])
})

test('a goal the agreement did not propose can be named, tasks can join it later, and Undo returns a group to the form', async () => {
  const { save } = renderReview()
  const form = openForm()
  const idle = () => waitFor(() => { expect(within(form).getByLabelText<HTMLSelectElement>('Goal').disabled).toBe(false) })
  fireEvent.click(within(form).getByRole('button', { name: en.skipGoal }))
  await idle()
  fireEvent.change(within(form).getByLabelText('Goal'), { target: { value: 'new' } })
  fireEvent.change(within(form).getByLabelText('Goal name'), { target: { value: 'Reporting' } })
  fireEvent.click(within(form).getByRole('checkbox', { name: 'Include: Send the quarterly impact report' }))
  fireEvent.click(within(form).getByRole('button', { name: 'Add goal and 1 task' }))
  await idle()
  const reporting = [...within(form).getByLabelText<HTMLSelectElement>('Goal').options].find(option => option.text === 'Reporting')!
  fireEvent.change(within(form).getByLabelText('Goal'), { target: { value: reporting.value } })
  fireEvent.click(within(form).getByRole('checkbox', { name: 'Include: Co-host the spring cleanup event' }))
  fireEvent.click(within(form).getByRole('button', { name: 'Add 1 task to Reporting' }))
  expect(await screen.findByText(en.allAssigned)).toBeTruthy()
  expect(screen.getByText('Reporting · 2 tasks')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.addToDashboard }))
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  const saved = save.mock.calls[0]![0]
  expect(saved.deliverables).toMatchObject([{ title: 'Reporting', evidence: null, source: 'agreement' }])
  const goalId = saved.deliverables[0]!.id
  expect(saved.commitments.map(item => [item.id, item.deliverableId])).toEqual([['doc-1:task:1', goalId], ['doc-1:task:2', goalId]])
  cleanup()
  renderReview()
  const again = openForm()
  fireEvent.click(within(again).getByRole('button', { name: 'Add goal and 1 task' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Undo: Spring cleanup event · 1 tasks' }))
  expect(screen.queryByRole('list', { name: en.readyToAdd })).toBeNull()
  expect(screen.getByText('2 tasks left to assign')).toBeTruthy()
})

test('the rest can wait without a goal or be skipped', async () => {
  const { save } = renderReview()
  let form = openForm()
  fireEvent.click(within(form).getByRole('button', { name: 'Add the 2 left without a goal' }))
  expect(screen.getByText('No goal · 2 tasks')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.addToDashboard }))
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  expect(save.mock.calls[0]![0].commitments.map(item => [item.id, item.deliverableId])).toEqual([['doc-1:task:1', null], ['doc-1:task:2', null]])
  expect(save.mock.calls[0]![0].deliverables).toEqual([])
  cleanup()
  renderReview()
  form = openForm()
  fireEvent.click(within(form).getByRole('button', { name: en.dismissRest }))
  expect(screen.getByText(en.allAssigned)).toBeTruthy()
})

test('items already on the dashboard are counted, left out of the form, and cannot be added twice', () => {
  const base = partner()
  const record = acceptAgreement(base, proposal(base), all(base)).partner
  renderReview(record)
  expect(screen.getAllByText(en.alreadyAdded)).toHaveLength(2)
  expect(screen.getByText('3 already on your dashboard')).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.assignTasks })).toBeNull()
  for (const box of screen.getAllByRole('checkbox')) expect((box as HTMLInputElement).disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.addToDashboard }).disabled).toBe(true)
})

test('a task whose proposed goal is already on the dashboard is offered under that goal', () => {
  const base = partner()
  const shown = proposal(base)
  renderReview({ ...base, deliverables: [{ ...shown.deliverables[0]!, color: 'blue' }] }, shown)
  const form = openForm()
  expect(within(form).getByLabelText<HTMLSelectElement>('Goal').value).toBe('e:doc-1:deliverable:1')
  expect(within(form).getByRole('button', { name: 'Add 1 task to Spring cleanup event' })).toBeTruthy()
})

test('a summary is not ticked when the partnership already has one', () => {
  renderReview({ ...partner(), summary: 'Our own words.' })
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: /A one-year sponsorship/ }).checked).toBe(false)
})

test('a term that would end before the current start is refused with a message, and nothing is saved', async () => {
  const record = { ...partner(), term: { ...emptyTerm(), start: calendarDate('2028-01-01') } }
  const shown = proposal(record)
  const { save, onSaved } = renderReview(record, { ...shown, term: { ...shown.term!, start: null, startEvidence: null } })
  fireEvent.click(screen.getByRole('button', { name: en.addToDashboard }))
  expect((await screen.findByRole('alert')).textContent).toContain('end before it starts')
  expect(save).not.toHaveBeenCalled()
  expect(onSaved).not.toHaveBeenCalled()
})

test('a save that does not happen reports nothing as added', async () => {
  const save = vi.fn(async (_record: Partnership) => false)
  const { onSaved } = renderReview(partner(), undefined, save)
  fireEvent.click(screen.getByRole('button', { name: en.addToDashboard }))
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  expect(screen.queryByRole('status')).toBeNull()
  expect(onSaved).not.toHaveBeenCalled()
})

test('an agreement with nothing to add says so and offers no button', () => {
  const record = partner()
  renderReview(record, { ...proposal(record), summary: null, term: null, deliverables: [], commitments: [] })
  expect(screen.getByText(en.noExtractedItems)).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.addToDashboard })).toBeNull()
  expect(screen.queryByRole('button', { name: en.markReviewed })).toBeNull()
})

test('an empty proposal offers to mark the agreement reviewed when a dismiss action is given', () => {
  const record = partner()
  const onDismiss = vi.fn()
  render(<AgreementReview partner={record} proposal={{ ...proposal(record), summary: null, term: null, deliverables: [], commitments: [] }}
    busy={false} save={vi.fn()} onDismiss={onDismiss} t={t as never} />)
  fireEvent.click(screen.getByRole('button', { name: en.markReviewed }))
  expect(onDismiss).toHaveBeenCalledTimes(1)
})

test('unticking the term and summary offers to mark the agreement reviewed', () => {
  const onDismiss = vi.fn()
  const record = partner()
  render(<AgreementReview partner={record} proposal={proposal(record)} busy={false} save={vi.fn()} onDismiss={onDismiss} t={t as never} />)
  expect(screen.queryByRole('button', { name: en.markReviewed })).toBeNull()
  for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box)
  fireEvent.click(screen.getByRole('button', { name: en.markReviewed }))
  expect(onDismiss).toHaveBeenCalledTimes(1)
})

test('the proposed badge disappears once the items are saved', async () => {
  renderReview()
  expect(screen.getByText(en.proposed)).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: en.addToDashboard }))
  await waitFor(() => { expect(screen.getByRole('status').textContent).toBe(en.addedToDashboard) })
  expect(screen.queryByText(en.proposed)).toBeNull()
})

test('an unticked term and summary are left out', async () => {
  const { save } = renderReview()
  fireEvent.click(screen.getByRole('checkbox', { name: /\$18,000 CAD/ }))
  fireEvent.click(screen.getByRole('checkbox', { name: /A one-year sponsorship/ }))
  fireEvent.click(within(openForm()).getByRole('button', { name: 'Add goal and 1 task' }))
  fireEvent.click(screen.getByRole('button', { name: en.addToDashboard }))
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  const saved = save.mock.calls[0]![0]
  expect(saved.term).toEqual(partner().term)
  expect(saved.summary).toBe('')
  expect(saved.deliverables.map(item => item.id)).toEqual(['doc-1:deliverable:1'])
})

test('nothing can be ticked or added while another save is in progress', () => {
  const record = partner()
  render(<AgreementReview partner={record} proposal={proposal(record)} busy save={vi.fn()} t={t as never} />)
  for (const box of screen.getAllByRole('checkbox')) expect((box as HTMLInputElement).disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.addToDashboard }).disabled).toBe(true)
  expect(screen.getByRole<HTMLButtonElement>('button', { name: en.assignTasks }).disabled).toBe(true)
})

test('a term without a value reads as its dates alone', () => {
  const record = partner()
  const shown = proposal(record)
  renderReview(record, { ...shown, term: { ...shown.term!, value: null, valueEvidence: null } })
  expect(screen.getByText(`${fullDate(calendarDate('2026-11-01'))} – ${fullDate(calendarDate('2027-10-31'))}`)).toBeTruthy()
})

test('a quote that supports several parts of the term is listed once', () => {
  const record = partner()
  const shown = proposal(record)
  const both = cite(1, 'The term runs from November 1, 2026 to October 31, 2027.')
  renderReview(record, { ...shown, term: { ...shown.term!, startEvidence: both, endEvidence: both, value: null, valueEvidence: null } })
  const term = screen.getByRole('group', { name: en.agreementTerm })
  expect(within(term).getAllByText(both.quote)).toHaveLength(1)
})

test('a save that throws something other than an error reports its text', async () => {
  const save = vi.fn(async (_record: Partnership): Promise<boolean> => { throw 'Disk full' })
  renderReview(partner(), undefined, save)
  fireEvent.click(screen.getByRole('button', { name: en.addToDashboard }))
  expect((await screen.findByRole('alert')).textContent).toBe('Disk full')
})

test('the primary button can carry another label', () => {
  const record = partner()
  render(<AgreementReview partner={record} proposal={proposal(record)} busy={false} save={vi.fn()} submitKey="createDashboard" t={t as never} />)
  expect(screen.getByRole('button', { name: 'Create dashboard' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.addToDashboard })).toBeNull()
})
