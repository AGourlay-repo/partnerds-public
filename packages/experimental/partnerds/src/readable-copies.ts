/** Pure Markdown builders for the readable copies of a partnership and its meetings. */
import type { Commitment, Evidence, Meeting, Partnership } from './domain.ts'
import { safeVaultSegment, stableIdSuffix } from './vault-storage.ts'

const NOT_RECORDED = 'Not recorded'
const NONE_RECORDED = 'None recorded.'

/** Page reference for agreement-derived facts, or an empty string when no evidence exists. */
function page(evidence: Evidence | null): string { return evidence ? ` (agreement page ${evidence.page})` : '' }

/** Checkbox line for one task with its owner and due date. */
function taskLine(task: Commitment): string {
  const owner = task.owner === 'us' ? 'Our team' : 'Partner'
  return `- [${task.completed ? 'x' : ' '}] ${task.title} (${owner}, ${task.due ? `due ${task.due}` : 'no due date'})${page(task.evidence)}`
}

/** Task checkbox list, or the none-recorded line. */
function taskList(tasks: readonly Commitment[]): string { return tasks.length ? tasks.map(taskLine).join('\n') : NONE_RECORDED }

/** Term section body: one line per part, or a single not-recorded line when the term is empty. */
function termSection(partner: Partnership): string {
  const { term, annualValue } = partner
  if (!term.start && !term.end && !term.value && annualValue === null) return `${NOT_RECORDED}.`
  const lines = [
    `- Start: ${term.start ?? NOT_RECORDED}${page(term.startEvidence)}`,
    `- End: ${term.end ?? NOT_RECORDED}${page(term.endEvidence)}`,
    `- Value: ${term.value ?? NOT_RECORDED}${page(term.valueEvidence)}`,
  ]
  if (annualValue !== null) {
    const formatted = new Intl.NumberFormat('en-US', {
      style: 'currency', currency: 'USD', maximumFractionDigits: Number.isInteger(annualValue) ? 0 : 2,
    }).format(annualValue)
    lines.push(`- Annual value: ${formatted}/year`)
  }
  return lines.join('\n')
}

/** Date line of one deliverable. */
function deliverableDates(start: string | null, due: string | null): string {
  if (start && due) return `${start} to ${due}`
  if (start) return `from ${start}`
  if (due) return `due ${due}`
  return 'not recorded'
}

/** Deliverables section body: one `###` per deliverable with its dates and linked tasks. */
function deliverablesSection(partner: Partnership): string {
  if (!partner.deliverables.length) return NONE_RECORDED
  return partner.deliverables.map((deliverable) => {
    const tasks = partner.commitments.filter(task => task.deliverableId === deliverable.id)
    const linked = tasks.length ? `- Tasks:\n${tasks.map(task => `  ${taskLine(task)}`).join('\n')}` : '- Tasks: none recorded'
    return `### ${deliverable.title}\n\n- Dates: ${deliverableDates(deliverable.start, deliverable.due)}${page(deliverable.evidence)}\n${linked}`
  }).join('\n\n')
}

/** Relative Markdown link target for a meeting file, with spaces and link punctuation encoded. */
function meetingLink(meeting: Meeting): string {
  return `Meetings/${encodeURIComponent(meetingFileName(meeting)).replace(/\(/g, '%28').replace(/\)/g, '%29')}`
}

/** Meetings section body: newest first, each linking to its file. */
function meetingsSection(partner: Partnership): string {
  if (!partner.meetings.length) return NONE_RECORDED
  const newestFirst = [...partner.meetings].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id))
  return newestFirst.map(meeting => `- ${meeting.date} [${meeting.title}](${meetingLink(meeting)})`).join('\n')
}

/** File name of one meeting copy: the date and title as a readable segment plus the stable id suffix.
 * @param meeting - Canonical meeting record.
 * @returns Markdown file name that ends with `--<12 hex>.md`.
 */
export function meetingFileName(meeting: Meeting): string {
  return `${safeVaultSegment(`${meeting.date} ${meeting.title}`, 'Meeting')}--${stableIdSuffix(meeting.id)}.md`
}

/** Build `Partnership.md` from canonical data.
 * @param partner - Canonical partnership record.
 * @returns Markdown with summary, stage, attention, term, deliverables with their tasks, unassigned tasks, and meetings.
 */
export function partnershipMarkdown(partner: Partnership): string {
  const stages = partner.stageHistory.map(change => `- ${change.date}: ${change.stage}`).join('\n')
  const loose = partner.commitments.filter(task => task.deliverableId === null)
  return [
    `# ${partner.name}`,
    `## Summary\n\n${partner.summary ? `${partner.summary}${page(partner.summaryEvidence)}` : 'No summary recorded.'}`,
    `## Stage\n\n${stages}`,
    `## Attention\n\n${partner.attention.status}: ${partner.attention.reasons.join('; ') || 'No reason recorded.'}`,
    `## Term\n\n${termSection(partner)}`,
    `## Deliverables\n\n${deliverablesSection(partner)}`,
    `## Tasks without a deliverable\n\n${taskList(loose)}`,
    `## Meetings\n\n${meetingsSection(partner)}`,
  ].join('\n\n') + '\n'
}

/** Build one meeting file from canonical data.
 * @param partner - Partnership that owns the meeting; supplies deliverable titles and tasks.
 * @param meeting - Canonical meeting record.
 * @returns Markdown with the date, deliverables discussed, notes, and tasks created from the meeting.
 */
export function meetingMarkdown(partner: Partnership, meeting: Meeting): string {
  const discussed = partner.deliverables.filter(item => meeting.deliverableIds.includes(item.id))
  const tasks = partner.commitments.filter(task => task.meetingId === meeting.id)
  return [
    `# ${meeting.title}`,
    `Date: ${meeting.date}`,
    `## Deliverables discussed\n\n${discussed.length ? discussed.map(item => `- ${item.title}`).join('\n') : NONE_RECORDED}`,
    `## Notes\n\n${meeting.notes || 'No notes recorded.'}`,
    `## Tasks from this meeting\n\n${taskList(tasks)}`,
  ].join('\n\n') + '\n'
}
