/** Summaries and suggested action items drawn from Partnerds Pal meeting transcripts. */
import { z } from 'zod'
import { calendarDate } from './domain.ts'
import type { CalendarDate } from './domain.ts'

/** Model instruction for one transcript summary; the transcript itself travels as untrusted evidence. */
const MEETING_SUMMARY_PROMPT = 'Summarize the supplied meeting transcript for this partnership. Set answer to this JSON object itself, not to a string holding it, so the reply is {"answer":{…},"dashboard":null}: {"summary":string,"goals":[{"title":string,"start":"YYYY-MM-DD"|null,"due":"YYYY-MM-DD"|null,"quote":string}],"actionItems":[{"title":string,"owner":"us"|"partner"|null,"due":"YYYY-MM-DD"|null,"goal":string|null,"quote":string}]}. The summary is plain text without markdown headings, at most 2,000 characters: one sentence on what the meeting was about, then lines starting "Discussed:", "Decisions:", and "Follow-ups:", each followed by short "- " items, with "None stated." under a heading with nothing to report. Goals are the larger-picture partnership outcomes the call points toward and that are not in the existing list below, such as growing a co-branded campaign, renewing or expanding the partnership, running a joint event, or reaching a shared audience: at most 3, each a short outcome title of at most 200 characters, start and due following the date rules below, and the transcript line that best shows it; return [] when the call points to none, and never repeat an existing goal. Action items are every possible task the call mentions: anything someone agreed to, offered, asked for, suggested, or raised as an idea or option, including small or logistical ones, ones that fit no goal, ones nobody has committed to yet, steps offered for when the partnership goes ahead (such as "if you want to move forward, send us your logo" or "submit an application and I will approve it"), and fallback plans (such as "if we cannot meet next week, we will book a meeting in January"). Never judge which tasks matter, and never leave one out because it seems minor, unlikely, or less important: the user reviews every one and decides what is relevant, so completeness matters more than brevity here, whatever else asks for a concise answer. List each step once: keep separate jobs as separate items, merge every mention of the same step into one item (questions one person will take to the same people are one item that names each question), and list each point under Follow-ups as an action item too. At most 60, each a short imperative title of at most 200 characters. Owner is us when the Partnerds user ("You") or their own organization takes it on, partner when the partner named below does, and null when unclear. Write each title from the side of the Partnerds user: "we" or "our" for the organization of the user and the name of the partner for the partner, never "you", "your", "I", or "my", so "I will check with my team" becomes "Check with our team". Due follows the date rules below. Every action item names the goal it moves forward: the exact title of an existing goal when one fits, otherwise the exact title of one of the new goals you return; group action items under as few goals as fit, and use null only when an item is pure logistics with no partnership outcome. Quote is the transcript line the item comes from. Use only what the transcript says. Dashboard must be null.'

/** Weekday names in `Date.getUTCDay` order. */
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

/** Names for the call's week and the four weeks after it, as the calendar in the summary instruction labels them. */
const WEEK_NAMES = ['Call week', 'Next week', '2 weeks out', '3 weeks out', '4 weeks out'] as const

/** Lay out the call's week and the four weeks after it, Monday to Sunday, so a model can turn "Friday" or "next week" into a date
 * by lookup instead of weekday arithmetic.
 * @param callDate - Day the call took place.
 * @returns One line per week, such as `Next week: Mon 2026-10-26, …, Sun 2026-11-01`; the call week starts on the call date.
 */
export function callCalendar(callDate: CalendarDate): string {
  const start = new Date(`${callDate}T00:00:00.000Z`)
  const monday = start.getTime() - ((start.getUTCDay() + 6) % 7) * 86_400_000
  return WEEK_NAMES.map((name, week) => {
    const days = Array.from({ length: 7 }, (_, offset) => new Date(monday + (week * 7 + offset) * 86_400_000))
      .filter(day => day >= start)
      .map(day => `${WEEKDAYS[day.getUTCDay()]} ${day.toISOString().slice(0, 10)}`)
    return `${name}: ${days.join(', ')}`
  }).join('. ')
}

/** What the summary instruction says about the call and the partnership it belongs to. */
export interface SummaryContext {
  /** Partnership name; everyone from it is Their team. */
  partner: string
  /** Day the call took place, which relative dates in the transcript count from. */
  callDate: CalendarDate
  /** Titles of the partnership's existing deliverables, which action items may name. */
  goals: readonly string[]
  /** Titles of tasks already linked to this meeting, which the model is told not to suggest again. */
  tasks: readonly string[]
}

/** Build the summary instruction for one meeting. The app shows deliverables as goals, so the model is asked for goals.
 * @param context - The partner's name, the call date, the partnership's goals, and the meeting's tasks.
 * @returns The instruction with the date rules, a five-week calendar from the call, who the partner is, and the meeting's tasks,
 *   ending with the existing goal titles as a JSON array.
 */
export function meetingSummaryPrompt({ partner, callDate, goals, tasks }: SummaryContext): string {
  const weekday = WEEKDAYS[new Date(`${callDate}T00:00:00.000Z`).getUTCDay()]
  const dateRules = `The call took place on ${weekday} ${callDate}. Date rules: give a YYYY-MM-DD date when the transcript states`
    + ' one or names a day or week relative to the call, looked up in the calendar below: "Friday" or "by Monday" is the first such'
    + ' day after the call, "next week" alone is the Friday of next week, "midweek" is Wednesday, "end of the month" is the'
    + ' month\'s last day, and with two options such as "Friday or Monday" use the later one. A vague time such as "soon",'
    + ' "later", or a month with no day stays null, and no date is earlier than the call.'
  const sides = `The partner is ${JSON.stringify(partner)}: everyone speaking for it is Their team, and the Partnerds user and their`
    + ' organization are Our team.'
  const known = `Tasks this meeting already has: ${JSON.stringify(tasks)}. Do not repeat these, even reworded; a different step on the`
    + ' same topic is still a new action item.'
  return `${MEETING_SUMMARY_PROMPT} ${dateRules} Calendar: ${callCalendar(callDate)}. ${sides} ${known} Existing goals: ${JSON.stringify(goals)}`
}

/** Read an array the model returned under either of two keys.
 * @returns The array under `key`, else under `legacy`, else empty. */
function listAt(parsed: object, key: string, legacy: string): unknown[] {
  const value = (parsed as Record<string, unknown>)[key] ?? (parsed as Record<string, unknown>)[legacy]
  return Array.isArray(value) ? value : []
}

/** Heading of the summary block that `withSummary` places at the start of meeting notes. */
export const SUMMARY_HEADING = 'AI summary'

/** First line Partnerds Pal writes in the notes of a meeting it logged. */
const PAL_NOTES_START = 'Recorded with Partnerds Pal'

/** Longest suggested action item title, so a suggestion reads as one task row. */
export const ACTION_ITEM_TITLE_MAX = 200

/** Most action items kept from one summary. */
const ACTION_ITEMS_MAX = 60

/** Most new deliverables kept from one summary. */
const DELIVERABLES_MAX = 3

/** A new deliverable the model found in a transcript, before anyone reviews it. */
export interface DeliverableDraft { title: string; start: CalendarDate | null; due: CalendarDate | null; quote: string | null }

/** Suggested new deliverable and what the user did with it; `deliverableId` is the deliverable created when it was added. */
export interface DeliverableSuggestion extends DeliverableDraft {
  id: string
  status: 'pending' | 'added' | 'dismissed'
  deliverableId: string | null
}

/** A follow-up the model found in a transcript, before anyone reviews it; `deliverable` is the deliverable title the model named. */
export interface ActionItemDraft {
  title: string
  owner: 'us' | 'partner' | null
  due: CalendarDate | null
  deliverable: string | null
  quote: string | null
}

/** Suggested action item and what the user did with it. `deliverableId` is the existing deliverable the model linked it to;
 * `suggestedDeliverableId` is the suggested new deliverable from the same summary that it works toward; `goalTitle` is the goal the
 * model named when it matched neither, offered as the name of a new goal. At most one of the three is set. */
export interface ActionItem extends Omit<ActionItemDraft, 'deliverable'> {
  id: string
  deliverableId: string | null
  suggestedDeliverableId: string | null
  goalTitle: string | null
  status: 'pending' | 'added' | 'dismissed'
}

const draftDeliverable = z.object({
  title: z.string().trim().min(1).max(ACTION_ITEM_TITLE_MAX),
  start: z.string().nullable().catch(null),
  due: z.string().nullable().catch(null),
  quote: z.string().trim().max(500).nullable().catch(null),
})

const draftItem = z.object({
  title: z.string().trim().min(1).transform(title => title.slice(0, ACTION_ITEM_TITLE_MAX)),
  owner: z.enum(['us', 'partner']).nullable().catch(null),
  due: z.string().nullable().catch(null),
  deliverable: z.string().trim().min(1).nullable().catch(null),
  quote: z.string().trim().max(500).nullable().catch(null),
})

/** Read the transcript file name Partnerds Pal recorded in a meeting's notes.
 * @param notes - Meeting notes.
 * @returns The plain `.txt` file name from the `Transcript:` line, or null when there is none or it names a path.
 */
export function transcriptFileName(notes: string): string | null {
  const name = /^Transcript: (.+)$/m.exec(notes)?.[1]?.trim()
  if (name === undefined || !name.endsWith('.txt') || name.startsWith('.') || /[\\/]/.test(name)) return null
  return name
}

/** Whether meeting notes already start with a summary block.
 * @param notes - Meeting notes.
 * @returns True when the notes begin with the summary heading, or with the `Summary` heading earlier builds wrote.
 */
export function hasSummary(notes: string): boolean {
  return notes.startsWith(SUMMARY_HEADING + '\n') || notes.startsWith('Summary\n')
}

/** Put a summary at the start of meeting notes, replacing the summary an earlier call added.
 * @param notes - Current meeting notes.
 * @param summary - New summary text.
 * @returns Notes that start with the summary block; an earlier block is recognised only when Pal's own lines follow it.
 */
export function withSummary(notes: string, summary: string): string {
  const previous = hasSummary(notes) ? notes.indexOf('\n' + PAL_NOTES_START) : -1
  const rest = previous === -1 ? notes : notes.slice(previous + 1)
  return `${SUMMARY_HEADING}\n${summary.trim()}\n\n${rest}`
}

/** Read a model's summary answer.
 * @param answer - The answer string: the requested JSON object, or plain summary text when the model ignored the format.
 * @param context - The call date, before which a due date is a model mistake and becomes null; the titles of tasks the meeting
 *   already has, which count as covering a Follow-ups point; and the partner's name, which marks a point the partner owns.
 * @returns The trimmed summary, up to three new deliverables with distinct titles, and up to 60 action items, including any
 *   Follow-ups point no returned item or existing task covers. Entries with an empty title are dropped, action item titles are cut to 200
 *   characters, and an overlong deliverable title drops that deliverable. An owner, date, deliverable, or quote that does not fit
 *   becomes null, and a deliverable start after its due date keeps only the due date.
 */
export function parseSummaryAnswer(
  answer: string,
  { callDate = null, tasks = [], partner = '' }: { callDate?: CalendarDate | null; tasks?: readonly string[]; partner?: string } = {},
): { summary: string; deliverables: DeliverableDraft[]; actionItems: ActionItemDraft[] } {
  const dueFrom = (value: string | null): CalendarDate | null => {
    const due = dateOrNull(value)
    return due !== null && callDate !== null && due < callDate ? null : due
  }
  let parsed: unknown
  try { parsed = JSON.parse(answer) } catch { parsed = null } // Plain text is a summary without action items.
  if (typeof parsed !== 'object' || parsed === null || !('summary' in parsed) || typeof parsed.summary !== 'string') {
    return { summary: answer.trim(), deliverables: [], actionItems: [] }
  }
  const proposed = listAt(parsed, 'goals', 'deliverables')
  const deliverables: DeliverableDraft[] = []
  for (const raw of proposed) {
    const entry = draftDeliverable.safeParse(raw)
    if (!entry.success || deliverables.some(item => sameTitle(item.title, entry.data.title))) continue
    const start = dateOrNull(entry.data.start)
    const due = dueFrom(entry.data.due)
    const ordered = start !== null && due !== null && start > due ? null : start
    deliverables.push({ title: entry.data.title, start: ordered, due, quote: entry.data.quote || null })
  }
  const items = 'actionItems' in parsed && Array.isArray(parsed.actionItems) ? parsed.actionItems as unknown[] : []
  const actionItems = items.flatMap((raw): ActionItemDraft[] => {
    const named = typeof raw === 'object' && raw !== null && 'goal' in raw ? { ...raw, deliverable: raw.goal } : raw
    const item = draftItem.safeParse(named)
    if (!item.success) return []
    return [{
      title: item.data.title, owner: item.data.owner, due: dueFrom(item.data.due), deliverable: item.data.deliverable,
      quote: item.data.quote || null,
    }]
  })
  const summary = parsed.summary.trim()
  return {
    summary, deliverables: deliverables.slice(0, DELIVERABLES_MAX),
    actionItems: [...actionItems, ...missedFollowUps(summary, [...actionItems.map(item => item.title), ...tasks], partner)]
      .slice(0, ACTION_ITEMS_MAX),
  }
}

/** Words that do not tell one step from another: joining words, pronouns, and times. */
const FILLER_WORDS = new Set([
  'the', 'and', 'for', 'with', 'about', 'will', 'its', 'their', 'our', 'your', 'you', 'them', 'they', 'what', 'that', 'this', 'are',
  'was', 'can', 'from', 'into', 'around', 'whether', 'would', 'could', 'should', 'has', 'have', 'any', 'all', 'also', 'then', 'than',
  'next', 'week', 'weeks', 'midweek', 'today', 'tomorrow', 'month', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday',
  'saturday', 'sunday',
])

/** The words of a text that name its step, leaving out filler and the given words (the partner's name). */
function contentWords(text: string, ignore: ReadonlySet<string>): Set<string> {
  return new Set([...words(text)].filter(word => !FILLER_WORDS.has(word) && !ignore.has(word)))
}

/** Who a Follow-ups point names as doing it, from its first word: the partner's name or they for partner, we, you, or I for us. */
function ownerFromSubject(text: string, partner: string): 'us' | 'partner' | null {
  const lower = text.toLowerCase()
  const name = partner.trim().toLowerCase()
  if ((name !== '' && lower.startsWith(name)) || /^(they|them)\b/.test(lower)) return 'partner'
  return /^(we|you|i)\b/.test(lower) ? 'us' : null
}

/** Follow-ups points that no action item or existing task covers, turned into action items so no agreed next step is lost.
 * A point is covered when it shares at least three step words with a title, or at least half the step words of the point or of the
 * title; filler words and the partner's name do not count. A `You:` or `Them:` prefix sets the owner to us or partner, and so does
 * a point that starts with the partner's name, they, we, you, or I.
 * @param summary - Summary text in the summary prompt's layout.
 * @param covering - Titles of the action items the model returned and of the tasks the meeting already has.
 * @param partner - Partnership name.
 * @returns One action item per uncovered point, with no date, goal, or quote.
 */
function missedFollowUps(summary: string, covering: readonly string[], partner: string): ActionItemDraft[] {
  const points = summaryParts(summary).sections.find(section => section.heading === 'Follow-ups')?.items ?? []
  const ignore = words(partner)
  const titles = covering.map(title => contentWords(title, ignore))
  return points.flatMap((point): ActionItemDraft[] => {
    const speaker = /^(you|them)\s*:\s*/i.exec(point)
    const text = point.slice(speaker?.[0].length ?? 0).trim()
    const wanted = contentWords(text, ignore)
    if (wanted.size === 0) return []
    const covered = titles.some((title) => {
      let shared = 0
      for (const word of wanted) if (title.has(word)) shared += 1
      return shared >= 3 || shared * 2 >= wanted.size || (title.size > 0 && shared * 2 >= title.size)
    })
    if (covered) return []
    const owner = speaker === null ? ownerFromSubject(text, partner) : speaker[1]?.toLowerCase() === 'you' ? 'us' : 'partner'
    return [{ title: text.slice(0, ACTION_ITEM_TITLE_MAX), owner, due: null, deliverable: null, quote: null }]
  })
}

/** Whether two titles name the same deliverable or task, ignoring case and surrounding spaces. */
export function sameTitle(a: string, b: string): boolean { return a.trim().toLowerCase() === b.trim().toLowerCase() }

function dateOrNull(value: string | null): CalendarDate | null {
  if (value === null) return null
  try { return calendarDate(value) } catch { return null } // A model-written date that is not a real calendar day is dropped.
}

/** One transcript line shown around a suggested action item. */
export interface ContextLine { text: string; match: boolean }

/** Words of at least three letters or digits, lowercased, used to match a quote to a transcript line. */
function words(text: string): Set<string> {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []))
}

/** Find the transcript line a quote came from and the lines around it.
 * @param transcript - Full transcript text, one spoken line per text line.
 * @param quote - The quote the model gave; it may differ slightly from the transcript.
 * @param around - Lines kept before and after the matching line.
 * @returns The window of non-empty lines with the best match marked, or an empty list when no line shares a word with the quote.
 *   The best match shares the most words with the quote; ties keep the earliest line.
 */
export function transcriptContext(transcript: string, quote: string, around: number): ContextLine[] {
  const lines = transcript.split('\n').map(line => line.trim()).filter(line => line !== '')
  const wanted = words(quote)
  let best = -1
  let bestScore = 0
  lines.forEach((line, index) => {
    let score = 0
    for (const word of words(line)) if (wanted.has(word)) score += 1
    if (score > bestScore) { best = index; bestScore = score }
  })
  if (best === -1) return []
  return lines.slice(Math.max(0, best - around), best + around + 1)
    .map((text, offset) => ({ text, match: Math.max(0, best - around) + offset === best }))
}

/** Find the deliverable a model-named title refers to.
 * @param deliverables - The partnership's deliverables.
 * @param title - Title the model gave, or null.
 * @returns The id of the deliverable whose title matches ignoring case and surrounding spaces, or null.
 */
export function deliverableIdFor(deliverables: readonly { id: string; title: string }[], title: string | null): string | null {
  if (title === null) return null
  return deliverables.find(item => sameTitle(item.title, title))?.id ?? null
}

/** Keep the decisions the user already made when a meeting is summarized again.
 * @param fresh - Suggestions from the new summary, all pending.
 * @param previous - The meeting's earlier suggestions, or null.
 * @returns `fresh` with each action item and deliverable whose title matches an earlier one the user added or dismissed taking that
 *   earlier status, and an added deliverable keeping the deliverable it created.
 */
export function keepDecisions<T extends { deliverables: DeliverableSuggestion[]; actionItems: ActionItem[] }>(
  fresh: T, previous: { deliverables: readonly DeliverableSuggestion[]; actionItems: readonly ActionItem[] } | null,
): T {
  if (previous === null) return fresh
  const decided = <E extends { title: string; status: string }>(earlier: readonly E[], title: string) =>
    earlier.find(entry => entry.status !== 'pending' && sameTitle(entry.title, title))
  return {
    ...fresh,
    deliverables: fresh.deliverables.map((item) => {
      const earlier = decided(previous.deliverables, item.title)
      return earlier ? { ...item, status: earlier.status, deliverableId: earlier.deliverableId } : item
    }),
    actionItems: fresh.actionItems.map((item) => {
      const earlier = decided(previous.actionItems, item.title)
      return earlier ? { ...item, status: earlier.status } : item
    }),
  }
}

/** Turn a summary's drafts into stored suggestions linked to existing deliverables and to each other.
 * @param existing - The partnership's deliverables.
 * @param drafts - Parsed new deliverables and action items.
 * @param newId - Generates each suggestion id.
 * @returns Suggested deliverables that do not repeat an existing one, and every action item linked to the existing or suggested
 *   deliverable its title names, or keeping an unmatched goal name as `goalTitle`, all pending.
 */
export function suggestionsFrom(
  existing: readonly { id: string; title: string }[],
  drafts: { deliverables: readonly DeliverableDraft[]; actionItems: readonly ActionItemDraft[] },
  newId: () => string,
): { deliverables: DeliverableSuggestion[]; actionItems: ActionItem[] } {
  const candidates = drafts.deliverables.filter(item => deliverableIdFor(existing, item.title) === null)
    .map(item => ({ ...item, id: newId(), status: 'pending' as const, deliverableId: null }))
  const actionItems = drafts.actionItems.map(({ deliverable, ...item }) => {
    const deliverableId = deliverableIdFor(existing, deliverable)
    const suggested = deliverableId === null ? deliverableIdFor(candidates, deliverable) : null
    const goalTitle = deliverableId === null && suggested === null ? deliverable : null
    return { ...item, id: newId(), status: 'pending' as const, deliverableId, suggestedDeliverableId: suggested, goalTitle }
  })
  return { deliverables: candidates, actionItems }
}

/** Headings the summary prompt asks for, in order. */
export const SUMMARY_SECTIONS = ['Discussed', 'Decisions', 'Follow-ups'] as const

/** A summary split for display: the opening sentence and each heading's points. */
export interface SummaryParts { overview: string; sections: { heading: typeof SUMMARY_SECTIONS[number]; items: string[] }[] }

/** Split a summary written to the summary prompt's layout into its overview and headed points.
 * @param text - Summary text: an opening sentence, then `Discussed:`, `Decisions:`, and `Follow-ups:` lines with `- ` points.
 * @returns The overview, then each heading with its points in order; "None stated." points and headings left empty are dropped.
 *   Text outside that layout stays in the overview, so a plain summary still shows in full.
 */
export function summaryParts(text: string): SummaryParts {
  const overview: string[] = []
  const sections: SummaryParts['sections'] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '') continue
    const heading = SUMMARY_SECTIONS.find(name => line.toLowerCase().startsWith(name.toLowerCase() + ':'))
    if (heading !== undefined) {
      sections.push({ heading, items: [] })
      const rest = line.slice(heading.length + 1).trim()
      if (rest !== '') sections.at(-1)?.items.push(rest.replace(/^-\s*/, ''))
      continue
    }
    const current = sections.at(-1)
    if (current) current.items.push(line.replace(/^-\s*/, ''))
    else overview.push(line)
  }
  return {
    overview: overview.join(' '),
    sections: sections.map(section => ({ ...section, items: section.items.filter(item => !/^none stated\.?$/i.test(item)) }))
      .filter(section => section.items.length > 0),
  }
}
