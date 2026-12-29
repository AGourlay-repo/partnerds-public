/** A meeting's AI summary and the goals and tasks it suggests, assigned goal by goal with the Assign tasks form. */
import { useEffect, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { CalendarDate, Partnership } from '../domain.ts'
import { summaryParts } from '../meeting-summary.ts'
import type { ActionItem, DeliverableSuggestion, SummaryParts } from '../meeting-summary.ts'
import type { GoalTarget } from '../editing.ts'
import { AssignTasks } from './AssignTasks.tsx'
import type { GoalAssignment, GoalSuggestion, TaskAssignment, TaskSuggestion } from './AssignTasks.tsx'
import { TranscriptPeek } from './SuggestionFields.tsx'
import css from './workspace.module.css'

type Translate = PropsLocale<'partnerds'>['t']

/** A suggested task the user is adding, with the task name, owner, and due date chosen for it. */
export interface MeetingTaskPick { item: ActionItem; title: string; owner: 'us' | 'partner'; due: CalendarDate | null }

/** What the dashboard does with one meeting's suggestions. */
export interface SuggestionHandlers {
  /** Adds the goal and the picked tasks linked to the meeting in one save, then records the decisions; `suggestion` is the suggested
   * goal being added, if any. Resolves true when saved. */
  assign: (meetingId: string, goal: GoalTarget, suggestion: DeliverableSuggestion | null, picks: MeetingTaskPick[]) => Promise<boolean>
  /** Records that suggested tasks were dismissed. */
  dismiss: (meetingId: string, itemIds: string[]) => Promise<void>
  /** Records that a suggested goal was dismissed; its tasks stay as separate suggestions. */
  dismissDeliverable: (meetingId: string, suggestionId: string) => Promise<void>
  /** Reads JSON `{ transcript, lines }` around the transcript line a task came from. */
  context: (meetingId: string, itemId: string) => Promise<string>
  /** Opens the meeting's full transcript file. */
  openTranscript: (meetingId: string) => Promise<void>
}

/** One meeting's summary state, as the Host's `meetingInsights` and `summarizeMeetingNow` requests return it. */
export type MeetingInsightsState =
  | { state: 'unavailable' }
  | { state: 'none' }
  | { state: 'summarizing' }
  | { state: 'error'; error: string }
  | { state: 'ready'; summary: string; deliverables: DeliverableSuggestion[]; items: ActionItem[] }

interface MeetingInsightsProps {
  partner: Partnership
  meetingId: string
  busy: boolean
  t: Translate
  /** Reads JSON `MeetingInsightsState`. */
  load: () => Promise<string>
  /** Summarizes the meeting now and resolves with JSON `MeetingInsightsState`; `again` replaces an existing summary. */
  summarize: (again: boolean) => Promise<string>
  handlers: SuggestionHandlers
  /** Called after the summary or a suggestion changes, so the meeting list can update its counts. */
  onChanged: () => void
}

/** Prefix of a goal suggestion key made from a goal name the model gave without suggesting the goal itself. */
const NAMED = 'named:'
const nameKey = (title: string) => title.trim().toLowerCase()

/** The meeting's waiting suggestions as Assign tasks input. Suggested goals come first, then one goal per distinct goal name the model
 * gave tasks without suggesting it; a task points at its suggested goal, its existing goal, or its named goal, in that order. */
function assignInput(
  partner: Partnership, deliverables: readonly DeliverableSuggestion[], items: readonly ActionItem[], skipped: ReadonlySet<string>,
): { goals: GoalSuggestion[]; tasks: TaskSuggestion[] } {
  const goals: GoalSuggestion[] = deliverables.map(entry => ({
    key: entry.id, title: entry.title, start: entry.start, due: entry.due, quote: entry.quote,
  }))
  const named = (title: string) => goals.find(goal => nameKey(goal.title) === nameKey(title))
  for (const item of items) {
    const title = item.goalTitle?.trim() ?? ''
    const key = NAMED + nameKey(title)
    if (title === '' || skipped.has(key) || named(title)) continue
    goals.push({ key, title, start: null, due: null, quote: null })
  }
  const goalKey = (item: ActionItem): string | null => {
    const suggested = item.suggestedDeliverableId
    if (suggested !== null && deliverables.some(entry => entry.id === suggested)) return suggested
    if (item.deliverableId !== null && partner.deliverables.some(entry => entry.id === item.deliverableId)) return item.deliverableId
    return item.goalTitle === null ? null : named(item.goalTitle)?.key ?? null
  }
  const tasks = items.map(item => ({ key: item.id, title: item.title, owner: item.owner, due: item.due, goalKey: goalKey(item) }))
  return { goals, tasks }
}

/** A Pal meeting's easy-to-read summary with its suggested goals and tasks. Mounting it loads the stored summary; a meeting with no
 * summary yet, or one still being summarized, is summarized now, showing a status line until it is ready. A failed summary shows its
 * error and Try again. Waiting suggestions are counted, and Assign tasks opens the form that adds them goal by goal. Summarize again
 * reruns a finished summary, keeping decisions already made on matching suggestions.
 * @returns The summary and suggestions, or null for a meeting without a Pal transcript.
 */
export function MeetingInsights({ partner, meetingId, busy, t, load, summarize, handlers, onChanged }: MeetingInsightsProps) {
  const [insights, setInsights] = useState<MeetingInsightsState | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [working, setWorking] = useState(false)
  const [assigning, setAssigning] = useState(false)
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set())
  // The request functions and onChanged change identity on every parent render; the latest ones are read from this ref so loading
  // starts once per meeting.
  const latest = useRef({ load, summarize, onChanged })
  latest.current = { load, summarize, onChanged }
  const live = useRef(true)
  const summarizeNow = async (again = false) => {
    setInsights({ state: 'summarizing' })
    setError(null)
    try {
      const next = JSON.parse(await latest.current.summarize(again)) as MeetingInsightsState
      if (!live.current) return
      setInsights(next)
      latest.current.onChanged()
    } catch (caught) { if (live.current) setError(messageOf(caught)) }
  }
  useEffect(() => {
    live.current = true
    void (async () => {
      try {
        const first = JSON.parse(await latest.current.load()) as MeetingInsightsState
        if (!live.current) return
        if (first.state === 'none' || first.state === 'summarizing') await summarizeNow()
        else setInsights(first)
      } catch (caught) { if (live.current) setError(messageOf(caught)) }
    })()
    return () => { live.current = false }
    // summarizeNow reads only refs and state setters.
  }, [partner.id, meetingId])
  /** Runs one decision, then reloads the suggestions; resolves false when the decision failed or was not saved. */
  const act = async (run: () => Promise<boolean | void>): Promise<boolean> => {
    setWorking(true)
    setError(null)
    try {
      if (await run() === false) return false
      const next = JSON.parse(await latest.current.load()) as MeetingInsightsState
      if (live.current) setInsights(next)
      latest.current.onChanged()
      return true
    } catch (caught) {
      if (live.current) setError(messageOf(caught))
      return false
    } finally { if (live.current) setWorking(false) }
  }
  if (error !== null && insights?.state !== 'ready') {
    return <div className={css.insights}>
      <p role="alert" className={css.fieldError}>{error}</p>
      <Button onClick={() => { void summarizeNow() }}>{t('tryAgain')}</Button>
    </div>
  }
  if (insights === null) return <p className={css.summaryHint}>{t('loadingSummary')}</p>
  if (insights.state === 'unavailable') return null
  if (insights.state === 'none' || insights.state === 'summarizing') return <p role="status" className={css.summaryHint}>{t('summarizingCall')}</p>
  if (insights.state === 'error') {
    return <div className={css.insights}>
      <p role="alert" className={css.fieldError}>{t('summaryFailed', { error: insights.error })}</p>
      <Button onClick={() => { void summarizeNow() }}>{t('tryAgain')}</Button>
    </div>
  }
  const { goals, tasks } = assignInput(partner, insights.deliverables, insights.items, skipped)
  const items = new Map(insights.items.map(item => [item.id, item]))
  const picksOf = (chosen: TaskAssignment[]): MeetingTaskPick[] => chosen.flatMap((task) => {
    const item = items.get(task.key)
    return item ? [{ item, title: task.title, owner: task.owner, due: task.due }] : []
  })
  const assign = (goal: GoalAssignment, chosen: TaskAssignment[]) => act(() => {
    const suggestion = goal.kind === 'new' ? insights.deliverables.find(entry => entry.id === goal.suggestionKey) ?? null : null
    const target: GoalTarget = goal.kind === 'existing'
      ? { deliverableId: goal.deliverableId } : { title: goal.title, start: goal.start, due: goal.due }
    return handlers.assign(meetingId, target, suggestion, picksOf(chosen))
  })
  const skipGoal = async (key: string) => {
    if (key.startsWith(NAMED)) { setSkipped(new Set([...skipped, key])); return }
    await act(() => handlers.dismissDeliverable(meetingId, key))
  }
  const dismissRest = async () => {
    await act(async () => {
      for (const entry of insights.deliverables) await handlers.dismissDeliverable(meetingId, entry.id)
      if (insights.items.length > 0) await handlers.dismiss(meetingId, insights.items.map(item => item.id))
    })
  }
  const waiting = insights.deliverables.length + insights.items.length
  return <div className={css.insights}>
    <SummaryView parts={summaryParts(insights.summary)} t={t} />
    {error !== null && <p role="alert" className={css.fieldError}>{error}</p>}
    {waiting === 0 ? <p className={css.summaryHint}>{t('noSuggestions')}</p> : <>
      <div className={css.summaryRow}>
        <span className={css.summaryHint}>{t('suggestedCounts', { goals: goals.length, tasks: tasks.length })}</span>
        <Button variant={assigning ? 'outline' : 'primary'} aria-expanded={assigning} onClick={() => { setAssigning(!assigning) }}>
          {t('assignTasks')}
        </Button>
      </div>
      {assigning && <>
        <p className={css.summaryHint}>{t('assignTasksHelp')}</p>
        <AssignTasks goals={goals} tasks={tasks} existing={partner.deliverables} busy={busy || working} t={t} assign={assign}
          skipGoal={skipGoal} addUngrouped={chosen => act(() => handlers.assign(meetingId, { deliverableId: null }, null, picksOf(chosen)))}
          dismissRest={dismissRest} source="call"
          extra={key => <TranscriptPeek compact t={t} peek={{
            load: () => handlers.context(meetingId, key), open: () => handlers.openTranscript(meetingId),
            quote: items.get(key)?.quote ?? null,
          }} />} />
      </>}
    </>}
    <div className={css.summaryAgain}>
      <Button disabled={busy || working} onClick={() => { void summarizeNow(true) }}>{t('summarizeAgain')}</Button>
      <span className={css.summaryHint}>{t('summarizeAgainHint')}</span>
    </div>
  </div>
}

const SECTION_KEYS = { 'Discussed': 'summaryDiscussed', 'Decisions': 'summaryDecisions', 'Follow-ups': 'summaryFollowUps' } as const

/** The summary as an opening sentence and short headed lists. */
function SummaryView({ parts, t }: { parts: SummaryParts; t: Translate }) {
  return <div className={css.summaryView}>
    {parts.overview !== '' && <p className={css.summaryOverview}>{parts.overview}</p>}
    {parts.sections.map(section => <section key={section.heading} aria-label={t(SECTION_KEYS[section.heading])}>
      <h4>{t(SECTION_KEYS[section.heading])}</h4>
      <ul>{section.items.map((item, index) => <li key={index}>{item}</li>)}</ul>
    </section>)}
  </div>
}

const messageOf = (caught: unknown): string => caught instanceof Error ? caught.message : String(caught)
