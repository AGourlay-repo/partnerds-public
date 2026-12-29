/** Review that adds an agreement's term, summary, and assigned goals and tasks to a partnership; nothing is saved until the user
 * confirms. */
import { useState } from 'react'
import type { ReactNode } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { assignedProposal } from '../agreement-proposal.ts'
import type { AgreementAssignment } from '../agreement-proposal.ts'
import { acceptAgreement } from '../domain.ts'
import type { AgreementProposal, AgreementTerm, CalendarDate, Deliverable, Evidence, Partnership } from '../domain.ts'
import { nextDeliverableColor } from '../editing.ts'
import { AssignTasks } from './AssignTasks.tsx'
import type { GoalAssignment, GoalSuggestion, TaskAssignment, TaskSuggestion } from './AssignTasks.tsx'
import { fullDate } from './format.ts'
import type { PartnerdsKey } from './locales.ts'
import css from './workspace.module.css'

interface Props extends PropsLocale<'partnerds'> {
  partner: Partnership
  proposal: AgreementProposal
  busy: boolean
  /** Persist the updated partnership; resolves false when the save did not happen. */
  save: (record: Partnership) => Promise<boolean>
  /** Called after each successful save. */
  onSaved?: () => void
  /** Marks the agreement reviewed without adding anything. Offered only when the proposal is empty or nothing is selected; omit it
   * for an agreement that is already reviewed. */
  onDismiss?: () => void
  /** Locale key for the primary button's text; defaults to `addToDashboard`. */
  submitKey?: PartnerdsKey
  /** Locale key for the sentence explaining when anything is saved; defaults to `reviewHelp`. */
  helpKey?: PartnerdsKey
}
type Translator = Props['t']

function Source({ evidence, t }: { evidence: Evidence | null; t: Translator }) {
  if (!evidence) return null
  return <details className={css.factEvidence}><summary>{t('source', { page: evidence.page })}</summary><blockquote>{evidence.quote}</blockquote></details>
}

function when(start: CalendarDate | null, end: CalendarDate | null, t: Translator): string {
  if (start && end) return t('dateRange', { start: fullDate(start), end: fullDate(end) })
  if (end) return t('dueOn', { date: fullDate(end) })
  if (start) return t('startsOn', { date: fullDate(start) })
  return t('noDate')
}

function termText(term: AgreementTerm, t: Translator): string {
  const dates = when(term.start, term.end, t)
  return term.value ? t('termWithValue', { term: dates, value: term.value }) : dates
}

/** Distinct passages that support the term in start, end, value order; a quote supporting several parts is listed once. */
function termSources(term: AgreementTerm): Evidence[] {
  const cited = [term.startEvidence, term.endEvidence, term.valueEvidence].filter((item): item is Evidence => item !== null)
  return [...new Map(cited.map(item => [`${item.page}:${item.quote}`, item] as const)).values()]
}

function termOnRecord(current: AgreementTerm, proposed: AgreementTerm): boolean {
  return (proposed.start === null || proposed.start === current.start)
    && (proposed.end === null || proposed.end === current.end)
    && (proposed.value === null || proposed.value === current.value)
}

type CompactDetails = NonNullable<AgreementProposal['review']>
type TaskEdit = { title?: string; owner?: 'us' | 'partner' | '' }

function CompactAgreementReview({
  partner, proposal, review, busy, save, onSaved, onDismiss, submitKey, t,
}: Props & { review: CompactDetails }) {
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(() => new Set(partner.summary.trim() ? ['summary'] : []))
  const [edits, setEdits] = useState<Record<string, TaskEdit>>({})
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const disabled = busy || saving || saved
  const existingGoals = new Set(partner.deliverables.map(goal => goal.id))
  const existingTasks = new Set(partner.commitments.map(task => task.id))
  const goals = proposal.deliverables.filter(goal => !existingGoals.has(goal.id))
  const tasks = proposal.commitments.filter(task => !existingTasks.has(task.id))
  const included = (id: string) => !excluded.has(id)
  const toggle = (id: string) => setExcluded((previous) => {
    const next = new Set(previous)
    if (!next.delete(id)) next.add(id)
    return next
  })
  const edit = (id: string, patch: TaskEdit) => setEdits(previous => ({ ...previous, [id]: { ...previous[id], ...patch } }))
  const taskTitle = (task: AgreementProposal['commitments'][number]) => edits[task.id]?.title ?? task.title
  const taskOwner = (task: AgreementProposal['commitments'][number]) =>
    edits[task.id]?.owner ?? (review.tasks[task.id]?.party === 'shared' ? '' : task.owner)
  const chosenGoals = goals.filter(goal => included(goal.id))
  const acceptedGoals = new Set([...existingGoals, ...chosenGoals.map(goal => goal.id)])
  const chosenTasks = tasks.filter(task => included(task.id) && taskOwner(task) !== ''
    && (task.deliverableId === null || acceptedGoals.has(task.deliverableId)))
  const term = proposal.term !== null && !termOnRecord(partner.term, proposal.term) && included('term')
  const summary = proposal.summary !== null && partner.summary !== proposal.summary.value && included('summary')
  const canSave = term || summary || chosenGoals.length > 0 || chosenTasks.length > 0 || submitKey === 'createDashboard'
  const apply = async () => {
    if (disabled || !canSave || chosenTasks.some(task => !taskTitle(task).trim())) return
    setError(null)
    setSaving(true)
    try {
      const edited = new Map(chosenTasks.map((task) => {
        const timing = review.tasks[task.id]?.timing
        const title = taskTitle(task).trim()
        const owner = taskOwner(task)
        return [task.id, {
          ...task, title: timing && !title.includes(timing) ? `${title} · ${timing}` : title,
          owner: owner || task.owner,
        }]
      }))
      const selection = { term, summary, deliverableIds: chosenGoals.map(goal => goal.id), commitmentIds: [...edited.keys()] }
      const reviewed = { ...proposal, commitments: proposal.commitments.map(task => edited.get(task.id) ?? task) }
      if (await save(acceptAgreement(partner, reviewed, selection).partner)) {
        setSaved(true)
        onSaved?.()
      }
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally { setSaving(false) }
  }

  const taskRow = (task: AgreementProposal['commitments'][number]) => {
    const { owner: party, timing } = review.tasks[task.id] ?? {}
    const owner = taskOwner(task)
    const title = taskTitle(task)
    const goalOff = task.deliverableId !== null && !acceptedGoals.has(task.deliverableId)
    return <li key={task.id} className={css.compactTask}>
      <label className={css.reviewItem}>
        <input type="checkbox" checked={included(task.id) && owner !== '' && !goalOff} disabled={disabled || owner === '' || goalOff}
          onChange={() => toggle(task.id)} />
        <span>{title.trim() || task.title}</span>
      </label>
      <div className={css.compactMeta}>
        <span>{party ?? t('unknownOwner')}{timing && ` · ${timing}`}{task.due && ` · ${t('dueOn', { date: fullDate(task.due) })}`}</span>
        <Source evidence={task.evidence} t={t} />
        <details>
          <summary>{t(owner ? 'editShort' : 'chooseReviewOwner')}</summary>
          <label className={css.compactEdit}>{t('taskTitle')}
            <textarea rows={3} value={title} maxLength={2000 - (timing ? timing.length + 3 : 0)} disabled={disabled || goalOff}
              onChange={event => edit(task.id, { title: event.target.value })} />
          </label>
          <label className={css.compactEdit}>{t('owner')}
            <select value={owner} disabled={disabled || goalOff} onChange={(event) => {
              const value = event.target.value
              edit(task.id, { owner: value === 'us' || value === 'partner' ? value : '' })
            }}>
              <option value="">{t('unknownOwner')}</option>
              <option value="us">{t('us')}</option>
              <option value="partner">{t('partner')}</option>
            </select>
          </label>
        </details>
      </div>
    </li>
  }
  const sourceFacts = (facts: CompactDetails['facts']) => <ul className={css.compactFacts}>
    {facts.map(({ text, evidence }, index) => <li key={index}>{text}<Source evidence={evidence} t={t} /></li>)}
  </ul>
  const ungrouped = tasks.filter(task => task.deliverableId === null || existingGoals.has(task.deliverableId))
  return <section className={`${css.review} ${css.compactReview}`} aria-label={t('reviewTitle')}>
    <h3>{t('agreementFacts')}</h3>
    <p>{t('compactReviewHelp')}</p>
    {proposal.term && <div className={css.compactFact}>
      <label className={css.reviewItem}>
        <input type="checkbox" checked={included('term')} disabled={disabled || termOnRecord(partner.term, proposal.term)} onChange={() => toggle('term')} />
        <span>{t('includeAgreementTerm')}</span>
      </label>
      <dl className={css.compactTerm}>
        {proposal.term.start && <div><dt>{t('effectiveDate')}</dt><dd>{fullDate(proposal.term.start)}
          <Source evidence={proposal.term.startEvidence} t={t} />
        </dd></div>}
        {proposal.term.end && <div><dt>{t('expirationDate')}</dt><dd>{fullDate(proposal.term.end)}
          <Source evidence={proposal.term.endEvidence} t={t} />
        </dd></div>}
        {proposal.term.value && <div><dt>{t('contractValue')}</dt><dd>{proposal.term.value}
          <Source evidence={proposal.term.valueEvidence} t={t} />
        </dd></div>}
      </dl>
    </div>}
    {review.signed && <div className={css.compactFact}>{t('signedOn', { date: fullDate(review.signed.date) })}
      <Source evidence={review.signed.evidence} t={t} />
    </div>}
    {review.facts.length > 0 && sourceFacts(review.facts)}
    {proposal.summary && <details className={css.compactSection}>
      <summary>{t('summary')}</summary>
      <label className={css.reviewItem}>
        <input type="checkbox" checked={summary} disabled={disabled || partner.summary === proposal.summary.value} onChange={() => toggle('summary')} />
        <span>{proposal.summary.value}</span>
      </label>
    </details>}
    <h3 className={css.compactSection}>{t('nextActions')}</h3>
    {goals.length === 0 && tasks.length === 0 && <p>{t('noAgreementActions')}</p>}
    {goals.map(goal => <fieldset className={css.compactGoal} key={goal.id}>
      <legend>
        <label><input type="checkbox" checked={included(goal.id)} disabled={disabled} onChange={() => toggle(goal.id)} /> {goal.title}</label>
      </legend>
      {(goal.start || goal.due) && <span className={css.reviewMeta}>{when(goal.start, goal.due, t)}</span>}
      <Source evidence={goal.evidence} t={t} />
      {tasks.some(task => task.deliverableId === goal.id) && <ul>{tasks.filter(task => task.deliverableId === goal.id).map(taskRow)}</ul>}
    </fieldset>)}
    {ungrouped.length > 0 && <ul className={css.compactUngrouped}>{ungrouped.map(taskRow)}</ul>}
    {review.opportunities.length > 0 && <div className={css.compactSection}>
      <h3>{t('optionalOpportunities')}</h3>
      {sourceFacts(review.opportunities)}
    </div>}
    <div className={css.compactFooter}>
      {error && <p role="alert">{error}</p>}
      {saved ? <p role="status">{t('addedToDashboard')}</p> : <>
        <span aria-live="polite">{t('selectedAgreementCounts', { goals: chosenGoals.length, tasks: chosenTasks.length })}</span>
        <div className={css.actions}>
          {onDismiss && !canSave && <Button disabled={disabled} onClick={onDismiss}>{t('markReviewed')}</Button>}
          <Button variant="primary" disabled={disabled || !canSave || chosenTasks.some(task => !taskTitle(task).trim())}
            onClick={() => { void apply() }}>{t('createSelectedAgreementItems')}</Button>
        </div>
      </>}
    </div>
  </section>
}

/**
 * Review proposed agreement changes using the saved extraction's format.
 * @param props - Partnership, proposal and the explicit save command.
 * @returns A compact checklist for uploads with reviewed facts, or the assignment form for older reports and pasted context.
 */
export function AgreementReview(props: Props) {
  return props.proposal.review ? <CompactAgreementReview {...props} review={props.proposal.review} />
    : <LegacyAgreementReview {...props} />
}

/** Show the proposed term and summary as checkboxes, and the proposed goals and tasks in the Assign tasks form. Each goal group
 * assigned there waits under Ready to add, where Undo returns it to the form; the primary button saves the ticked term and summary and
 * every ready group in one save.
 * @param props - Partnership, its proposal, the save command, and the optional primary-button label and help keys.
 * @returns Review section; goals and tasks already on the partnership are left out of the form and counted as already added.
 */
function LegacyAgreementReview({ partner, proposal, busy, save, onSaved, onDismiss, submitKey = 'addToDashboard', helpKey = 'reviewHelp', t }: Props) {
  const addedDeliverables = new Set(partner.deliverables.map(item => item.id))
  const addedTasks = new Set(partner.commitments.map(item => item.id))
  const termAdded = proposal.term !== null && termOnRecord(partner.term, proposal.term)
  const summaryAdded = proposal.summary !== null && partner.summary === proposal.summary.value
  const [term, setTerm] = useState(true)
  const [summary, setSummary] = useState(partner.summary.trim() === '')
  const [ready, setReady] = useState<AgreementAssignment[]>([])
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  const [assigning, setAssigning] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const readyGoals: Deliverable[] = ready.flatMap(({ goal }) => 'title' in goal ? [{
    id: goal.id, title: goal.title, start: goal.start, due: goal.due, color: goal.color, source: 'agreement' as const, evidence: null,
  }] : [])
  const readyTasks = new Set(ready.flatMap(group => group.tasks.map(task => task.id)))
  const readyGoalIds = new Set(readyGoals.map(goal => goal.id))
  const waiting = (id: string, added: ReadonlySet<string>) => !added.has(id) && !skipped.has(id)
  const goals: GoalSuggestion[] = proposal.deliverables.filter(item => waiting(item.id, addedDeliverables) && !readyGoalIds.has(item.id))
    .map(item => ({ key: item.id, title: item.title, start: item.start, due: item.due, quote: item.evidence?.quote ?? null }))
  const tasks: TaskSuggestion[] = proposal.commitments.filter(item => waiting(item.id, addedTasks) && !readyTasks.has(item.id))
    .map(item => ({ key: item.id, title: item.title, owner: item.owner, due: item.due, goalKey: item.deliverableId }))
  const existing = [...partner.deliverables, ...readyGoals]
  const alreadyAdded = proposal.deliverables.filter(item => addedDeliverables.has(item.id)).length
    + proposal.commitments.filter(item => addedTasks.has(item.id)).length
  const selectTerm = term && proposal.term !== null && !termAdded
  const selectSummary = summary && proposal.summary !== null && !summaryAdded
  const count = readyGoals.length + readyTasks.size + Number(selectTerm) + Number(selectSummary)
  const toTasks = (chosen: TaskAssignment[]) => chosen.map(task => ({ id: task.key, title: task.title, owner: task.owner, due: task.due }))
  /** Puts a group under Ready to add; tasks for a goal already there join that group. */
  const assign = (goal: GoalAssignment, chosen: TaskAssignment[]): Promise<boolean> => {
    if (goal.kind === 'existing') {
      const index = ready.findIndex(group => 'title' in group.goal && group.goal.id === goal.deliverableId)
      setReady(index >= 0
        ? ready.map((group, at) => at === index ? { ...group, tasks: [...group.tasks, ...toTasks(chosen)] } : group)
        : [...ready, { goal: { deliverableId: goal.deliverableId }, tasks: toTasks(chosen) }])
    } else {
      const color = nextDeliverableColor({ ...partner, deliverables: existing })
      const id = goal.suggestionKey ?? randomUUID()
      setReady([...ready, { goal: { id, title: goal.title, start: goal.start, due: goal.due, color }, tasks: toTasks(chosen) }])
    }
    return Promise.resolve(true)
  }
  const ungrouped = (chosen: TaskAssignment[]): Promise<boolean> => {
    setReady([...ready, { goal: { deliverableId: null }, tasks: toTasks(chosen) }])
    return Promise.resolve(true)
  }
  const skip = (keys: readonly string[]): Promise<void> => {
    setSkipped(new Set([...skipped, ...keys]))
    return Promise.resolve()
  }
  const apply = async () => {
    setError(null)
    setSaved(false)
    try {
      const assigned = assignedProposal(proposal, ready)
      const selection = {
        summary: selectSummary, term: selectTerm, deliverableIds: assigned.deliverableIds, commitmentIds: assigned.commitmentIds,
      }
      if (await save(acceptAgreement(partner, assigned.proposal, selection).partner)) { setSaved(true); setReady([]); onSaved?.() }
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)) }
  }
  const dismiss = onDismiss && <Button onClick={onDismiss}>{t('markReviewed')}</Button>
  const check = (label: ReactNode, checked: boolean, added: boolean, toggle: () => void) => <label className={css.reviewItem}>
    <input type="checkbox" checked={added || checked} disabled={added || busy} onChange={toggle} />
    <span>{label}{added && <span className={css.reviewMeta}>{t('alreadyAdded')}</span>}</span>
  </label>
  const groupLabel = (group: AgreementAssignment) => {
    const goal = 'title' in group.goal ? group.goal : existing.find(item => 'deliverableId' in group.goal && item.id === group.goal.deliverableId)
    return goal ? t('readyGroup', { title: goal.title, count: group.tasks.length }) : t('readyGroupNoGoal', { count: group.tasks.length })
  }
  const colorOfGroup = (group: AgreementAssignment) => 'title' in group.goal ? group.goal.color
    : existing.find(item => 'deliverableId' in group.goal && item.id === group.goal.deliverableId)?.color
  const hasGoalsOrTasks = proposal.deliverables.length > 0 || proposal.commitments.length > 0
  const empty = proposal.term === null && proposal.summary === null && !hasGoalsOrTasks
  return <section className={css.review} aria-label={t('reviewTitle')}>
    {!saved && <span className={css.badge}>{t('proposed')}</span>}
    <h3>{t('reviewTitle')}</h3>
    {empty ? <><p>{t('noExtractedItems')}</p>{dismiss && <div className={css.actions}>{dismiss}</div>}</> : <>
      <p>{t(helpKey)}</p>
      {proposal.term && <fieldset className={css.reviewGroup}><legend>{t('agreementTerm')}</legend>
        {check(termText(proposal.term, t), term, termAdded, () => { setTerm(!term) })}
        {termSources(proposal.term).map(item => <Source key={`${item.page}:${item.quote}`} evidence={item} t={t} />)}
      </fieldset>}
      {proposal.summary && <fieldset className={css.reviewGroup}><legend>{t('summary')}</legend>
        {check(proposal.summary.value, summary, summaryAdded, () => { setSummary(!summary) })}
        <Source evidence={proposal.summary.evidence} t={t} />
      </fieldset>}
      {hasGoalsOrTasks && <fieldset className={css.reviewGroup}><legend>{t('assignTasks')}</legend>
        <div className={css.summaryRow}>
          <span className={css.reviewMeta}>{t('suggestedCounts', { goals: goals.length, tasks: tasks.length })}</span>
          {(goals.length > 0 || tasks.length > 0) && <Button variant={assigning ? 'outline' : 'primary'} aria-expanded={assigning}
            disabled={busy} onClick={() => { setAssigning(!assigning) }}>{t('assignTasks')}</Button>}
        </div>
        {alreadyAdded > 0 && <p className={css.reviewMeta}>{t('alreadyAddedCount', { count: alreadyAdded })}</p>}
        {assigning && <>
          <p className={css.reviewMeta}>{t('assignTasksHelp')}</p>
          <AssignTasks goals={goals} tasks={tasks} existing={existing} busy={busy} t={t} assign={assign} source="agreement"
            skipGoal={key => skip([key])} addUngrouped={ungrouped}
            dismissRest={() => skip([...goals.map(goal => goal.key), ...tasks.map(task => task.key)])} />
        </>}
      </fieldset>}
      {ready.length > 0 && <fieldset className={css.reviewGroup}><legend>{t('readyToAdd')}</legend>
        <ul className={css.activityList} role="list" aria-label={t('readyToAdd')}>
          {ready.map((group, index) => <li key={index} className={css.summaryRow}>
            <span className={css.laneTag} data-color={colorOfGroup(group)}>{groupLabel(group)}</span>
            <Button disabled={busy} aria-label={t('undoReady', { title: groupLabel(group) })}
              onClick={() => { setReady(ready.filter((_, at) => at !== index)) }}>{t('undo')}</Button>
          </li>)}
        </ul>
      </fieldset>}
      {tasks.length > 0 && ready.length > 0 && <p className={css.reviewMeta}>{t('tasksNotAssigned', { count: tasks.length })}</p>}
      <div className={css.actions}>
        <Button variant="primary" disabled={busy || count === 0} onClick={() => { void apply() }}>{t(submitKey)}</Button>
        {count === 0 && dismiss}
      </div>
      {saved && <p role="status">{t('addedToDashboard')}</p>}
    </>}
    {error && <p role="alert">{error}</p>}
  </section>
}
