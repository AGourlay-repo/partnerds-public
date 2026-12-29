// @vitest-environment jsdom
/** The meeting dialog logs a meeting with its tasks, edits and deletes a logged one, validates, and stays open when a save fails. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { MeetingDialog } from '../src/client/MeetingDialog.tsx'
import { en } from '../src/client/locales.ts'
import { calendarDate } from '../src/domain.ts'
import type { Meeting, Partnership } from '../src/domain.ts'
import { examplePortfolio } from '../src/examples.ts'

afterEach(cleanup)
const dictionary: Readonly<Record<string, string>> = en
function t(key: string, params?: Record<string, unknown>): string {
  return (dictionary[key] ?? key).replace(/\{(\w+)\}/g, (match, name: string) => params && name in params ? String(params[name]) : match)
}
const northline = (): Partnership => examplePortfolio().find(item => item.name === 'Northline Outdoors')!
const today = calendarDate('2026-09-11')

type Save = (record: Partnership) => Promise<boolean>
const okSave = () => vi.fn<Save>(async () => true)
type SaveMock = ReturnType<typeof okSave>
const saved = (save: SaveMock): Partnership => save.mock.calls[0]![0]
const dialog = () => screen.getByRole('dialog')
const field = (name: string) => within(dialog()).getByLabelText<HTMLInputElement>(name)
const press = (name: string) => { fireEvent.click(within(dialog()).getByRole('button', { name })) }

function open(options: { meeting?: Meeting | null; save?: SaveMock; busy?: boolean; partner?: Partnership } = {}) {
  const onClose = vi.fn()
  const save = options.save ?? okSave()
  render(<MeetingDialog partner={options.partner ?? northline()} meeting={options.meeting ?? null} today={today}
    busy={options.busy ?? false} save={save} onClose={onClose} t={t as never} />)
  return { save, onClose }
}
const taskGroup = (n: number) => within(dialog()).getByRole('group', { name: `Task ${n}` })

test('logging a meeting saves it with trimmed title, notes, ticked deliverables, and only the filled task rows', async () => {
  const partner = northline()
  const first = partner.deliverables[0]!
  const { save, onClose } = open()
  expect(document.activeElement).toBe(field('Meeting title'))
  expect(field('Meeting date').value).toBe(today)
  fireEvent.change(field('Meeting date'), { target: { value: '2026-09-15' } })
  fireEvent.change(field('Meeting title'), { target: { value: '  Planning call  ' } })
  fireEvent.change(field('Notes'), { target: { value: 'We agreed the plan.' } })
  fireEvent.click(within(dialog()).getByRole('checkbox', { name: first.title }))
  fireEvent.change(within(taskGroup(1)).getByLabelText('Task'), { target: { value: 'Send recap' } })
  fireEvent.change(within(taskGroup(1)).getByLabelText('Owner'), { target: { value: 'partner' } })
  fireEvent.change(within(taskGroup(1)).getByLabelText('Due date'), { target: { value: '2026-09-20' } })
  fireEvent.change(within(taskGroup(1)).getByLabelText('Goal'), { target: { value: first.id } })
  press('Add another task')
  press('Add another task')
  fireEvent.change(within(taskGroup(3)).getByLabelText('Task'), { target: { value: 'Book venue' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  const record = saved(save)
  const meeting = record.meetings.at(-1)!
  expect(meeting).toEqual({
    id: expect.any(String) as string, date: '2026-09-15', title: 'Planning call', notes: 'We agreed the plan.',
    deliverableIds: [first.id], source: 'manual',
  })
  expect(record.commitments.slice(partner.commitments.length)).toEqual([
    {
      id: expect.any(String) as string, title: 'Send recap', owner: 'partner', due: '2026-09-20', completed: false, evidence: null,
      deliverableId: first.id, meetingId: meeting.id,
    },
    {
      id: expect.any(String) as string, title: 'Book venue', owner: 'us', due: null, completed: false, evidence: null,
      deliverableId: null, meetingId: meeting.id,
    },
  ])
})

test('a task row can be removed, and rows with an empty title are ignored', async () => {
  const { save } = open()
  press('Add another task')
  fireEvent.change(within(taskGroup(2)).getByLabelText('Task'), { target: { value: 'Kept' } })
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Remove task 1' }))
  expect(within(dialog()).queryByRole('group', { name: 'Task 2' })).toBeNull()
  expect(within(taskGroup(1)).getByLabelText<HTMLInputElement>('Task').value).toBe('Kept')
  expect(document.activeElement).toBe(within(dialog()).getByRole('button', { name: 'Add another task' }))
  fireEvent.change(field('Meeting title'), { target: { value: 'Call' } })
  press('Add another task')
  press('Save changes')
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  expect(saved(save).commitments).toHaveLength(northline().commitments.length + 1)
})

test('a partner without deliverables offers no deliverable checkboxes', () => {
  open({ partner: { ...northline(), deliverables: [] } })
  expect(within(dialog()).queryByRole('group', { name: 'Goals discussed' })).toBeNull()
})

test('unticking a deliverable removes it from the saved meeting', async () => {
  const first = northline().deliverables[0]!
  const { save } = open()
  fireEvent.change(field('Meeting title'), { target: { value: 'Call' } })
  fireEvent.click(within(dialog()).getByRole('checkbox', { name: first.title }))
  fireEvent.click(within(dialog()).getByRole('checkbox', { name: first.title }))
  press('Save changes')
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  expect(saved(save).meetings.at(-1)!.deliverableIds).toEqual([])
})

test('an empty or over-long title, a missing date, over-long notes, and an over-long task title each show an alert and save nothing', () => {
  const { save } = open()
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Enter a title.')
  fireEvent.change(field('Meeting title'), { target: { value: 'x'.repeat(201) } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Use at most 200 characters.')
  fireEvent.change(field('Meeting title'), { target: { value: 'Call' } })
  fireEvent.change(field('Meeting date'), { target: { value: '' } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Choose a date.')
  fireEvent.change(field('Meeting date'), { target: { value: '2026-09-15' } })
  fireEvent.change(field('Notes'), { target: { value: 'n'.repeat(20001) } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Use at most 20000 characters for the notes.')
  fireEvent.change(field('Notes'), { target: { value: '' } })
  fireEvent.change(within(taskGroup(1)).getByLabelText('Task'), { target: { value: 't'.repeat(2001) } })
  press('Save changes')
  expect(within(dialog()).getByRole('alert').textContent).toBe('Use at most 2000 characters.')
  expect(save).not.toHaveBeenCalled()
})

test('editing starts from the meeting, hides the task rows, and saves the changed fields keeping its source', async () => {
  const original = northline().meetings[0]!
  const { save, onClose } = open({ meeting: original })
  expect(field('Meeting title').value).toBe(original.title)
  expect(within(dialog()).queryByRole('button', { name: 'Add another task' })).toBeNull()
  fireEvent.change(field('Meeting title'), { target: { value: 'Renamed' } })
  press('Save changes')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  expect(saved(save).meetings.find(item => item.id === original.id)).toEqual({ ...original, title: 'Renamed' })
  expect(saved(save).commitments).toEqual(northline().commitments)
})

test('Delete meeting asks first; Keep returns to the form and Delete removes the meeting but keeps its tasks', async () => {
  const partner = northline()
  const original = partner.meetings.find(item => partner.commitments.some(task => task.meetingId === item.id))!
  const { save, onClose } = open({ meeting: original })
  press('Delete meeting')
  expect(within(dialog()).getByText(`Delete ${original.title}? Tasks created from it stay.`)).toBeTruthy()
  press('Keep')
  expect(save).not.toHaveBeenCalled()
  press('Delete meeting')
  press('Delete')
  await waitFor(() => { expect(onClose).toHaveBeenCalledTimes(1) })
  expect(saved(save).meetings.some(item => item.id === original.id)).toBe(false)
  expect(saved(save).commitments).toHaveLength(partner.commitments.length)
})

test('an unknown meeting shows the thrown error as an alert and the dialog stays open', async () => {
  const { save, onClose } = open({ meeting: { ...northline().meetings[0]!, id: 'ghost' } })
  press('Save changes')
  await waitFor(() => { expect(within(dialog()).getByRole('alert').textContent).toBe('Unknown meeting: ghost') })
  expect(save).not.toHaveBeenCalled()
  expect(onClose).not.toHaveBeenCalled()
})

test('a save that resolves false keeps the dialog open, and Cancel closes without saving', async () => {
  const save = vi.fn<Save>(async () => false)
  const { onClose } = open({ save })
  fireEvent.change(field('Meeting title'), { target: { value: 'Call' } })
  press('Save changes')
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  expect(onClose).not.toHaveBeenCalled()
  press('Cancel')
  expect(onClose).toHaveBeenCalledTimes(1)
})

test('save and delete are disabled while another save is in flight', () => {
  open({ meeting: northline().meetings[0]!, busy: true })
  expect(within(dialog()).getByRole('button', { name: 'Save changes' }).hasAttribute('disabled')).toBe(true)
  expect(within(dialog()).getByRole('button', { name: 'Delete meeting' }).hasAttribute('disabled')).toBe(true)
})

test('the title is the first field and the task section is named by its heading', () => {
  open()
  const labels = [...dialog().querySelectorAll('label')].map(label => label.textContent)
  expect(labels.indexOf('Meeting title')).toBeLessThan(labels.indexOf('Meeting date'))
  expect(within(dialog()).getByRole('region', { name: 'Tasks from this meeting' })).toBeTruthy()
})

const palMeeting: Meeting = {
  id: 'pal-call', date: calendarDate('2026-09-10'), title: 'Call with Northline · 10:00', deliverableIds: [], source: 'pal',
  notes: 'Recorded with Partnerds Pal: 30 min, You and Them.\n\nAudio: call recording.wav\nTranscript: call transcript.txt\nSaved in: /data/Meetings',
}
const withMeeting = (meeting: Meeting): Partnership => ({ ...northline(), meetings: [...northline().meetings, meeting] })

test('Summarize transcript puts the summary first in the notes for review, and saving stores it', async () => {
  const summarize = vi.fn(async () => 'Planning call.\nDecisions:\n- Launch in May')
  const save = okSave()
  render(<MeetingDialog partner={withMeeting(palMeeting)} meeting={palMeeting} today={today} busy={false} save={save}
    onClose={vi.fn()} t={t as never} summarize={summarize} />)
  expect(within(dialog()).getByText(en.summarizeTranscriptHint)).toBeTruthy()
  press('Summarize transcript')
  await waitFor(() => { expect(within(dialog()).getByRole('status').textContent).toBe(en.summaryAdded) })
  expect(summarize).toHaveBeenCalledWith('pal-call', expect.any(AbortSignal))
  const notes = within(dialog()).getByLabelText<HTMLTextAreaElement>('Notes').value
  expect(notes).toBe(`AI summary\nPlanning call.\nDecisions:\n- Launch in May\n\n${palMeeting.notes}`)
  expect(save).not.toHaveBeenCalled()
  press('Save changes')
  await waitFor(() => { expect(save).toHaveBeenCalledTimes(1) })
  expect(saved(save).meetings.find(item => item.id === 'pal-call')?.notes).toBe(notes)
})

test('a failed summary shows its error and leaves the notes unchanged', async () => {
  const summarize = vi.fn(async () => { throw new Error('The transcript call transcript.txt is no longer in this partner\'s Meetings folder.') })
  render(<MeetingDialog partner={withMeeting(palMeeting)} meeting={palMeeting} today={today} busy={false} save={okSave()}
    onClose={vi.fn()} t={t as never} summarize={summarize} />)
  press('Summarize transcript')
  await waitFor(() => { expect(within(dialog()).getByText(/no longer in this partner/).getAttribute('role')).toBe('alert') })
  expect(within(dialog()).getByLabelText<HTMLTextAreaElement>('Notes').value).toBe(palMeeting.notes)
  expect(within(dialog()).getByRole('button', { name: 'Summarize transcript' }).hasAttribute('disabled')).toBe(false)
})

test('Summarize transcript appears only for a Pal meeting whose notes name a transcript', () => {
  const summarize = vi.fn(async () => 'Unused.')
  const manual = { ...palMeeting, id: 'manual-call', source: 'manual' as const }
  render(<MeetingDialog partner={withMeeting(manual)} meeting={manual} today={today} busy={false} save={okSave()}
    onClose={vi.fn()} t={t as never} summarize={summarize} />)
  expect(within(dialog()).queryByRole('button', { name: 'Summarize transcript' })).toBeNull()
  cleanup()
  const noTranscript = { ...palMeeting, notes: 'Recorded with Partnerds Pal: 30 min, You and Them.\n\nAudio: call recording.wav' }
  render(<MeetingDialog partner={withMeeting(noTranscript)} meeting={noTranscript} today={today} busy={false} save={okSave()}
    onClose={vi.fn()} t={t as never} summarize={summarize} />)
  expect(within(dialog()).queryByRole('button', { name: 'Summarize transcript' })).toBeNull()
  cleanup()
  render(<MeetingDialog partner={withMeeting(palMeeting)} meeting={palMeeting} today={today} busy={false} save={okSave()}
    onClose={vi.fn()} t={t as never} />)
  expect(within(dialog()).queryByRole('button', { name: 'Summarize transcript' })).toBeNull()
})
