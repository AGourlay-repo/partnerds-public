/** Fictional sample portfolio; never automatically merged into user records. */
import { calendarDate, createPartnership, emptyTerm } from './domain.ts'
import type { AgreementProposal, Commitment, DeliverableColor, Partnership, PartnershipId, Stage } from './domain.ts'

/** Timeline content for one example partner; keys become `example:<partner>-<key>` identifiers. */
interface ExampleContent {
  /** Term start, end, and value as written. */
  term: [start: string, end: string, value: string]
  /** Optional structured yearly dollar amount; omitted/null on one active partner so missing-value coverage is visible. */
  annualValue: number | null
  /** Deliverable key, title, start (null when open), due, color. */
  deliverables: [key: string, title: string, start: string | null, due: string, color: DeliverableColor][]
  /** Meeting key, date, title, notes, keys of the deliverables discussed. */
  meetings: [key: string, date: string, title: string, notes: string, deliverableKeys: string[]][]
  /** Task key, title, owner, due, completed, deliverable key, originating meeting key (null when none). */
  tasks: [
    key: string, title: string, owner: Commitment['owner'], due: string, completed: boolean,
    deliverableKey: string, meetingKey: string | null,
  ][]
}

/** Example content by partner key; a partner absent here keeps an empty timeline. */
const exampleContent: Record<string, ExampleContent> = {
  northline: {
    term: ['2026-06-15', '2027-02-25', '$25,000'],
    annualValue: 25000,
    deliverables: [
      ['product', 'Co-branded product', '2026-07-01', '2026-11-01', 'lime'],
      ['social', 'Social campaign', '2026-09-01', '2026-12-31', 'blue'],
      ['event', 'Fall event', '2026-09-15', '2026-10-24', 'peach'],
      ['impact', 'Impact report', null, '2027-01-15', 'purple'],
    ],
    meetings: [
      ['kickoff', '2026-06-20', 'Kickoff call', 'Agreed the co-branded product scope and the logo approval process.', ['product']],
      ['signed', '2026-07-15', 'Agreement signed', 'Signed the agreement; reporting is quarterly.', []],
      ['social-kickoff', '2026-09-03', 'Social campaign kickoff', 'Partner wants Reels first. We own the copy; they supply the photos.', ['social']],
      ['planning', '2026-09-24', 'Fall planning meeting', 'Planned: confirm the event run of show and the product launch date.', ['event', 'product']],
    ],
    tasks: [
      ['logo', 'Share logo usage guide', 'us', '2026-07-20', true, 'product', 'kickoff'],
      ['samples', 'Approve product samples', 'partner', '2026-08-15', true, 'product', null],
      ['order', 'Place production order', 'partner', '2026-09-10', true, 'product', null],
      ['hangtag', 'Approve hang-tag artwork proof', 'partner', '2026-09-18', false, 'product', null],
      ['brief', 'Send social campaign brief', 'us', '2026-09-05', true, 'social', null],
      ['drafts', 'Send three post drafts for review', 'us', '2026-09-22', false, 'social', 'social-kickoff'],
      ['midreport', 'Share mid-campaign results', 'us', '2026-11-15', false, 'social', null],
      ['venue', 'Book the event venue', 'us', '2026-09-08', true, 'event', null],
      ['check-in', 'Confirm the fall planning meeting', 'us', '2026-09-09', false, 'event', null],
      ['volunteers', 'Share volunteer list', 'partner', '2026-10-10', false, 'event', null],
      ['q3', 'Send Q3 impact report', 'us', '2026-10-15', false, 'impact', null],
      ['q4', 'Draft Q4 impact numbers', 'us', '2027-01-08', false, 'impact', null],
    ],
  },
  harbour: {
    term: ['2026-08-20', '2027-08-19', '$12,000'],
    annualValue: null,
    deliverables: [['signage', 'Store signage', '2026-09-01', '2026-10-31', 'teal']],
    meetings: [['update', '2026-08-28', 'Campaign update', 'Signage approved; install dates to confirm.', ['signage']]],
    tasks: [
      ['artwork', 'Send signage artwork', 'us', '2026-09-05', true, 'signage', null],
      ['install', 'Confirm install dates', 'partner', '2026-09-29', false, 'signage', 'update'],
    ],
  },
  cedar: {
    term: ['2025-10-01', '2026-09-30', '$8,000'],
    annualValue: 8000,
    deliverables: [['renewal', 'Renewal proposal', '2026-09-01', '2026-09-25', 'rose']],
    meetings: [],
    tasks: [['proposal', 'Send renewal proposal', 'us', '2026-09-20', false, 'renewal', null]],
  },
}

/** Build the agreement term, deliverables, meetings, and tasks for one example partner.
 * @param id - Partner key from the seed table, such as `northline`.
 * @returns Manually sourced records without evidence; a partner without content gets an empty timeline.
 */
function timelineFields(id: string): Pick<Partnership, 'annualValue' | 'term' | 'deliverables' | 'meetings' | 'commitments'> {
  const content = exampleContent[id]
  if (!content) return { annualValue: null, term: emptyTerm(), deliverables: [], meetings: [], commitments: [] }
  const ref = (key: string): string => 'example:' + id + '-' + key
  const [start, end, value] = content.term
  return {
    annualValue: content.annualValue,
    term: { ...emptyTerm(), start: calendarDate(start), end: calendarDate(end), value },
    deliverables: content.deliverables.map(([key, title, from, due, color]) => ({
      id: ref(key), title, start: from === null ? null : calendarDate(from), due: calendarDate(due),
      color, source: 'manual', evidence: null,
    })),
    meetings: content.meetings.map(([key, date, title, notes, deliverableKeys]) => ({
      id: ref(key), date: calendarDate(date), title, notes, deliverableIds: deliverableKeys.map(ref), source: 'manual',
    })),
    commitments: content.tasks.map(([key, title, owner, due, completed, deliverableKey, meetingKey]) => ({
      id: ref(key), title, owner, due: calendarDate(due), completed, evidence: null,
      deliverableId: ref(deliverableKey), meetingId: meetingKey === null ? null : ref(meetingKey),
    })),
  }
}

/** Produce independent fictional records for an explicit example workspace.
 * @returns Four sample partnerships with recorded stages, mixed attention, and timeline content (Fieldwork Co. stays empty),
 * then one internal working group with teammates.
 */
export function examplePortfolio(): Partnership[] {
  const seeds: [string, string, Stage, string][] = [
    ['northline', 'Northline Outdoors', 'active', '2026-06-15'],
    ['cedar', 'Cedar Coffee', 'renewal', '2026-07-10'],
    ['fieldwork', 'Fieldwork Co.', 'prospect', '2026-08-04'],
    ['harbour', 'Harbour Supply', 'active', '2026-08-20'],
  ]
  const partnerships: Partnership[] = seeds.map(([id, name, stage, date]) => ({
    ...createPartnership(('example:' + id) as PartnershipId, name, calendarDate(date)),
    example: true,
    group: id === 'cedar' ? 'Beverage' : id === 'fieldwork' ? null : 'Retail',
    stageHistory: [{ date: calendarDate(date), stage }],
    summary: id === 'northline' ? 'Building a fall activation that connects outdoor customers with community conservation.' : '',
    attention: id === 'harbour'
      ? { status: 'on-track', reasons: ['Example assessment: campaign update received and next check-in agreed.'] }
      : id === 'cedar' ? { status: 'at-risk', reasons: ['Example assessment: renewal funding is not confirmed.'] }
        : { status: 'unknown', reasons: [] },
    ...timelineFields(id),
  }))
  const team: Partnership = {
    ...createPartnership('example:sponsorship-team' as PartnershipId, 'Sponsorship Team', calendarDate('2026-07-01')),
    example: true,
    group: 'Internal',
    summary: 'Coordinates brand partnership renewals and shares prospect research across the team.',
    workingGroup: {
      meets: 'Every second Tuesday',
      teammates: [
        { id: 'example:teammate-avery', name: 'Avery Lee', role: 'Lead', email: 'avery@example.org' },
        { id: 'example:teammate-sam', name: 'Sam Patel', role: 'Marketing', email: 'sam@example.org' },
        { id: 'example:teammate-jo', name: 'Jo Martin', role: 'Finance', email: null },
      ],
    },
  }
  return [...partnerships, team]
}

/** Produce proposed facts from the fictional Northline agreement.
 * @returns Unapproved proposal; callers must ask for review before applying.
 */
export function exampleAgreement(): AgreementProposal {
  const evidence = {
    documentId: 'example:northline-agreement', version: 1, page: 1,
    quote: 'Partnerds Example Organization will deliver the activation outline by September 10, 2026.',
  }
  return {
    id: 'example:northline-proposal-v1',
    partnershipId: 'example:northline' as PartnershipId,
    summary: { value: 'Fictional fall activation partnership with Northline Outdoors.', evidence: {
      ...evidence, quote: 'Northline Outdoors and Partnerds Example Organization agree to plan a fall activation.',
    } },
    term: null,
    deliverables: [],
    commitments: [{
      id: 'example:northline-outline-v1', title: 'Deliver the activation outline', owner: 'us',
      due: calendarDate('2026-09-10'), completed: false, evidence, deliverableId: null, meetingId: null,
    }],
  }
}
