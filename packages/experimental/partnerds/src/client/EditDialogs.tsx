/** Dialogs to add, edit, and delete a deliverable, task, or contact, plus the form shell the meeting dialog shares.
 * Each saves a whole new partnership record through `save`. */
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, Input, Modal } from '@deepseek-ai/dsh-client-ui-primitives'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { DELIVERABLE_COLORS, TEAMMATE_EMAIL, TEAMMATES_MAX, WORKING_GROUP_TEXT_MAX, calendarDate } from '../domain.ts'
import type { CalendarDate, Commitment, Deliverable, DeliverableColor, Partnership, Teammate } from '../domain.ts'
import {
  addContact, addDeliverable, addTask, nextDeliverableColor, removeContact, removeDeliverable, removeTask,
  updateContact, updateDeliverable, updateTask,
} from '../editing.ts'
import { deliverableDueDate } from '../timeline.ts'
import { DateField } from './DateField.tsx'
import css from './workspace.module.css'

/** Partnerds locale translate function. */
export type Translate = PropsLocale<'partnerds'>['t']

const DELIVERABLE_TITLE_MAX = 200
/** Longest allowed task title, in characters. */
export const TASK_TITLE_MAX = 2000
/** Sentinel value in the task dialog's goal select for creating a new goal inline. */
const NEW_GOAL = '__new_goal__'

const colorKey = {
  lime: 'colorLime', blue: 'colorBlue', peach: 'colorPeach', purple: 'colorPurple', teal: 'colorTeal', rose: 'colorRose',
} as const satisfies Record<DeliverableColor, string>

/** Props shared by every edit dialog. */
export interface DialogProps {
  partner: Partnership
  /** True while another save is in flight; disables the save and delete buttons. */
  busy: boolean
  /** Persist the new record; resolves false when nothing was saved. The dialog closes only on true. */
  save: (record: Partnership) => Promise<boolean>
  onClose: () => void
  t: Translate
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)
/** Convert a date input value to a calendar date, or null when empty. */
export const dateOrNull = (value: string): CalendarDate | null => value === '' ? null : calendarDate(value)

/** The delete action of an existing item, with its localized button text and confirmation line. */
interface Removal { run: () => Partnership; button: string; confirm: string }

/** Props of {@link Shell}. */
export interface ShellProps {
  title: string
  busy: boolean
  /** Builds the record to save, or returns a localized validation error; may throw. */
  submit: () => Partnership | string
  removal: Removal | null
  save: DialogProps['save']
  onClose: () => void
  t: Translate
  children: ReactNode
}

/** Modal, form, alert, and action row shared by both dialogs; owns saving, error, and delete-confirmation state.
 * While a save runs, its button reads Saving… and stays readable while disabled. */
export function Shell({ title, busy, submit, removal, save, onClose, t, children }: ShellProps) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirming, setConfirming] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  /** Button to focus once the next render has swapped the action row. */
  const focusNext = useRef<'confirm' | 'open' | null>(null)
  const toggleConfirming = (next: boolean) => { focusNext.current = next ? 'confirm' : 'open'; setConfirming(next) }
  useEffect(() => {
    if (focusNext.current === null) return
    const target = (formRef.current as HTMLFormElement).querySelector(`[data-focus="${focusNext.current}"]`)
    ;(target as HTMLElement).focus()
    focusNext.current = null
  }, [confirming])
  /** Run one save, keeping the dialog open on a thrown error or a false result. */
  const persist = async (build: () => Partnership | string) => {
    setSaving(true)
    try {
      const built = build()
      if (typeof built === 'string') { setError(built); return }
      if (await save(built)) onClose()
    } catch (caught) { setError(messageOf(caught)) } finally { setSaving(false) }
  }
  const close = () => { if (!saving) onClose() }
  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    void persist(submit)
  }
  /* oxlint-disable typescript/no-non-null-assertion -- the class names are defined in workspace.module.css */
  const [dialog, content, flow] = [css.addDialog!, css.addContent!, css.addFlow!]
  /* oxlint-enable typescript/no-non-null-assertion */
  return <Modal open onClose={close} closeOnMask={false} title={title} closeLabel={t('close')} className={dialog} contentClassName={content}>
    <form ref={formRef} className={`${flow} ${css.form}`} onSubmit={onSubmit} noValidate>
      {children}
      {error !== null && <p role="alert" className={css.fieldError}>{error}</p>}
      {confirming && removal
        ? <div className={css.actions}>
          <p role="alert">{removal.confirm}</p>
          <Button variant="primary" className={css.dialogPrimary} data-focus="confirm" disabled={busy || saving}
            onClick={() => { setError(null); void persist(removal.run) }}>{t('delete')}</Button>
          <Button disabled={saving} onClick={() => { toggleConfirming(false) }}>{t('keep')}</Button>
        </div>
        : <div className={css.actions}>
          <Button type="submit" variant="primary" className={css.dialogPrimary} disabled={busy || saving}>{t(saving ? 'saving' : 'save')}</Button>
          <Button disabled={saving} onClick={close}>{t('cancel')}</Button>
          {removal && <Button data-focus="open" disabled={busy || saving} onClick={() => { toggleConfirming(true) }}>{removal.button}</Button>}
        </div>}
    </form>
  </Modal>
}

/** Check a title against the trimmed-length rules.
 * @returns The localized error, or null when the title is acceptable.
 */
export function titleError(title: string, max: number, t: Translate): string | null {
  const trimmed = title.trim()
  if (trimmed === '') return t('titleRequired')
  return trimmed.length > max ? t('titleTooLong', { max }) : null
}

/** Dialog to add a deliverable or edit and delete an existing one.
 * @param props.partner - Record the change applies to; also supplies the default colour of a new deliverable.
 * @param props.deliverable - Deliverable to edit, or null to add one. An id missing from `partner` shows an error on save.
 * @param props.busy - True while another save is in flight.
 * @param props.save - Persists the changed record; the dialog closes only when it resolves true.
 * @param props.onClose - Called after a successful save, Cancel, or Escape.
 * @param props.t - Partnerds locale translate.
 * @returns Modal with title, start, due, and colour fields; Delete asks for confirmation before removing.
 */
export function DeliverableDialog({ partner, deliverable, busy, save, onClose, t }: DialogProps & { deliverable: Deliverable | null }) {
  const derivedDue = deliverable !== null && deliverable.due === null ? deliverableDueDate(partner, deliverable) : null
  const [title, setTitle] = useState(deliverable?.title ?? '')
  const [start, setStart] = useState<string>(deliverable?.start ?? '')
  const [due, setDue] = useState<string>(deliverable?.due ?? derivedDue ?? '')
  const [dueTouched, setDueTouched] = useState(false)
  const [color, setColor] = useState<DeliverableColor>(() => deliverable?.color ?? nextDeliverableColor(partner))
  const showingDerivedDue = derivedDue !== null && !dueTouched
  const handleDueChange = (value: string) => { setDueTouched(true); setDue(value) }
  const submit = (): Partnership | string => {
    const invalid = titleError(title, DELIVERABLE_TITLE_MAX, t)
    if (invalid !== null) return invalid
    const nextDue = showingDerivedDue ? null : dateOrNull(due)
    if (start !== '' && nextDue !== null && nextDue < start) return t('dueBeforeStart')
    const input = { title, start: dateOrNull(start), due: nextDue, color }
    return deliverable ? updateDeliverable(partner, deliverable.id, input) : addDeliverable(partner, input, randomUUID())
  }
  const removal = deliverable
    ? { run: () => removeDeliverable(partner, deliverable.id), button: t('deleteDeliverable'), confirm: t('deleteDeliverableConfirm', { name: deliverable.title }) }
    : null
  return <Shell title={t(deliverable ? 'editDeliverableTitle' : 'addDeliverableTitle')} busy={busy} submit={submit} removal={removal}
    save={save} onClose={onClose} t={t}>
    <label>{t('deliverableName')}<Input autoFocus value={title} onChange={(event) => { setTitle(event.target.value) }} /></label>
    <div className={css.formGrid}>
      <DateField label={t('startDate')} value={start} onChange={setStart} t={t} />
      <div className={css.dateFieldColumn}>
        <DateField label={t('due')} value={due} onChange={handleDueChange} clearable={!showingDerivedDue} t={t} />
        {showingDerivedDue && <small className={css.fieldHint}>{t('dueFromTasks')}</small>}
      </div>
    </div>
    <fieldset className={css.swatches}>
      <legend>{t('colour')}</legend>
      {DELIVERABLE_COLORS.map(name => <label key={name} className={css.swatch} data-color={name}>
        <input type="radio" name="deliverable-colour" aria-label={t(colorKey[name])} checked={color === name}
          onChange={() => { setColor(name) }} />
      </label>)}
    </fieldset>
  </Shell>
}

/** Dialog to add a task or edit and delete an existing one.
 * @param props.partner - Record the change applies to; supplies the deliverables offered and the default colour of an inline new goal.
 * @param props.task - Task to edit, or null to add one. An id missing from `partner` shows an error on save.
 * @param props.defaultDeliverableId - Deliverable preselected for a new task.
 * @param props.busy - True while another save is in flight.
 * @param props.save - Persists the changed record; the dialog closes only when it resolves true.
 * @param props.onClose - Called after a successful save, Cancel, or Escape.
 * @param props.t - Partnerds locale translate.
 * @returns Modal with title, compact owner, due, and goal fields (including inline new-goal creation);
 *   a completed task also offers Mark as not done.
 */
export function TaskDialog({ partner, task, defaultDeliverableId = null, busy, save, onClose, t }: DialogProps & {
  task: Commitment | null
  defaultDeliverableId?: string | null
}) {
  const [title, setTitle] = useState(task?.title ?? '')
  const [owner, setOwner] = useState<'us' | 'partner'>(task?.owner ?? 'us')
  const [due, setDue] = useState<string>(task?.due ?? '')
  const [deliverableId, setDeliverableId] = useState<string>(task ? task.deliverableId ?? '' : defaultDeliverableId ?? '')
  const [newGoalTitle, setNewGoalTitle] = useState('')
  const [reopen, setReopen] = useState(false)
  const creatingGoal = deliverableId === NEW_GOAL
  const newGoalFieldRef = useRef<HTMLLabelElement>(null)
  useEffect(() => {
    if (!creatingGoal) return
    ;((newGoalFieldRef.current as HTMLLabelElement).querySelector('input') as HTMLInputElement).focus()
  }, [creatingGoal])
  const onGoalChange = (next: string) => {
    setDeliverableId(next)
    if (next !== NEW_GOAL) setNewGoalTitle('')
  }
  const submit = (): Partnership | string => {
    const invalid = titleError(title, TASK_TITLE_MAX, t)
    if (invalid !== null) return invalid
    let record = partner
    let targetDeliverableId: string | null = deliverableId === '' ? null : deliverableId
    if (creatingGoal) {
      const trimmedGoal = newGoalTitle.trim()
      if (trimmedGoal === '') return t('newGoalNameRequired')
      if (trimmedGoal.length > DELIVERABLE_TITLE_MAX) return t('titleTooLong', { max: DELIVERABLE_TITLE_MAX })
      const createdGoalId = randomUUID()
      record = addDeliverable(partner, {
        title: trimmedGoal, start: null, due: null, color: nextDeliverableColor(partner),
      }, createdGoalId)
      targetDeliverableId = createdGoalId
    }
    const input = { title, owner, due: dateOrNull(due), deliverableId: targetDeliverableId }
    if (!task) return addTask(record, input, randomUUID())
    const updated = updateTask(record, task.id, input)
    return reopen
      ? { ...updated, commitments: updated.commitments.map(item => item.id === task.id ? { ...item, completed: false } : item) }
      : updated
  }
  const removal = task
    ? { run: () => removeTask(partner, task.id), button: t('deleteTask'), confirm: t('deleteTaskConfirm', { name: task.title }) }
    : null
  return <Shell title={t(task ? 'editTaskTitle' : 'addTaskTitle')} busy={busy} submit={submit} removal={removal}
    save={save} onClose={onClose} t={t}>
    <label>{t('taskTitle')}<Input autoFocus value={title} onChange={(event) => { setTitle(event.target.value) }} /></label>
    <div className={css.formGrid}>
      <label>{t('owner')}
        <select className={css.taskOwner} value={owner} onChange={(event) => { setOwner(event.target.value as 'us' | 'partner') }}>
          <option value="us">{t('us')}</option>
          <option value="partner">{t('partner')}</option>
        </select>
      </label>
      <DateField label={t('due')} value={due} onChange={setDue} t={t} />
    </div>
    <label>{t('deliverable')}
      <select className={css.taskGoal} value={deliverableId} onChange={(event) => { onGoalChange(event.target.value) }}>
        <option value="">{t('noDeliverable')}</option>
        {partner.deliverables.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
        <option value={NEW_GOAL}>{t('newGoalOption')}</option>
      </select>
    </label>
    {creatingGoal && <label ref={newGoalFieldRef}>{t('deliverableName')}
      <Input value={newGoalTitle} onChange={(event) => { setNewGoalTitle(event.target.value) }} />
    </label>}
    {task?.completed && <label className={css.checkRow}>
      <input type="checkbox" checked={reopen} onChange={(event) => { setReopen(event.target.checked) }} />
      <span>{t('markNotDone')}</span>
    </label>}
  </Shell>
}

/** Dialog to add a contact or edit and delete an existing one.
 * @param props.partner - Record the change applies to.
 * @param props.contact - Contact to edit, or null to add one. An id missing from `partner` shows an error on save.
 * @param props.busy - True while another save is in flight.
 * @param props.save - Persists the changed record; the dialog closes only when it resolves true.
 * @param props.onClose - Called after a successful save, Cancel, or Escape.
 * @param props.t - Partnerds locale translate.
 * @returns Modal with name, role, and email fields; Delete asks for confirmation before removing.
 */
export function ContactDialog({ partner, contact, busy, save, onClose, t }: DialogProps & { contact: Teammate | null }) {
  const [name, setName] = useState(contact?.name ?? '')
  const [role, setRole] = useState(contact?.role ?? '')
  const [email, setEmail] = useState(contact?.email ?? '')
  const submit = (): Partnership | string => {
    const [trimmedName, trimmedRole, trimmedEmail] = [name.trim(), role.trim(), email.trim()]
    if (trimmedName === '') return t('contactNameSingleRequired')
    if (trimmedName.length > WORKING_GROUP_TEXT_MAX || trimmedRole.length > WORKING_GROUP_TEXT_MAX
      || trimmedEmail.length > WORKING_GROUP_TEXT_MAX) return t('titleTooLong', { max: WORKING_GROUP_TEXT_MAX })
    if (trimmedEmail !== '' && !TEAMMATE_EMAIL.test(trimmedEmail)) return t('teammateEmailInvalid', { name: trimmedName })
    if (!contact && partner.contacts.length >= TEAMMATES_MAX) return t('contactsLimitReached', { max: TEAMMATES_MAX })
    const input = { name: trimmedName, role: trimmedRole || null, email: trimmedEmail || null }
    return contact ? updateContact(partner, contact.id, input) : addContact(partner, input, randomUUID())
  }
  const removal = contact
    ? { run: () => removeContact(partner, contact.id), button: t('deleteContact'), confirm: t('deleteContactConfirm', { name: contact.name }) }
    : null
  return <Shell title={t(contact ? 'editContactTitle' : 'addContactTitle')} busy={busy} submit={submit} removal={removal}
    save={save} onClose={onClose} t={t}>
    <label>{t('contactName')}<Input autoFocus value={name} maxLength={WORKING_GROUP_TEXT_MAX}
      onChange={(event) => { setName(event.target.value) }} /></label>
    <div className={css.formGrid}>
      <label>{t('teammateRole')}<Input value={role} maxLength={WORKING_GROUP_TEXT_MAX}
        onChange={(event) => { setRole(event.target.value) }} /></label>
      <label>{t('teammateEmail')}<Input type="email" value={email} maxLength={WORKING_GROUP_TEXT_MAX}
        onChange={(event) => { setEmail(event.target.value) }} /></label>
    </div>
  </Shell>
}
