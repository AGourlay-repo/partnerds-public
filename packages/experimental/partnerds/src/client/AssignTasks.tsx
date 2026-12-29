/** Assign tasks: pick one goal at a time, tick the suggested tasks that belong to it, and add them together. Meeting and agreement
 * reviews both use it; the caller decides when an assignment is saved. */
import { useState } from 'react'
import type { ReactNode } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { calendarDate } from '../domain.ts'
import type { CalendarDate, Deliverable } from '../domain.ts'
import { DateField } from './DateField.tsx'
import { fullDate } from './format.ts'
import { OwnerField, TaskTitleField } from './SuggestionFields.tsx'
import css from './workspace.module.css'

type Translate = PropsLocale<'partnerds'>['t']

/** A goal suggested for the partnership that is not on its record yet. */
export interface GoalSuggestion { key: string; title: string; start: CalendarDate | null; due: CalendarDate | null; quote: string | null }

/** A suggested task still waiting for a decision. `goalKey` is the key of the goal suggestion or the id of the existing goal it was
 * matched to, or null when it matched none. */
export interface TaskSuggestion { key: string; title: string; owner: 'us' | 'partner' | null; due: CalendarDate | null; goalKey: string | null }

/** The goal a set of tasks is added under: one already on the record, or a new one, from a suggestion or typed by the user. */
export type GoalAssignment =
  | { kind: 'existing'; deliverableId: string }
  | { kind: 'new'; suggestionKey: string | null; title: string; start: CalendarDate | null; due: CalendarDate | null }

/** A ticked task with the name, owner, and due date chosen for it. */
export interface TaskAssignment { key: string; title: string; owner: 'us' | 'partner'; due: CalendarDate | null }

interface Props {
  /** Goal suggestions still waiting for a decision. */
  goals: readonly GoalSuggestion[]
  /** Task suggestions still waiting for a decision. */
  tasks: readonly TaskSuggestion[]
  /** Goals already on the partnership. */
  existing: readonly Deliverable[]
  busy: boolean
  t: Translate
  /** Adds the goal and the ticked tasks; resolves true when they were taken, so the form moves to the next goal. */
  assign: (goal: GoalAssignment, tasks: TaskAssignment[]) => Promise<boolean>
  /** Turns down one goal suggestion; tasks matched to it move to Other suggested tasks. */
  skipGoal: (key: string) => Promise<void>
  /** Adds every task still waiting, with no goal. */
  addUngrouped: (tasks: TaskAssignment[]) => Promise<boolean>
  /** Turns down every goal and task still waiting. */
  dismissRest: () => Promise<void>
  /** Where the suggestions came from, which names the source of a goal's quote. */
  source: 'call' | 'agreement'
  /** Extra content under one task row, such as Show in transcript. */
  extra?: (key: string) => ReactNode
}

/** One task row's edits; an empty `due` means the task takes the goal's due date. */
interface Row { title: string; owner: 'us' | 'partner'; due: string }
interface GoalFields { title: string; start: string; due: string }

const NEW_GOAL = 'new'
const dateOf = (value: string): CalendarDate | null => value === '' ? null : calendarDate(value)

/** The goal picker and task checklist. The form starts on the first goal suggestion, or an existing goal some task was matched to,
 * or a new goal. Tasks matched to the picked goal start ticked; every other waiting task is listed unticked under it. A ticked task
 * with no due date takes the goal's due date. Edits to task names, owners, and dates are kept while the user moves between goals.
 * @param props - Waiting suggestions, existing goals, and what to do with each decision.
 * @returns The form, or a short note once nothing is waiting.
 */
export function AssignTasks({ goals, tasks, existing, busy, t, assign, skipGoal, addUngrouped, dismissRest, source, extra }: Props) {
  const [picked, setPicked] = useState<string | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string> | null>(null)
  const [rows, setRows] = useState<Record<string, Row>>({})
  const [goalFields, setGoalFields] = useState<Record<string, GoalFields>>({})
  const [problem, setProblem] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  if (goals.length === 0 && tasks.length === 0) return <p className={css.summaryHint}>{t('allAssigned')}</p>

  const linkedExisting = existing.find(goal => tasks.some(task => task.goalKey === goal.id))
  const fallback = goals[0] !== undefined ? `s:${goals[0].key}` : linkedExisting ? `e:${linkedExisting.id}` : NEW_GOAL
  const valid = (value: string) => value === NEW_GOAL
    || (value.startsWith('s:') && goals.some(goal => `s:${goal.key}` === value))
    || (value.startsWith('e:') && existing.some(goal => `e:${goal.id}` === value))
  const choice = picked !== null && valid(picked) ? picked : fallback
  const suggestion = choice.startsWith('s:') ? goals.find(goal => `s:${goal.key}` === choice) : undefined
  const existingGoal = choice.startsWith('e:') ? existing.find(goal => `e:${goal.id}` === choice) : undefined
  const matchKey = suggestion?.key ?? existingGoal?.id ?? null
  const matched = matchKey === null ? [] : tasks.filter(task => task.goalKey === matchKey)
  const others = tasks.filter(task => matchKey === null || task.goalKey !== matchKey)
  const isTicked = (key: string) => (ticked ?? new Set(matched.map(task => task.key))).has(key)
  const rowOf = (task: TaskSuggestion): Row => rows[task.key] ?? { title: task.title, owner: task.owner ?? 'us', due: task.due ?? '' }
  const fields: GoalFields = goalFields[choice] ?? {
    title: suggestion?.title ?? '', start: suggestion?.start ?? '', due: suggestion?.due ?? '',
  }
  const goalDue = existingGoal ? existingGoal.due ?? '' : fields.due
  const chosen = tasks.filter(task => isTicked(task.key))
  const disabled = busy || working

  const pick = (value: string) => { setPicked(value); setTicked(null); setProblem(null) }
  const toggle = (key: string, on: boolean) => {
    const next = new Set(chosen.map(task => task.key))
    if (on) next.add(key)
    else next.delete(key)
    setTicked(next)
  }
  const edit = (task: TaskSuggestion, change: Partial<Row>) => { setRows({ ...rows, [task.key]: { ...rowOf(task), ...change } }) }
  const editGoal = (change: Partial<GoalFields>) => { setGoalFields({ ...goalFields, [choice]: { ...fields, ...change } }) }
  const assignment = (task: TaskSuggestion, due: string): TaskAssignment => {
    const row = rowOf(task)
    return { key: task.key, title: row.title.trim(), owner: row.owner, due: dateOf(row.due === '' ? due : row.due) }
  }
  const run = async (action: () => Promise<boolean | void>) => {
    setWorking(true)
    try {
      if (await action() !== false) { setPicked(null); setTicked(null) }
    } finally { setWorking(false) }
  }
  const submit = () => {
    if (!existingGoal && fields.title.trim() === '') { setProblem(t('newGoalNameRequired')); return }
    if (!existingGoal && fields.start !== '' && fields.due !== '' && fields.due < fields.start) { setProblem(t('dueBeforeStart')); return }
    if (chosen.some(task => rowOf(task).title.trim() === '')) { setProblem(t('titleRequired')); return }
    setProblem(null)
    const goal: GoalAssignment = existingGoal ? { kind: 'existing', deliverableId: existingGoal.id } : {
      kind: 'new', suggestionKey: suggestion?.key ?? null, title: fields.title.trim(), start: dateOf(fields.start), due: dateOf(fields.due),
    }
    void run(() => assign(goal, chosen.map(task => assignment(task, goalDue))))
  }
  const ungrouped = () => {
    if (tasks.some(task => rowOf(task).title.trim() === '')) { setProblem(t('titleRequired')); return }
    setProblem(null)
    void run(() => addUngrouped(tasks.map(task => assignment(task, ''))))
  }
  const submitLabel = existingGoal
    ? t(chosen.length === 1 ? 'addTaskToGoal' : 'addTasksToGoal', { count: chosen.length, title: existingGoal.title })
    : chosen.length === 0 ? t('addDeliverableOnly')
      : t(chosen.length === 1 ? 'addDeliverableWithTask' : 'addDeliverableWithTasks', { count: chosen.length })

  const taskRow = (task: TaskSuggestion) => {
    const row = rowOf(task)
    const on = isTicked(task.key)
    const notes = [
      on && row.due === '' && goalDue !== '' ? t('usesGoalDate', { date: fullDate(calendarDate(goalDue)) }) : null,
      task.owner === null ? t('ownerNotStated') : null,
    ].filter(note => note !== null)
    return <li key={task.key} className={css.assignTask} data-ticked={on || undefined}>
      <input type="checkbox" checked={on} disabled={disabled} aria-label={t('includeTaskNamed', { title: row.title })}
        onChange={(event) => { toggle(task.key, event.target.checked) }} />
      <TaskTitleField value={row.title} onChange={(title) => { edit(task, { title }) }} disabled={disabled} hideLabel t={t} />
      <OwnerField value={row.owner} onChange={(owner) => { edit(task, { owner }) }} disabled={disabled} hideLabel t={t} />
      <DateField label={t('due')} value={row.due} onChange={(due) => { edit(task, { due }) }} disabled={disabled} hideLabel t={t} />
      {(notes.length > 0 || extra) && <div className={css.assignTaskMore}>
        {notes.map(note => <p key={note} className={css.summaryHint}>{note}</p>)}
        {extra?.(task.key)}
      </div>}
    </li>
  }
  const header = <div className={css.assignHeader} aria-hidden="true"><span /><span>{t('taskTitle')}</span><span>{t('owner')}</span><span>{t('due')}</span></div>

  return <section className={css.assign} aria-label={t('assignTasks')}>
    <p className={css.summaryHint}>{tasks.length === 1 ? t('tasksLeftOne') : t('tasksLeft', { count: tasks.length })}</p>
    <fieldset className={css.assignStep}>
      <legend>{t('pickGoal')}</legend>
      <label>{t('deliverable')}
        <select value={choice} disabled={disabled} onChange={(event) => { pick(event.target.value) }}>
          {goals.length > 0 && <optgroup label={t('suggestedGoals')}>
            {goals.map(goal => <option key={goal.key} value={`s:${goal.key}`}>{goal.title}</option>)}
          </optgroup>}
          {existing.length > 0 && <optgroup label={t('yourGoals')}>
            {existing.map(goal => <option key={goal.id} value={`e:${goal.id}`}>{goal.title}</option>)}
          </optgroup>}
          <option value={NEW_GOAL}>{t('newGoalOption')}</option>
        </select>
      </label>
      {existingGoal
        ? <p className={css.summaryHint}>{existingGoal.due ? t('dueOn', { date: fullDate(existingGoal.due) }) : t('noDate')}</p>
        : <>
          <label>{t('deliverableName')}
            <Input value={fields.title} disabled={disabled} onChange={(event) => { editGoal({ title: event.target.value }) }} />
          </label>
          <div className={css.suggestionFields}>
            <DateField label={t('startDate')} value={fields.start} onChange={(start) => { editGoal({ start }) }} disabled={disabled} t={t} />
            <DateField label={t('due')} value={fields.due} onChange={(due) => { editGoal({ due }) }} disabled={disabled} t={t} />
          </div>
          {suggestion?.quote && <p className={css.summaryHint}>{t(source === 'call' ? 'fromTheCall' : 'fromTheAgreement', { quote: suggestion.quote })}</p>}
        </>}
      {suggestion && <div className={css.rowButtons}>
        <Button disabled={disabled} onClick={() => { void run(() => skipGoal(suggestion.key)) }}>{t('skipGoal')}</Button>
      </div>}
    </fieldset>
    <fieldset className={css.assignStep}>
      <legend>{t('tickTasks')}</legend>
      <div className={css.rowButtons}>
        <Button disabled={disabled || tasks.length === 0} onClick={() => { setTicked(new Set(tasks.map(task => task.key))) }}>{t('tickAll')}</Button>
        <Button disabled={disabled || chosen.length === 0} onClick={() => { setTicked(new Set()) }}>{t('untickAll')}</Button>
      </div>
      {matched.length > 0 && <>
        <h4>{t('suggestedForGoal')}</h4>
        {header}
        <ul className={css.activityList} role="list" aria-label={t('suggestedForGoal')}>{matched.map(taskRow)}</ul>
      </>}
      {others.length > 0 && <>
        <h4>{t('otherTasks')}</h4>
        {header}
        <ul className={css.activityList} role="list" aria-label={t('otherTasks')}>{others.map(taskRow)}</ul>
      </>}
      {tasks.length === 0 && <p className={css.summaryHint}>{t('noTasksLeft')}</p>}
    </fieldset>
    {problem !== null && <p role="alert" className={css.fieldError}>{problem}</p>}
    <div className={css.rowButtons}>
      <Button variant="primary" disabled={disabled || (existingGoal !== undefined && chosen.length === 0)} onClick={submit}>{submitLabel}</Button>
    </div>
    <div className={css.assignRest}>
      <p className={css.summaryHint}>{t('assignRestHint')}</p>
      <div className={css.rowButtons}>
        {tasks.length > 0 && <Button disabled={disabled} onClick={ungrouped}>
          {tasks.length === 1 ? t('addRestUngroupedOne') : t('addRestUngrouped', { count: tasks.length })}
        </Button>}
        <Button disabled={disabled} onClick={() => { void run(dismissRest) }}>{t('dismissRest')}</Button>
      </div>
    </div>
  </section>
}
