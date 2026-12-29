/** Dialog to log a meeting with the tasks it produced, or to edit and delete a logged meeting. */
import { useEffect, useId, useRef, useState } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { calendarDate } from '../domain.ts'
import type { CalendarDate, Meeting, Partnership } from '../domain.ts'
import { logMeeting, removeMeeting, updateMeeting } from '../editing.ts'
import { transcriptFileName, withSummary } from '../meeting-summary.ts'
import type { TaskInput } from '../editing.ts'
import { Shell, TASK_TITLE_MAX, dateOrNull, titleError } from './EditDialogs.tsx'
import type { DialogProps } from './EditDialogs.tsx'
import { DateField } from './DateField.tsx'
import css from './workspace.module.css'

const MEETING_TITLE_MAX = 200
const MEETING_NOTES_MAX = 20000

/** One editable task row; `key` is stable across removals. */
interface TaskRow { key: number; title: string; owner: 'us' | 'partner'; due: string; deliverableId: string }

const emptyRow = (key: number): TaskRow => ({ key, title: '', owner: 'us', due: '', deliverableId: '' })

/** Dialog to log a meeting or edit and delete a logged one.
 * @param props.partner - Record the change applies to; supplies the deliverables offered.
 * @param props.meeting - Meeting to edit, or null to log one. An id missing from `partner` shows an error on save.
 * @param props.today - Date a new meeting starts with.
 * @param props.busy - True while another save is in flight.
 * @param props.save - Persists the changed record; the dialog closes only when it resolves true.
 * @param props.onClose - Called after a successful save, Cancel, or Escape.
 * @param props.t - Partnerds locale translate.
 * @param props.summarize - Summarizes the edited meeting's Pal transcript, or undefined where summaries are unavailable.
 * @returns Modal with date, title, notes, and deliverables discussed; logging also offers task rows with compact owner fields.
 *   Editing offers Delete meeting behind a confirmation. Task rows with an empty title are ignored.
 *   A Pal meeting whose notes name a transcript also offers Summarize transcript, which puts the summary at the start
 *   of the notes field without saving.
 */
export function MeetingDialog({ partner, meeting, today, busy, save, onClose, t, summarize }: DialogProps & {
  meeting: Meeting | null
  today: CalendarDate
  summarize?: ((meetingId: string, signal: AbortSignal) => Promise<string>) | undefined
}) {
  const [date, setDate] = useState<string>(meeting?.date ?? today)
  const [title, setTitle] = useState(meeting?.title ?? '')
  const [notes, setNotes] = useState(meeting?.notes ?? '')
  const [discussed, setDiscussed] = useState<readonly string[]>(meeting?.deliverableIds ?? [])
  const headingId = useId()
  const [summarizing, setSummarizing] = useState(false)
  const [summaryStatus, setSummaryStatus] = useState<{ error: boolean; text: string } | null>(null)
  const summaryAbort = useRef<AbortController | null>(null)
  useEffect(() => () => { summaryAbort.current?.abort() }, [])
  const canSummarize = meeting !== null && meeting.source === 'pal' && summarize !== undefined && transcriptFileName(notes) !== null
  const runSummary = async () => {
    if (!meeting || !summarize) return
    const controller = new AbortController()
    summaryAbort.current = controller
    setSummarizing(true)
    setSummaryStatus(null)
    try {
      const summary = await summarize(meeting.id, controller.signal)
      if (controller.signal.aborted) return
      setNotes(current => withSummary(current, summary))
      setSummaryStatus({ error: false, text: t('summaryAdded') })
    } catch (caught) {
      if (!controller.signal.aborted) setSummaryStatus({ error: true, text: caught instanceof Error ? caught.message : String(caught) })
    } finally { if (!controller.signal.aborted) setSummarizing(false) }
  }
  const [rows, setRows] = useState<readonly TaskRow[]>([emptyRow(0)])
  const [nextKey, setNextKey] = useState(1)
  const changeRow = (key: number, change: Partial<TaskRow>) => { setRows(rows.map(row => row.key === key ? { ...row, ...change } : row)) }
  const submit = (): Partnership | string => {
    const invalid = titleError(title, MEETING_TITLE_MAX, t)
    if (invalid !== null) return invalid
    if (date === '') return t('dateRequired')
    if (notes.length > MEETING_NOTES_MAX) return t('notesTooLong', { max: MEETING_NOTES_MAX })
    const input = { date: calendarDate(date), title, notes, deliverableIds: discussed }
    if (meeting) return updateMeeting(partner, meeting.id, input)
    const tasks: TaskInput[] = []
    for (const row of rows) {
      if (row.title.trim() === '') continue
      const tooLong = titleError(row.title, TASK_TITLE_MAX, t)
      if (tooLong !== null) return tooLong
      tasks.push({ title: row.title, owner: row.owner, due: dateOrNull(row.due), deliverableId: row.deliverableId === '' ? null : row.deliverableId })
    }
    return logMeeting(partner, input, randomUUID(), tasks, tasks.map(() => randomUUID()))
  }
  const removal = meeting
    ? { run: () => removeMeeting(partner, meeting.id), button: t('deleteMeeting'), confirm: t('deleteMeetingConfirm', { name: meeting.title }) }
    : null
  return <Shell title={t(meeting ? 'editMeetingTitle' : 'logMeetingTitle')} busy={busy} submit={submit} removal={removal}
    save={save} onClose={onClose} t={t}>
    <div className={css.formGrid}>
      <label>{t('meetingTitleField')}<Input autoFocus value={title} onChange={(event) => { setTitle(event.target.value) }} /></label>
      <label>{t('meetingDate')}<Input type="date" value={date} onChange={(event) => { setDate(event.target.value) }} /></label>
    </div>
    <label>{t('meetingNotes')}<textarea rows={canSummarize ? 10 : 4} value={notes} readOnly={summarizing}
      onChange={(event) => { setNotes(event.target.value) }} /></label>
    {canSummarize && <div className={css.summaryRow}>
      <Button onClick={() => { void runSummary() }} disabled={summarizing || busy}>{t(summarizing ? 'summarizingTranscript' : 'summarizeTranscript')}</Button>
      {summaryStatus === null
        ? <p className={css.summaryHint}>{t('summarizeTranscriptHint')}</p>
        : <p role={summaryStatus.error ? 'alert' : 'status'} className={summaryStatus.error ? css.fieldError : css.summaryHint}>{summaryStatus.text}</p>}
    </div>}
    {partner.deliverables.length > 0 && <fieldset className={css.checkGroup}>
      <legend>{t('deliverablesDiscussed')}</legend>
      {partner.deliverables.map(item => <label key={item.id} className={css.checkRow}>
        <input type="checkbox" checked={discussed.includes(item.id)}
          onChange={(event) => { setDiscussed(event.target.checked ? [...discussed, item.id] : discussed.filter(id => id !== item.id)) }} />
        <span>{item.title}</span>
      </label>)}
    </fieldset>}
    {!meeting && <section className={css.taskRows} aria-labelledby={headingId}>
      <h3 id={headingId}>{t('meetingTasks')}</h3>
      {rows.map((row, index) => <fieldset key={row.key} className={css.meetingTaskRow}>
        <legend>{t('taskNumber', { number: index + 1 })}</legend>
        <label>{t('taskTitle')}<Input value={row.title} onChange={(event) => { changeRow(row.key, { title: event.target.value }) }} /></label>
        <div className={css.formGrid}>
          <label>{t('owner')}
            <select className={css.taskOwner} value={row.owner} onChange={(event) => { changeRow(row.key, { owner: event.target.value as 'us' | 'partner' }) }}>
              <option value="us">{t('us')}</option>
              <option value="partner">{t('partner')}</option>
            </select>
          </label>
          <DateField label={t('due')} value={row.due} onChange={(due) => { changeRow(row.key, { due }) }} t={t} />
        </div>
        <label>{t('deliverable')}
          <select className={css.taskGoal} value={row.deliverableId}
            onChange={(event) => { changeRow(row.key, { deliverableId: event.target.value }) }}>
            <option value="">{t('noDeliverable')}</option>
            {partner.deliverables.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
          </select>
        </label>
        <Button aria-label={t('removeTaskNumber', { number: index + 1 })} onClick={(event) => {
          const addButton = (event.currentTarget.closest('section') as HTMLElement).querySelector('[data-add-task]')
          setRows(rows.filter(other => other.key !== row.key))
          ;(addButton as HTMLElement).focus()
        }}>{t('remove')}</Button>
      </fieldset>)}
      <Button data-add-task onClick={() => { setRows([...rows, emptyRow(nextKey)]); setNextKey(nextKey + 1) }}>{t('addAnotherTask')}</Button>
    </section>}
  </Shell>
}
