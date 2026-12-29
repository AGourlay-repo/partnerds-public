/** Partnership records and pure projections, independent of chat sessions and UI. */

/** Stable local identifier; storage and RPC adapters must validate incoming strings. */
export type PartnershipId = import('@deepseek-ai/dsh-brand').Branded<'PartnershipId'>

/** Commercial lifecycle, independent of relationship attention. */
export type Stage = 'prospect' | 'active' | 'renewal' | 'closed'

/** Evidence-based attention category; unknown is the default. */
export type Attention = 'on-track' | 'needs-attention' | 'at-risk' | 'unknown'

/** ISO calendar date without time zone conversion. */
export type CalendarDate = string & { readonly __calendarDate: unique symbol }

/** Source excerpt retained alongside an agreement-derived fact. */
export interface Evidence {
  documentId: string
  version: number
  page: number
  quote: string
}

/** JSON value stored by an extension; Partnerds validates only that it is JSON. */
export type ExtensionJsonValue =
  null | boolean | number | string | readonly ExtensionJsonValue[] | { readonly [key: string]: ExtensionJsonValue }

/** Palette keys for deliverable lanes, in assignment order. */
export const DELIVERABLE_COLORS = ['lime', 'blue', 'peach', 'purple', 'teal', 'rose'] as const

/** Stored palette key; a deliverable keeps it when other deliverables are removed. */
export type DeliverableColor = typeof DELIVERABLE_COLORS[number]

/** Agreement dates and value as written; each part is optional and may cite its source. */
export interface AgreementTerm {
  start: CalendarDate | null
  startEvidence: Evidence | null
  end: CalendarDate | null
  endEvidence: Evidence | null
  value: string | null
  valueEvidence: Evidence | null
}

/** Promised outcome shown as one timeline lane. */
export interface Deliverable {
  id: string
  title: string
  start: CalendarDate | null
  due: CalendarDate | null
  color: DeliverableColor
  source: 'agreement' | 'manual'
  evidence: Evidence | null
}

/** Held or planned meeting; a future date means planned. The `pal` source is reserved for Partnerds Pal recordings. */
export interface Meeting {
  id: string
  date: CalendarDate
  title: string
  notes: string
  deliverableIds: readonly string[]
  source: 'manual' | 'pal'
}

/** Reviewable obligation; due dates are optional when the source is ambiguous. */
export interface Commitment {
  id: string
  title: string
  owner: 'us' | 'partner'
  due: CalendarDate | null
  completed: boolean
  evidence: Evidence | null
  /** Deliverable this task belongs to, or null when unassigned. */
  deliverableId: string | null
  /** Meeting this task came from, or null. */
  meetingId: string | null
}

/** Historical stage change used to reconstruct portfolio growth. */
export interface StageChange {
  date: CalendarDate
  stage: Stage
}

/** Image formats a saved partner logo may use. */
export const LOGO_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const

/** Stored logo image format. */
export type LogoMediaType = typeof LOGO_MEDIA_TYPES[number]

/** Saved partner logo; the image file in the partnership folder must hash to `sha256`. */
export interface PartnerLogo {
  mediaType: LogoMediaType
  /** Lowercase hexadecimal SHA-256 of the saved image bytes. */
  sha256: string
  /** Public https address the image was downloaded from; null for an image the user supplied. */
  sourceUrl: string | null
}

/** Why a logo lookup or a saved logo image failed; the client shows each code as localized text. */
export const LOGO_PROBLEMS = [
  'invalid', 'not-found', 'private', 'page-missing', 'refused', 'site-error', 'timeout', 'unreachable', 'not-page',
  'redirects', 'too-large', 'unsupported', 'too-small', 'unreadable', 'disabled',
] as const

/** One logo failure code. */
export type LogoProblem = typeof LOGO_PROBLEMS[number]

/** One person: a teammate on an internal working group, or a contact at a partner. */
export interface Teammate {
  id: string
  name: string
  role: string | null
  email: string | null
}

/** Details kept only for an internal working group. */
export interface WorkingGroup {
  /** How often the group meets, in the user's words, such as "Every second Tuesday". */
  meets: string | null
  teammates: readonly Teammate[]
}

/** Longest teammate name, role, email, or meeting rhythm, in characters. */
export const WORKING_GROUP_TEXT_MAX = 200
/** Highest annual dollar amount accepted for a single partnership. */
export const ANNUAL_VALUE_MAX = 1_000_000_000
/** Most teammates one working group can list. */
export const TEAMMATES_MAX = 100
/** Loose email shape: something, an at sign, and a dotted domain, with no spaces. */
export const TEAMMATE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Domain entity whose lifetime does not depend on an AI session. */
export interface Partnership {
  id: PartnershipId
  name: string
  /** Public https website in canonical `URL.href` form, or null when unknown. */
  website: string | null
  logo: PartnerLogo | null
  /** Sidebar group chosen by the user, such as "Breweries", or null when the partner is not grouped. */
  group: string | null
  /** Set when this record is an internal working group rather than a partnership; its `summary` is the group's purpose,
   * and its stage and attention are kept but not shown or counted. */
  workingGroup: WorkingGroup | null
  /** People at the partner organization, such as its brand manager; Partnerds Pal offers them as call speakers. */
  contacts: readonly Teammate[]
  /** User-maintained yearly dollar amount for this partnership, or null when not recorded. */
  annualValue: number | null
  summary: string
  summaryEvidence: Evidence | null
  example: boolean
  created: CalendarDate
  stageHistory: readonly StageChange[]
  attention: { status: Attention; reasons: readonly string[] }
  commitments: readonly Commitment[]
  term: AgreementTerm
  deliverables: readonly Deliverable[]
  meetings: readonly Meeting[]
  /** Data owned by custom extensions, keyed by namespace; never read by paid plugins or sent to a model. */
  extensions: Readonly<Record<string, ExtensionJsonValue>>
}

/** An extraction proposal has no effect until explicitly accepted. */
export interface AgreementProposal {
  id: string
  partnershipId: PartnershipId
  /** Proposed relationship summary; evidence is null when the summary describes the whole document rather than one passage. */
  summary: { value: string; evidence: Evidence | null } | null
  /**
   * Proposed term parts; a null part leaves the partnership's current part unchanged. Null when the agreement states no start, end, or
   * value.
   */
  term: AgreementTerm | null
  deliverables: readonly Deliverable[]
  commitments: readonly Commitment[]
  /** Compact review metadata from newly processed uploads. */
  review?: {
    signed: { date: CalendarDate; evidence: Evidence } | null
    facts: readonly { text: string; evidence: Evidence }[]
    opportunities: readonly { text: string; evidence: Evidence }[]
    tasks: Readonly<Record<string, { party: 'ours' | 'partner' | 'shared'; owner: string | null; timing: string | null }>>
  }
}

/** Independent approval switches prevent blanket application of extracted facts. */
export interface AgreementSelection {
  summary: boolean
  term: boolean
  deliverableIds: readonly string[]
  commitmentIds: readonly string[]
}

/** Parse an ISO calendar date at an import or form boundary.
 * @param value - User or imported date.
 * @returns Validated date; impossible calendar dates throw.
 */
export function calendarDate(value: string): CalendarDate {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Expected YYYY-MM-DD')
  const parsed = new Date(value + 'T00:00:00.000Z')
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error('Invalid calendar date')
  }
  return value as CalendarDate
}

/** Longest stored website address, in characters. */
export const WEBSITE_MAX = 2048

/** Whether a stored website is a canonical public https address without credentials.
 * @param value - Stored or normalized website.
 * @returns True when `value` equals its own `URL.href`, uses https, names a dotted host, and has no user name or password.
 */
export function isCanonicalWebsite(value: string): boolean {
  if (value.length > WEBSITE_MAX || !URL.canParse(value)) return false
  const url = new URL(value)
  return url.href === value && url.protocol === 'https:' && url.hostname.includes('.') && !url.username && !url.password
}

/** Normalize a website typed by the user at a form boundary.
 * @param value - Entered address; a missing scheme means https.
 * @returns Canonical https address; http, other schemes, credentials, and hosts without a dot throw.
 */
export function websiteUrl(value: string): string {
  const trimmed = value.trim()
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  if (!URL.canParse(withScheme)) throw new Error('Enter a website address')
  const { href } = new URL(withScheme)
  if (!isCanonicalWebsite(href)) throw new Error('Enter a public https website address')
  return href
}

/** Term with no known dates or value.
 * @returns Fresh empty agreement term.
 */
export function emptyTerm(): AgreementTerm {
  return { start: null, startEvidence: null, end: null, endEvidence: null, value: null, valueEvidence: null }
}

/** Longest partner group name, in characters. */
export const PARTNER_GROUP_MAX = 60

/** One sidebar group; `name` is null for partners without a group. */
export interface PartnerGroup<T> { name: string | null; partners: T[] }

/** Sort partners into their groups for navigation. Names match without regard to case and keep the first spelling seen.
 * @param partners - Records in display order, which each group keeps.
 * @returns Named groups alphabetically, then the partners without a group.
 */
export function partnerGroups<T extends Pick<Partnership, 'group'>>(partners: readonly T[]): PartnerGroup<T>[] {
  const groups = new Map<string, PartnerGroup<T>>()
  const loose: T[] = []
  for (const partner of partners) {
    if (partner.group === null) { loose.push(partner); continue }
    const key = partner.group.toLocaleLowerCase()
    const group = groups.get(key) ?? { name: partner.group, partners: [] }
    group.partners.push(partner)
    groups.set(key, group)
  }
  const named = [...groups.values()].sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
  return loose.length ? [...named, { name: null, partners: loose }] : named
}

/** Parse a yearly dollar amount typed at a form boundary.
 * @param value - Entered text; blank clears the value, and leading currency markers (`$`, `CA$`, `US$`) and commas are stripped.
 * @returns Non-negative dollar amount rounded to at most two decimal places, or null when blank; invalid or negative input throws.
 */
export function parseAnnualValue(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const normalized = trimmed.replace(/^(?:(?:CA|US)\$|\$)\s*/i, '').replace(/,/g, '').trim()
  if (!/^\d+(?:\.\d{1,2})?$/.test(normalized)) throw new Error('Enter a valid non-negative dollar amount')
  const parsed = Number(normalized)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > ANNUAL_VALUE_MAX) {
    throw new Error('Enter a valid non-negative dollar amount')
  }
  return Math.round(parsed * 100) / 100
}

/** Create a manually entered record without invented history or health.
 * @param id - Caller-owned stable partnership identifier.
 * @param name - Display name entered by the user.
 * @param created - Date the record was created.
 * @returns Empty partnership with unknown attention.
 */
export function createPartnership(id: PartnershipId, name: string, created: CalendarDate): Partnership {
  if (!name.trim()) throw new Error('Partnership name is required')
  return {
    id, name: name.trim(), website: null, logo: null, group: null, workingGroup: null, contacts: [], annualValue: null, summary: '', summaryEvidence: null, example: false, created,
    stageHistory: [{ date: created, stage: 'prospect' }],
    attention: { status: 'unknown', reasons: [] }, commitments: [],
    term: emptyTerm(), deliverables: [], meetings: [], extensions: {},
  }
}

/** Resolve stage at a historical date, excluding later changes.
 * @param partner - Record with dated lifecycle history.
 * @param date - Inclusive date being inspected.
 * @returns Latest recorded stage, or null before any known stage.
 */
export function stageAt(partner: Partnership, date: CalendarDate): Stage | null {
  if (partner.created > date) return null
  let latest: StageChange | null = null
  for (const change of partner.stageHistory) {
    if (change.date <= date && (!latest || change.date >= latest.date)) latest = change
  }
  return latest?.stage ?? null
}

/** Project active relationship counts from recorded history.
 * @param partners - Records belonging to one portfolio.
 * @param dates - Ordered observation dates selected by the caller.
 * @returns Counts; renewal remains an active relationship until explicitly closed.
 */
export function portfolioGrowth(
  partners: readonly Partnership[], dates: readonly CalendarDate[],
): { date: CalendarDate; active: number }[] {
  return dates.map(date => ({ date, active: partners.filter((partner) => {
    const stage = stageAt(partner, date)
    return stage === 'active' || stage === 'renewal'
  }).length }))
}

/** Derive attention from explicit assessment and incomplete dated commitments.
 * @param partner - Partnership being assessed.
 * @param today - Caller-selected local date; due today is not overdue.
 * @returns Attention plus auditable overdue obligations, without inventing a score.
 */
export function partnershipAttention(
  partner: Partnership, today: CalendarDate,
): { status: Attention; reasons: readonly string[]; overdue: Commitment[] } {
  const overdue = partner.commitments.filter(item => !item.completed && item.due !== null && item.due < today)
  const status: Attention = partner.attention.status === 'at-risk'
    ? 'at-risk'
    : overdue.length > 0 ? 'needs-attention' : partner.attention.status
  return { status, reasons: partner.attention.reasons, overdue }
}

/** Apply only reviewed agreement proposals and preserve existing records.
 * @param partner - Intended recipient of the proposal.
 * @param proposal - Extracted facts, still separate from approved records.
 * @param selection - Explicit user selections.
 * @returns Updated record and accepted summary evidence; no input is mutated. A selected term replaces only the parts the proposal
 * states. Deliverables and tasks already on the record by ID are kept as they are. A selected task keeps its deliverable link only
 * when that deliverable is on the resulting record.
 */
export function acceptAgreement(
  partner: Partnership, proposal: AgreementProposal, selection: AgreementSelection,
): { partner: Partnership; summaryEvidence: Evidence | null } {
  if (proposal.partnershipId !== partner.id) throw new Error('Proposal belongs to a different partnership')
  if (selection.summary && !proposal.summary) throw new Error('No summary was proposed')
  if (selection.term && !proposal.term) throw new Error('No term was proposed')
  const chosen = (items: readonly { id: string }[], ids: readonly string[], message: string) => {
    const available = new Set(items.map(item => item.id))
    if (ids.some(id => !available.has(id))) throw new Error(message)
    return new Set(ids)
  }
  const deliverableIds = chosen(proposal.deliverables, selection.deliverableIds, 'Unknown proposed deliverable')
  const commitmentIds = chosen(proposal.commitments, selection.commitmentIds, 'Unknown proposed commitment')
  const term = selection.term && proposal.term ? mergeTerm(partner.term, proposal.term) : partner.term
  const existingDeliverables = new Set(partner.deliverables.map(item => item.id))
  const deliverables = [
    ...partner.deliverables,
    ...proposal.deliverables.filter(item => deliverableIds.has(item.id) && !existingDeliverables.has(item.id)),
  ]
  const linked = new Set(deliverables.map(item => item.id))
  const existing = new Set(partner.commitments.map(item => item.id))
  const additions = proposal.commitments
    .filter(item => commitmentIds.has(item.id) && !existing.has(item.id))
    .map(item => item.deliverableId === null || linked.has(item.deliverableId) ? item : { ...item, deliverableId: null })
  const summary = selection.summary ? proposal.summary : null
  return {
    partner: {
      ...partner,
      summary: summary ? summary.value : partner.summary,
      summaryEvidence: summary ? summary.evidence : partner.summaryEvidence,
      term, deliverables, commitments: [...partner.commitments, ...additions],
    },
    summaryEvidence: summary?.evidence ?? null,
  }
}

function mergeTerm(current: AgreementTerm, proposed: AgreementTerm): AgreementTerm {
  const term: AgreementTerm = {
    start: proposed.start ?? current.start, startEvidence: proposed.start ? proposed.startEvidence : current.startEvidence,
    end: proposed.end ?? current.end, endEvidence: proposed.end ? proposed.endEvidence : current.endEvidence,
    value: proposed.value ?? current.value, valueEvidence: proposed.value ? proposed.valueEvidence : current.valueEvidence,
  }
  if (term.start !== null && term.end !== null && term.end < term.start) throw new Error('The agreement term would end before it starts')
  return term
}
