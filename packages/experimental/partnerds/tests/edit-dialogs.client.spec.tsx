// @vitest-environment jsdom
/** The deliverable, task, and contact dialogs save whole records, validate, confirm deletes, and stay open when a save fails. */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { ContactDialog, DeliverableDialog, TaskDialog } from '../src/client/EditDialogs.tsx'
import { en } from '../src/client/locales.ts'
import { calendarDate, TEAMMATES_MAX } from '../src/domain.ts'
import type { Commitment, Deliverable, Partnership, Teammate } from '../src/domain.ts'
import { examplePortfolio } from '../src/examples.ts'

afterEach(cleanup)
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}
const northline = (): Partnership => examplePortfolio().find(item => item.name === 'Northline Outdoors')!
const day = calendarDate

type Save = (record: Partnership) => Promise<boolean>
const okSave = () => vi.fn<Save>(async () => true)
type SaveMock = ReturnType<typeof okSave>
const saved = (save: SaveMock): Partnership => save.mock.calls[0]![0]
const dialog = () => screen.getByRole('dialog')
const field = (name: string) => within(dialog()).getByLabelText<HTMLInputElement>(name)
const press = (name: string) => { fireEvent.click(within(dialog()).getByRole('button', { name })) }

function deliverableDialog(options: { deliverable?: Deliverable | null; save?: SaveMock; busy?: boolean; partner?: Partnership } = {}) {
  const onClose = vi.fn()
  const save = options.save ?? okSave()
  render(<DeliverableDialog partner={options.partner ?? northline()} deliverable={options.deliverable ?? null} busy={options.busy ?? false}
    save={save} onClose={onClose} t={t as never} />)
  return { save, onClose }
}
function taskDialog(
  options: { task?: Commitment | null; save?: SaveMock; busy?: boolean; defaultDeliverableId?: string | null; partner?: Partnership } = {},
) {
  const onClose = vi.fn()
  const save = options.save ?? okSave()
  render(<TaskDialog partner={options.partner ?? northline()} task={options.task ?? null} busy={options.busy ?? false}
    defaultDeliverableId={options.defaultDeliverableId ?? null} save={save} onClose={onClose} t={t as never} />)
  return { save, onClose }
}
function contactDialog(options: { contact?: Teammate | null; save?: SaveMock; busy?: boolean; partner?: Partnership } = {}) {
  const onClose = vi.fn()
  const save = options.save ?? okSave()
  render(<ContactDialog partner={options.partner ?? northline()} contact={options.contact ?? null} busy={options.busy ?? false}
    save={save} onClose={onClose} t={t as never} />)
  return { save, onClose }
}

test('adding a deliverable saves a manual record with the trimmed title, dates, and chosen colour', async () => {
  const { save, onClose } = deliverableDialog()
  expect(document.activeElement).toBe(field('Goal name'))
  fireEvent.change(field('Goal name'), { target: { value: '  Holiday pop-up  ' } })
  fireEvent.change(field('Start date'), { target: { value: '2026-11-01' } })
  fireEvent.change(field('Due date'), { target: { value: '2026-12-15' } })
  fireEvent.click(within(dialog()).getByRole('radio', { name: 'Rose' }))
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  expect(saved(save).deliverables.at(-1)).toEqual({
    id: expect.any(String) as string, title: 'Holiday pop-up', start: day('2026-11-01'), due: day('2026-12-15'), color: 'rose',
    source: 'manual', evidence: null,
  })
  expect(saved(save).deliverables).toHaveLength(northline().deliverables.length + 1)
})

test('a new deliverable preselects the first colour no other deliverable uses and offers every palette colour', () => {
  deliverableDialog({ partner: { ...northline(), deliverables: [] } })
  expect(within(dialog()).getAllByRole('radio').map(radio => radio.getAttribute('aria-label'))).toEqual(['Lime', 'Blue', 'Peach', 'Purple', 'Teal', 'Rose'])
  expect(within(dialog()).getByRole<HTMLInputElement>('radio', { name: 'Lime' }).checked).toBe(true)
})

test('editing a deliverable starts from its values, keeps its source and evidence, and leaves dates optional', async () => {
  const partner = northline()
  const original = partner.deliverables[0]!
  const { save, onClose } = deliverableDialog({ deliverable: original })
  expect(field('Goal name').value).toBe(original.title)
  expect(within(dialog()).getByRole('radio', { checked: true }).getAttribute('aria-label')).toBeTruthy()
  fireEvent.change(field('Goal name'), { target: { value: 'Renamed' } })
  fireEvent.change(field('Start date'), { target: { value: '' } })
  fireEvent.change(field('Due date'), { target: { value: '' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  expect(saved(save).deliverables[0]).toEqual({ ...original, title: 'Renamed', start: null, due: null })
})

test('an empty title and an over-long title show an alert and save nothing', () => {
  const { save } = deliverableDialog()
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Enter a title.')
  fireEvent.change(field('Goal name'), { target: { value: 'x'.repeat(201) } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Use at most 200 characters.')
  expect(save).not.toHaveBeenCalled()
})

test('a due date before the start date is rejected', () => {
  const { save } = deliverableDialog()
  fireEvent.change(field('Goal name'), { target: { value: 'Event' } })
  fireEvent.change(field('Start date'), { target: { value: '2026-12-01' } })
  fireEvent.change(field('Due date'), { target: { value: '2026-11-01' } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('The due date cannot be before the start date.')
  expect(save).not.toHaveBeenCalled()
})

test('deleting a deliverable asks first, then saves a record whose tasks are unassigned', async () => {
  const partner = northline()
  const target = partner.deliverables.find(item => item.title === 'Fall event')!
  const linked = partner.commitments.filter(item => item.deliverableId === target.id)
  expect(linked.length).toBeGreaterThan(0)
  const { save, onClose } = deliverableDialog({ deliverable: target })
  press('Delete goal')
  expect(screen.getByText('Delete Fall event? Its tasks stay and become unassigned.').getAttribute('role')).toBe('alert')
  expect(document.activeElement).toBe(within(dialog()).getByRole('button', { name: 'Delete' }))
  expect(save).not.toHaveBeenCalled()
  press('Keep')
  expect(screen.queryByText(/^Delete Fall event/)).toBeNull()
  expect(document.activeElement).toBe(within(dialog()).getByRole('button', { name: 'Delete goal' }))
  press('Delete goal')
  press('Delete')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  const next = saved(save)
  expect(next.deliverables.some(item => item.id === target.id)).toBe(false)
  expect(next.commitments).toHaveLength(partner.commitments.length)
  for (const task of linked) expect(next.commitments.find(item => item.id === task.id)!.deliverableId).toBeNull()
})

test('a save that resolves false keeps the deliverable dialog open and editable', async () => {
  const save = vi.fn<Save>(async () => false)
  const { onClose } = deliverableDialog({ save })
  fireEvent.change(field('Goal name'), { target: { value: 'Event' } })
  press('Save changes')
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  await waitFor(() => { expect(within(dialog()).getByRole('button', { name: 'Save changes' }).hasAttribute('disabled')).toBe(false) })
  expect(onClose).not.toHaveBeenCalled()
  expect(field('Goal name').value).toBe('Event')
})

test('an unknown deliverable id shows the thrown message as an alert and keeps the dialog open', async () => {
  const stale = { ...northline().deliverables[0]!, id: 'gone' }
  const { save, onClose } = deliverableDialog({ deliverable: stale })
  press('Save changes')
  await waitFor(() => { expect(within(dialog()).getByRole('alert').textContent).toBe('Unknown deliverable: gone') })
  press('Delete goal')
  press('Delete')
  await waitFor(() => { expect(within(dialog()).getAllByRole('alert').map(item => item.textContent)).toContain('Unknown deliverable: gone') })
  expect(save).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

test('a save that rejects with a non-Error value shows its text', async () => {
  // oxlint-disable-next-line typescript/prefer-promise-reject-errors -- a save may reject with a non-Error value
  const save = vi.fn<Save>(() => Promise.reject('disk full'))
  deliverableDialog({ save })
  fireEvent.change(field('Goal name'), { target: { value: 'Event' } })
  press('Save changes')
  await waitFor(() => { expect(within(dialog()).getByRole('alert').textContent).toBe('disk full') })
})

test('Escape and Cancel discard the dialog without saving, and busy disables Save', () => {
  const { save, onClose } = deliverableDialog({ busy: true })
  expect(within(dialog()).getByRole('button', { name: 'Save changes' }).hasAttribute('disabled')).toBe(true)
  fireEvent.keyDown(document, { key: 'Escape' })
  press('Cancel')
  expect(onClose).toHaveBeenCalledTimes(2)
  expect(save).not.toHaveBeenCalled()
})

test('clicking the page mask does not discard a form', () => {
  const { onClose } = taskDialog()
  fireEvent.click(document.querySelector('[aria-hidden=true]')!)
  expect(onClose).not.toHaveBeenCalled()
})

test('closing is ignored while a save is in flight', async () => {
  let finish: (saved: boolean) => void = () => undefined
  const save = vi.fn<Save>(() => new Promise<boolean>((resolve) => { finish = resolve }))
  const { onClose } = taskDialog({ save })
  fireEvent.change(field('Task'), { target: { value: 'Send the recap' } })
  press('Save changes')
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  fireEvent.keyDown(document, { key: 'Escape' })
  expect(onClose).not.toHaveBeenCalled()
  finish(true)
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
})

test('adding a task saves an open manual task with the chosen owner, due date, and deliverable', async () => {
  const partner = northline()
  const target = partner.deliverables[1]!
  const { save, onClose } = taskDialog({ defaultDeliverableId: target.id })
  expect(document.activeElement).toBe(field('Task'))
  expect(field('Goal').value).toBe(target.id)
  fireEvent.change(field('Goal'), { target: { value: partner.deliverables[2]!.id } })
  fireEvent.change(field('Task'), { target: { value: ' Send the recap ' } })
  fireEvent.change(field('Owner'), { target: { value: 'partner' } })
  fireEvent.change(field('Due date'), { target: { value: '2026-10-01' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  expect(saved(save).commitments.at(-1)).toEqual({
    id: expect.any(String) as string, title: 'Send the recap', owner: 'partner', due: day('2026-10-01'), completed: false, evidence: null,
    deliverableId: partner.deliverables[2]!.id, meetingId: null,
  })
})

test('editing a task without a deliverable starts on No deliverable', () => {
  taskDialog({ task: { ...northline().commitments[0]!, deliverableId: null } })
  expect(field('Goal').value).toBe('')
})

test('the deliverable select offers No goal, each deliverable, and New goal…, and a task with none stays unassigned', async () => {
  const partner = northline()
  const { save } = taskDialog()
  const options = Array.from(field('Goal').querySelectorAll('option')).map(option => option.textContent)
  expect(options).toEqual(['No goal', ...partner.deliverables.map(item => item.title), 'New goal…'])
  fireEvent.change(field('Task'), { target: { value: 'Loose end' } })
  press('Save changes')
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  expect(saved(save).commitments.at(-1)!.deliverableId).toBeNull()
})

test('editing a task can create a new goal inline and link the task to it in one save', async () => {
  const partner = northline()
  const target = { ...partner.commitments[0]!, deliverableId: null }
  const record = { ...partner, commitments: partner.commitments.map(item => item.id === target.id ? target : item) }
  const { save, onClose } = taskDialog({ partner: record, task: target })
  expect(within(dialog()).queryByLabelText('Goal name')).toBeNull()
  fireEvent.change(field('Goal'), { target: { value: '__new_goal__' } })
  const goalInput = field('Goal name')
  expect(document.activeElement).toBe(goalInput)
  fireEvent.change(goalInput, { target: { value: '  Membership Drive  ' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  const next = saved(save)
  const created = next.deliverables.at(-1)!
  expect(next.deliverables).toHaveLength(record.deliverables.length + 1)
  expect(created).toEqual({
    id: expect.any(String) as string, title: 'Membership Drive', start: null, due: null, color: 'teal',
    source: 'manual', evidence: null,
  })
  expect(next.commitments.find(item => item.id === target.id)).toEqual({ ...target, deliverableId: created.id })
})

test('adding a task can create a new goal inline and link the new task to it', async () => {
  const partner = northline()
  const { save, onClose } = taskDialog({ partner })
  fireEvent.change(field('Task'), { target: { value: 'Confirm contest rules' } })
  fireEvent.change(field('Goal'), { target: { value: '__new_goal__' } })
  fireEvent.change(field('Goal name'), { target: { value: 'Fall Membership Push' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  const next = saved(save)
  const created = next.deliverables.at(-1)!
  expect(created.title).toBe('Fall Membership Push')
  expect(next.commitments.at(-1)).toEqual({
    id: expect.any(String) as string, title: 'Confirm contest rules', owner: 'us', due: null, completed: false,
    evidence: null, deliverableId: created.id, meetingId: null,
  })
})

test('an empty or over-long inline new goal name shows an alert and saves nothing', () => {
  const { save } = taskDialog({ task: northline().commitments[0]! })
  fireEvent.change(field('Goal'), { target: { value: '__new_goal__' } })
  fireEvent.change(field('Goal name'), { target: { value: '   ' } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Name the new goal, or choose an existing one.')
  fireEvent.change(field('Goal name'), { target: { value: 'x'.repeat(201) } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Use at most 200 characters.')
  expect(save).not.toHaveBeenCalled()
})

test('switching away from New goal… hides and clears the inline input and saves without creating a goal', async () => {
  const partner = northline()
  const target = partner.commitments[0]!
  const { save, onClose } = taskDialog({ partner, task: target })
  fireEvent.change(field('Goal'), { target: { value: '__new_goal__' } })
  fireEvent.change(field('Goal name'), { target: { value: 'Abandoned goal' } })
  fireEvent.change(field('Goal'), { target: { value: '' } })
  expect(within(dialog()).queryByLabelText('Goal name')).toBeNull()
  fireEvent.change(field('Goal'), { target: { value: '__new_goal__' } })
  expect(field('Goal name').value).toBe('')
  fireEvent.change(field('Goal'), { target: { value: '' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  const next = saved(save)
  expect(next.deliverables).toHaveLength(partner.deliverables.length)
  expect(next.commitments.find(item => item.id === target.id)!.deliverableId).toBeNull()
})

test('dialog dropdown styles keep explicit dark-theme foreground colours across hover and focus states', () => {
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/client/workspace.module.css'), 'utf8')
  expect(css).toContain('.addFlow select, .addFlow select::picker(select) { appearance: base-select; color-scheme: dark; }')
  expect(css).toContain('.addFlow option:is(:hover, :focus, :focus-visible, :active) { color: var(--pd-fg); background: var(--pd-raised); outline: none; }')
  expect(css).toContain('.addFlow option:checked, .addFlow option:checked:is(:hover, :focus, :focus-visible, :active) { color: var(--pd-accent); }')
})

test('task selectors constrain owner width and wrap goal names in a scrollable picker', () => {
  taskDialog()
  expect(field('Owner').className).toContain('taskOwner')
  expect(field('Goal').className).toContain('taskGoal')
  const css = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../src/client/workspace.module.css'), 'utf8')
  expect(css).toMatch(/select\.taskOwner \{[^}]*width: max-content;[^}]*max-width: 100%/)
  expect(css).toMatch(/select\.taskGoal::picker\(select\) \{[^}]*max-height:[^}]*overflow-y: auto/)
  expect(css).toMatch(/select\.taskGoal option \{[^}]*overflow-wrap: anywhere/)
})

test('task title errors use the 2000-character limit', () => {
  const { save } = taskDialog()
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Enter a title.')
  fireEvent.change(field('Task'), { target: { value: 'x'.repeat(2000) } })
  fireEvent.change(field('Task'), { target: { value: 'x'.repeat(2001) } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Use at most 2000 characters.')
  expect(save).not.toHaveBeenCalled()
})

test('editing a task keeps its completion, evidence, and meeting; the mark-as-not-done option only exists for completed tasks', async () => {
  const partner = northline()
  const open = partner.commitments.find(item => !item.completed)!
  const { save } = taskDialog({ task: open })
  expect(within(dialog()).queryByLabelText('Mark as not done')).toBeNull()
  expect(field('Task').value).toBe(open.title)
  fireEvent.change(field('Owner'), { target: { value: open.owner === 'us' ? 'partner' : 'us' } })
  press('Save changes')
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  expect(saved(save).commitments.find(item => item.id === open.id)).toEqual({ ...open, owner: open.owner === 'us' ? 'partner' : 'us' })
})

test('a completed task stays done unless Mark as not done is ticked', async () => {
  const done = northline().commitments.find(item => item.completed)!
  const first = taskDialog({ task: done })
  expect(field('Mark as not done').checked).toBe(false)
  press('Save changes')
  await waitFor(() => { expect(first.save).toHaveBeenCalledTimes(1) })
  expect(saved(first.save).commitments.find(item => item.id === done.id)!.completed).toBe(true)
  cleanup()
  const second = taskDialog({ task: done })
  fireEvent.click(field('Mark as not done'))
  press('Save changes')
  await waitFor(() => { expect(second.save).toHaveBeenCalledTimes(1) })
  expect(saved(second.save).commitments.find(item => item.id === done.id)).toEqual({ ...done, completed: false })
})

test('deleting a task asks first and then saves the record without it', async () => {
  const partner = northline()
  const target = partner.commitments[0]!
  const { save, onClose } = taskDialog({ task: target })
  press('Delete task')
  expect(screen.getByText(`Delete ${target.title}?`)).toBeTruthy()
  expect(save).not.toHaveBeenCalled()
  press('Delete')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  const remaining = partner.commitments.filter(item => item.id !== target.id)
  expect(saved(save).commitments.map(item => item.id)).toEqual(remaining.map(item => item.id))
})

test('a failed task save, and an unknown task id, keep the dialog open with an alert', async () => {
  const save = vi.fn<Save>(async () => false)
  const { onClose } = taskDialog({ save, task: { ...northline().commitments[0]!, id: 'gone' } })
  press('Save changes')
  await waitFor(() => { expect(within(dialog()).getByRole('alert').textContent).toBe('Unknown task: gone') })
  expect(onClose).not.toHaveBeenCalled()
  cleanup()
  const failing = taskDialog({ save })
  fireEvent.change(field('Task'), { target: { value: 'Send the recap' } })
  press('Save changes')
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  await waitFor(() => { expect(within(dialog()).getByRole('button', { name: 'Save changes' }).hasAttribute('disabled')).toBe(false) })
  expect(failing.onClose).not.toHaveBeenCalled()
})

test('Save reads Saving… and stays disabled while a save runs, then returns when it fails', async () => {
  let finish: (saved: boolean) => void = () => undefined
  const save = vi.fn<Save>(() => new Promise<boolean>((resolve) => { finish = resolve }))
  deliverableDialog({ save })
  fireEvent.change(field('Goal name'), { target: { value: 'Event' } })
  press('Save changes')
  const saving = await within(dialog()).findByRole('button', { name: 'Saving…' })
  expect(saving.hasAttribute('disabled')).toBe(true)
  finish(false)
  await waitFor(() => { expect(within(dialog()).getByRole('button', { name: 'Save changes' }).hasAttribute('disabled')).toBe(false) })
})

test('adding a contact saves trimmed name, role, and email, and leaves optional fields null when blank', async () => {
  const { save, onClose } = contactDialog()
  expect(document.activeElement).toBe(field('Contact name'))
  expect(within(dialog()).queryByRole('button', { name: 'Delete contact' })).toBeNull()
  fireEvent.change(field('Contact name'), { target: { value: '  Jordan Ellis  ' } })
  fireEvent.change(field('Role'), { target: { value: '  Brand Director  ' } })
  fireEvent.change(field('Email'), { target: { value: '  jordan@fieldwork.example  ' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  expect(saved(save).contacts.at(-1)).toEqual({
    id: expect.any(String) as string, name: 'Jordan Ellis', role: 'Brand Director', email: 'jordan@fieldwork.example',
  })
  cleanup()
  const minimal = contactDialog()
  fireEvent.change(field('Contact name'), { target: { value: 'Jordan' } })
  press('Save changes')
  await waitFor(() => { expect(minimal.onClose).toHaveBeenCalledTimes(1) })
  expect(saved(minimal.save).contacts.at(-1)).toEqual({
    id: expect.any(String) as string, name: 'Jordan', role: null, email: null,
  })
})

test('editing a contact starts from its values and saves updated or cleared optional fields', async () => {
  const original: Teammate = { id: 'c1', name: 'Sarah Kim', role: 'Brand manager', email: 'sarah@example.org' }
  const partner: Partnership = { ...northline(), contacts: [original] }
  const { save, onClose } = contactDialog({ partner, contact: original })
  expect(field('Contact name').value).toBe('Sarah Kim')
  expect(field('Role').value).toBe('Brand manager')
  expect(field('Email').value).toBe('sarah@example.org')
  fireEvent.change(field('Contact name'), { target: { value: 'Sarah K.' } })
  fireEvent.change(field('Role'), { target: { value: '' } })
  fireEvent.change(field('Email'), { target: { value: '   ' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  expect(saved(save).contacts).toEqual([{ id: 'c1', name: 'Sarah K.', role: null, email: null }])
})

test('contact validation rejects blank names, over-long fields, invalid emails, and a full contact list', () => {
  const { save } = contactDialog()
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Enter a contact name.')
  fireEvent.change(field('Contact name'), { target: { value: 'x'.repeat(201) } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Use at most 200 characters.')
  fireEvent.change(field('Contact name'), { target: { value: 'Jordan' } })
  fireEvent.change(field('Role'), { target: { value: 'y'.repeat(201) } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Use at most 200 characters.')
  fireEvent.change(field('Role'), { target: { value: 'Lead' } })
  fireEvent.change(field('Email'), { target: { value: 'z'.repeat(201) } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Use at most 200 characters.')
  fireEvent.change(field('Email'), { target: { value: 'not-an-email' } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Check the email address for Jordan.')
  expect(save).not.toHaveBeenCalled()
  cleanup()

  const full: Partnership = {
    ...northline(),
    contacts: Array.from({ length: TEAMMATES_MAX }, (_, i) => ({ id: `c-${i}`, name: `Contact ${i}`, role: null, email: null })),
  }
  const overLimit = contactDialog({ partner: full })
  fireEvent.change(field('Contact name'), { target: { value: 'Extra' } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe(`A partnership can have at most ${TEAMMATES_MAX} contacts.`)
  expect(overLimit.save).not.toHaveBeenCalled()
})

test('deleting a contact asks for confirmation, respects Keep, and saves without the contact on Delete', async () => {
  const target: Teammate = { id: 'c1', name: 'Jordan', role: null, email: null }
  const other: Teammate = { id: 'c2', name: 'Sarah Kim', role: 'Brand manager', email: 'sarah@example.org' }
  const partner: Partnership = { ...northline(), contacts: [target, other] }
  const { save, onClose } = contactDialog({ partner, contact: target })
  press('Delete contact')
  expect(screen.getByText('Delete Jordan?').getAttribute('role')).toBe('alert')
  expect(save).not.toHaveBeenCalled()
  press('Keep')
  expect(screen.queryByText('Delete Jordan?')).toBeNull()
  press('Delete contact')
  press('Delete')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  expect(saved(save).contacts).toEqual([other])
})

test('an unknown contact id shows an alert on save or delete and keeps the dialog open', async () => {
  const stale: Teammate = { id: 'gone', name: 'Jordan', role: null, email: null }
  const { save, onClose } = contactDialog({ contact: stale })
  press('Save changes')
  await waitFor(() => { expect(within(dialog()).getByRole('alert').textContent).toBe('Unknown contact: gone') })
  press('Delete contact')
  press('Delete')
  await waitFor(() => { expect(within(dialog()).getAllByRole('alert').map(item => item.textContent)).toContain('Unknown contact: gone') })
  expect(save).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

test('editing a goal without an explicit due date reflects the latest linked task due date and keeps deliverable.due null when untouched', async () => {
  const base = northline()
  const goal: Deliverable = { id: 'goal-ss', title: 'Confirm S&S', start: null, due: null, color: 'blue', source: 'manual', evidence: null }
  const record: Partnership = {
    ...base,
    deliverables: [goal],
    commitments: [
      { id: 't1', title: 'Deck', owner: 'us', due: day('2026-11-18'), completed: false, evidence: null, deliverableId: 'goal-ss', meetingId: null },
      { id: 't2', title: 'Timeline', owner: 'partner', due: day('2026-11-30'), completed: false, evidence: null, deliverableId: 'goal-ss', meetingId: null },
    ],
  }
  const { save, onClose } = deliverableDialog({ partner: record, deliverable: goal })
  expect(field('Due date').value).toBe('2026-11-30')
  expect(within(dialog()).getByText('From linked tasks')).toBeTruthy()
  expect(within(dialog()).queryByRole('button', { name: 'Clear Due date' })).toBeNull()
  fireEvent.change(field('Goal name'), { target: { value: 'Confirm interest in S&S' } })
  fireEvent.click(within(dialog()).getByRole('radio', { name: 'Teal' }))
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  expect(saved(save).deliverables[0]).toEqual({ ...goal, title: 'Confirm interest in S&S', color: 'teal', due: null })
})

test('editing a task-derived due date in Edit goal saves the chosen date explicitly and clears the task-derived hint', async () => {
  const base = northline()
  const goal: Deliverable = { id: 'goal-ss', title: 'Confirm S&S', start: null, due: null, color: 'blue', source: 'manual', evidence: null }
  const record: Partnership = {
    ...base,
    deliverables: [goal],
    commitments: [
      { id: 't2', title: 'Timeline', owner: 'partner', due: day('2026-11-30'), completed: false, evidence: null, deliverableId: 'goal-ss', meetingId: null },
    ],
  }
  const { save, onClose } = deliverableDialog({ partner: record, deliverable: goal })
  expect(field('Due date').value).toBe('2026-11-30')
  fireEvent.change(field('Due date'), { target: { value: '2026-12-15' } })
  expect(within(dialog()).queryByText('From linked tasks')).toBeNull()
  expect(within(dialog()).getByRole('button', { name: 'Clear Due date' })).toBeTruthy()
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  expect(saved(save).deliverables[0]!.due).toBe('2026-12-15')
})
