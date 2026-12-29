/** Reviewable dashboard items proposed from one processed agreement; nothing here changes a partnership. */
import type { AgreementExtraction } from './agreement-context.ts'
import { agreementParty, agreementTermFacts, isTermItem } from './agreement-overview.ts'
import { DELIVERABLE_COLORS } from './domain.ts'
import type {
  AgreementProposal, AgreementTerm, CalendarDate, Commitment, Deliverable, DeliverableColor, Evidence, Partnership,
} from './domain.ts'

/** Longest `term.value` the partnership schema stores. */
const MAX_TERM_VALUE = 200

/** Turn validated agreement facts into a proposal for one partnership.
 * @param partner - Partnership the agreement belongs to; colours its deliverables already use are assigned last.
 * @param documentId - Stored agreement identifier. Proposed IDs derive from it and from extraction order, so approving the same
 * agreement twice adds nothing twice.
 * @param extraction - Source-validated facts from that agreement.
 * @returns Proposal whose term, deliverables, tasks, and summary each still need explicit selection. A task whose deliverable title
 * matches no proposed deliverable, ignoring case and surrounding spaces, is unassigned. An item is left out of the tasks only when
 * a proposed term date was taken from it, or when its title restates the agreement's effective or end date and its date equals the
 * proposed start or end. A compact review also omits signature metadata and duplicate tasks. Task titles are trimmed and an item
 * whose trimmed title is empty is skipped. A value is proposed trimmed, and as absent (with no evidence) when it is empty or longer
 * than 200 characters, the stored limit.
 */
export function agreementProposal(partner: Partnership, documentId: string, extraction: AgreementExtraction): AgreementProposal {
  const cite = (fact: { page: number; quote: string }): Evidence => ({ documentId, version: 1, page: fact.page, quote: fact.quote })
  const facts = agreementTermFacts(extraction)
  const value = extraction.value?.display.trim() ?? ''
  const storableValue = value !== '' && value.length <= MAX_TERM_VALUE
  const term: AgreementTerm = {
    start: facts.start?.date ?? null, startEvidence: facts.start ? cite(facts.start) : null,
    end: facts.end?.date ?? null, endEvidence: facts.end ? cite(facts.end) : null,
    value: storableValue ? value : null, valueEvidence: storableValue && extraction.value ? cite(extraction.value) : null,
  }
  const used = new Set(partner.deliverables.map(item => item.color))
  const palette = [...DELIVERABLE_COLORS.filter(color => !used.has(color)), ...DELIVERABLE_COLORS.filter(color => used.has(color))]
  const deliverables: Deliverable[] = extraction.deliverables.map((item, index) => ({
    id: `${documentId}:deliverable:${index + 1}`, title: item.title, start: item.start, due: item.due,
    // oxlint-disable-next-line typescript/no-non-null-assertion -- the palette lists every color, so the wrapped index exists
    color: palette[index % palette.length]!, source: 'agreement', evidence: cite(item),
  }))
  const key = (title: string) => title.trim().toLocaleLowerCase('en')
  const byTitle = new Map(deliverables.map(item => [key(item.title), item.id]))
  const termItems = new Set([facts.start?.item, facts.end?.item])
  const restatesTerm = (item: AgreementExtraction['items'][number]) =>
    isTermItem(item) && item.due !== null && (item.due === term.start || item.due === term.end)
  const taskDetails: Record<string, NonNullable<AgreementProposal['review']>['tasks'][string]> = {}
  const seen = new Set<string>()
  const commitments: Commitment[] = extraction.items.flatMap((item, index) => {
    if (termItems.has(item) || restatesTerm(item) || item.title.trim() === '') return []
    const id = `${documentId}:task:${index + 1}`
    const party = agreementParty(item.owner, partner.name)
    const title = item.title.trim()
    const timing = item.timing?.trim() || null
    const deliverableId = item.deliverable === null ? null : byTitle.get(key(item.deliverable)) ?? null
    if (extraction.review) {
      if (/^(?:agreement |contract )?(?:signature dates?\b|signed (?:on|by)\b|date of (?:signing|signature)\b)/i.test(title)) return []
      const duplicate = JSON.stringify([key(title), deliverableId, key(item.owner ?? ''), item.due, key(timing ?? '')])
      if (seen.has(duplicate)) return []
      seen.add(duplicate)
      taskDetails[id] = { party, owner: item.owner, timing }
    }
    return [{
      id, title, owner: party === 'partner' ? 'partner' : 'us', due: item.due, completed: false,
      evidence: cite(item), deliverableId, meetingId: null,
    }]
  })
  const summary = extraction.summary.trim()
  return {
    id: `${documentId}:proposal`, partnershipId: partner.id,
    summary: summary ? { value: summary, evidence: null } : null,
    term: term.start || term.end || term.value ? term : null,
    deliverables, commitments,
    ...(extraction.review ? { review: {
      signed: extraction.review.signed && { date: extraction.review.signed.date, evidence: cite(extraction.review.signed) },
      facts: extraction.review.facts.map(fact => ({ text: fact.text, evidence: cite(fact) })),
      opportunities: extraction.review.opportunities.map(fact => ({ text: fact.text, evidence: cite(fact) })),
      tasks: taskDetails,
    } } : {}),
  }
}

/** Remove every citation from a proposal whose facts did not come from a stored document.
 * @param proposal - Proposal built from pasted text, which has no page to cite.
 * @returns Copy whose term parts, deliverables, tasks, and summary carry no evidence.
 */
export function withoutEvidence(proposal: AgreementProposal): AgreementProposal {
  const { term, summary } = proposal
  return {
    ...proposal,
    summary: summary && { ...summary, evidence: null },
    term: term && { ...term, startEvidence: null, endEvidence: null, valueEvidence: null },
    deliverables: proposal.deliverables.map(item => ({ ...item, evidence: null })),
    commitments: proposal.commitments.map(item => ({ ...item, evidence: null })),
  }
}

/** One goal group assigned while reviewing an agreement. `goal` is a deliverable already on the record or planned in an earlier group
 * (by id), no goal (null), or a goal to add: a proposed deliverable (its id) or a new one, with the title and dates the user chose. */
export interface AgreementAssignment {
  goal:
    | { deliverableId: string | null }
    | { id: string; title: string; start: CalendarDate | null; due: CalendarDate | null; color: DeliverableColor }
  /** Proposed tasks by id, with the title, owner, and due date the user chose. */
  tasks: readonly { id: string; title: string; owner: 'us' | 'partner'; due: CalendarDate | null }[]
}

/** Apply goal groups assigned during review to a proposal, for `acceptAgreement`.
 * @param proposal - Proposal being reviewed; a task id it does not propose throws.
 * @param assignments - Groups in the order they were assigned.
 * @returns The proposal with each assigned goal and task carrying the user's edits and goal link, plus the deliverable and task ids
 *   to select. A proposed deliverable keeps its id, colour, and evidence, so approving the same agreement again adds nothing twice; a
 *   goal the user named that the agreement did not propose is added with no evidence.
 */
export function assignedProposal(
  proposal: AgreementProposal, assignments: readonly AgreementAssignment[],
): { proposal: AgreementProposal; deliverableIds: string[]; commitmentIds: string[] } {
  const deliverables: Deliverable[] = []
  const commitments = new Map<string, Commitment>()
  for (const { goal, tasks } of assignments) {
    let deliverableId: string | null
    if ('title' in goal) {
      const proposed = proposal.deliverables.find(item => item.id === goal.id)
      deliverables.push({
        ...proposed ?? { source: 'agreement', evidence: null }, id: goal.id, title: goal.title.trim(), start: goal.start, due: goal.due,
        color: proposed?.color ?? goal.color,
      })
      deliverableId = goal.id
    } else deliverableId = goal.deliverableId
    for (const task of tasks) {
      const proposed = proposal.commitments.find(item => item.id === task.id)
      if (!proposed) throw new Error('Unknown proposed commitment')
      commitments.set(task.id, { ...proposed, title: task.title.trim(), owner: task.owner, due: task.due, deliverableId })
    }
  }
  const assigned = new Set(deliverables.map(item => item.id))
  return {
    proposal: {
      ...proposal,
      deliverables: [...deliverables, ...proposal.deliverables.filter(item => !assigned.has(item.id))],
      commitments: proposal.commitments.map(item => commitments.get(item.id) ?? item),
    },
    deliverableIds: [...assigned],
    commitmentIds: [...commitments.keys()],
  }
}
