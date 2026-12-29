/** Validation shared by the durable-file and Remote JSON boundaries. */
import { z } from 'zod'
import {
  ANNUAL_VALUE_MAX, calendarDate, DELIVERABLE_COLORS, isCanonicalWebsite, LOGO_MEDIA_TYPES, PARTNER_GROUP_MAX,
  TEAMMATE_EMAIL, TEAMMATES_MAX, WORKING_GROUP_TEXT_MAX,
} from './domain.ts'
import type { Partnership, PartnershipId } from './domain.ts'
import { parsePortfolioV2, upgradeFromV2 } from './schema-v2.ts'

/** Current canonical portfolio format version. */
export const PORTFOLIO_VERSION = 3
const date = z.string().transform((value, ctx) => {
  try { return calendarDate(value) } catch (error) {
    ctx.addIssue({ code: 'custom', message: (error as Error).message })
    return z.NEVER
  }
})
const stage = z.enum(['prospect', 'active', 'renewal', 'closed'])
const evidence = z.object({
  documentId: z.string().min(1), version: z.number().int().positive(),
  page: z.number().int().positive(), quote: z.string().min(1),
}).strict()
/** Lowercase extension namespace accepted under `extensions`. */
export const EXTENSION_NAMESPACE = /^[a-z][a-z0-9-]{0,63}$/
const term = z.object({
  start: date.nullable(), startEvidence: evidence.nullable(), end: date.nullable(), endEvidence: evidence.nullable(),
  value: z.string().trim().min(1).max(200).nullable(), valueEvidence: evidence.nullable(),
}).strict().refine(t => t.start === null || t.end === null || t.start <= t.end, 'Term ends before it starts')
const deliverable = z.object({
  id: z.string().min(1), title: z.string().trim().min(1).max(200), start: date.nullable(), due: date.nullable(),
  color: z.enum(DELIVERABLE_COLORS), source: z.enum(['agreement', 'manual']), evidence: evidence.nullable(),
}).strict().refine(d => d.start === null || d.due === null || d.start <= d.due, 'Deliverable is due before it starts')
const meeting = z.object({
  id: z.string().min(1), date, title: z.string().trim().min(1).max(200), notes: z.string().max(20000),
  deliverableIds: z.array(z.string().min(1)), source: z.enum(['manual', 'pal']),
}).strict()
const commitment = z.object({
  id: z.string().min(1), title: z.string().trim().min(1).max(2000), owner: z.enum(['us', 'partner']), due: date.nullable(),
  completed: z.boolean(), evidence: evidence.nullable(),
  deliverableId: z.string().min(1).nullable(), meetingId: z.string().min(1).nullable(),
}).strict()
const website = z.string().refine(isCanonicalWebsite, 'Expected a canonical public https website')
const logo = z.object({
  mediaType: z.enum(LOGO_MEDIA_TYPES), sha256: z.string().regex(/^[0-9a-f]{64}$/), sourceUrl: website.nullable(),
}).strict()
const text = z.string().trim().min(1).max(WORKING_GROUP_TEXT_MAX)
const teammate = z.object({
  id: z.string().min(1), name: text, role: text.nullable(), email: text.regex(TEAMMATE_EMAIL).nullable(),
}).strict()
const workingGroup = z.object({ meets: text.nullable(), teammates: z.array(teammate).max(TEAMMATES_MAX) }).strict()
/** Longest partnership name, in characters, that the portfolio schema accepts. */
export const PARTNERSHIP_NAME_MAX = 200
/** Validated partnership context, including explicitly fictional examples. */
export const partnershipSchema = z.object({
  id: z.string().min(1).transform(value => value as PartnershipId),
  name: z.string().trim().min(1).max(PARTNERSHIP_NAME_MAX), summary: z.string().max(20000),
  website: website.nullable().default(null), logo: logo.nullable().default(null),
  group: z.string().trim().min(1).max(PARTNER_GROUP_MAX).nullable().default(null),
  workingGroup: workingGroup.nullable().default(null),
  contacts: z.array(teammate).max(TEAMMATES_MAX).default([]),
  annualValue: z.number().nonnegative().max(ANNUAL_VALUE_MAX).nullable().default(null),
  example: z.boolean(), created: date,
  summaryEvidence: evidence.nullable(),
  stageHistory: z.array(z.object({ date, stage }).strict()).min(1),
  attention: z.object({ status: z.enum(['on-track', 'needs-attention', 'at-risk', 'unknown']), reasons: z.array(z.string().min(1).max(2000)) }).strict(),
  commitments: z.array(commitment),
  term, deliverables: z.array(deliverable), meetings: z.array(meeting),
  extensions: z.record(z.string().regex(EXTENSION_NAMESPACE), z.json()),
}).strict().superRefine((p, ctx) => {
  const issue = (path: (string | number)[], message: string) => { ctx.addIssue({ code: 'custom', path, message }) }
  if (!p.stageHistory.every(change => change.date >= p.created)) issue(['stageHistory'], 'Stage history predates partnership')
  if (p.attention.status !== 'unknown' && p.attention.reasons.length === 0) issue(['attention'], 'An assessment requires a reason')
  const seen = (ids: readonly string[], field: string, message: string) => {
    const known = new Set<string>()
    ids.forEach((id, i) => { if (known.has(id)) issue([field, i, 'id'], message); known.add(id) })
    return known
  }
  seen(p.commitments.map(item => item.id), 'commitments', 'Duplicate commitment')
  if (p.workingGroup) {
    const teammates = new Set<string>()
    p.workingGroup.teammates.forEach((item, i) => {
      if (teammates.has(item.id)) issue(['workingGroup', 'teammates', i, 'id'], 'Duplicate teammate')
      teammates.add(item.id)
    })
  }
  seen(p.contacts.map(item => item.id), 'contacts', 'Duplicate contact')
  const deliverables = seen(p.deliverables.map(item => item.id), 'deliverables', 'Duplicate deliverable')
  const meetings = seen(p.meetings.map(item => item.id), 'meetings', 'Duplicate meeting')
  p.commitments.forEach((item, i) => {
    if (item.deliverableId !== null && !deliverables.has(item.deliverableId)) issue(['commitments', i, 'deliverableId'], 'Unknown deliverable')
    if (item.meetingId !== null && !meetings.has(item.meetingId)) issue(['commitments', i, 'meetingId'], 'Unknown meeting')
  })
  p.meetings.forEach((item, i) => {
    item.deliverableIds.forEach((id, j) => {
      if (!deliverables.has(id)) issue(['meetings', i, 'deliverableIds', j], 'Unknown deliverable')
    })
  })
})
const partner = partnershipSchema.refine(p => !p.example, 'Examples cannot enter real storage')

/** Durable portfolio data; examples never enter this document. */
export interface PortfolioDocument {
  version: 3
  revision: number
  partners: Partnership[]
  view: DashboardView
  dashboardVersions: DashboardVersion[]
  partnerDashboards: Record<string, { view: DashboardView; versions: DashboardVersion[] }>
}

/** Supported primary metric focuses for the Portfolio dashboard. */
export const PORTFOLIO_FOCUSES = ['size', 'revenue', 'engagement', 'leads'] as const

/** One Portfolio dashboard focus priority. */
export type PortfolioFocus = typeof PORTFOLIO_FOCUSES[number]

/** Safe widget configuration generated by prompts or direct controls. */
export interface DashboardView {
  /** Primary metric focus shown on the Portfolio dashboard. */
  portfolioFocus: PortfolioFocus
  group: 'stage' | 'attention'
  growth: boolean
  health: boolean
  touchpointDays: number | null
  summary: boolean
  commitments: boolean
  /** Initial timeline zoom. */
  timelineZoom: 'term' | 'quarter' | 'month'
  /** Whether the timeline shows the Meetings row. */
  meetingsRow: boolean
  /** Whether lanes whose tasks are all done stay in place or collapse into one "Completed" toggle. */
  completedDeliverables: 'shown' | 'collapsed'
  /** Days after today whose open tasks Coming up lists first. */
  comingUpDays: 7 | 14 | 30
  /** Whose tasks Coming up lists. */
  comingUpOwner: 'all' | 'us' | 'partner'
  /** Whether Recent meetings is shown. */
  recentMeetings: boolean
  /** Meetings Recent meetings lists. */
  recentMeetingsCount: 3 | 5
  /** Order of timeline lanes. */
  laneOrder: 'agreement' | 'due' | 'behind'
}
/** Reversible accepted dashboard configuration. */
export interface DashboardVersion { id: string; name: string; createdAt: string; prompt: string; view: DashboardView }

/** The partner-only layout keys: those a portfolio-scope proposal cannot change and a partner-scope proposal may omit. */
export const PARTNER_LAYOUT_KEYS = [
  'timelineZoom', 'meetingsRow', 'completedDeliverables', 'comingUpDays', 'comingUpOwner', 'recentMeetings',
  'recentMeetingsCount', 'laneOrder',
] as const satisfies readonly (keyof DashboardView)[]

/** Validation of the complete model-proposed and durable layout. */
export const dashboardView = z.object({
  portfolioFocus: z.enum(PORTFOLIO_FOCUSES).default('size'),
  group: z.enum(['stage', 'attention']), growth: z.boolean(), health: z.boolean(), touchpointDays: z.number().int().min(7).max(365).nullable(), summary: z.boolean(), commitments: z.boolean(),
  timelineZoom: z.enum(['term', 'quarter', 'month']).default('term'),
  meetingsRow: z.boolean().default(true),
  completedDeliverables: z.enum(['shown', 'collapsed']).default('shown'),
  comingUpDays: z.union([z.literal(7), z.literal(14), z.literal(30)]).default(14),
  comingUpOwner: z.enum(['all', 'us', 'partner']).default('all'),
  recentMeetings: z.boolean().default(true),
  recentMeetingsCount: z.union([z.literal(3), z.literal(5)]).default(3),
  laneOrder: z.enum(['agreement', 'due', 'behind']).default('agreement'),
}).strict()
const dashboardVersion = z.object({
  id: z.string().min(1), name: z.string().min(1).max(120), createdAt: z.iso.datetime(),
  prompt: z.string().max(2000), view: dashboardView,
}).strict()

const documentSchema = z.object({
  version: z.literal(PORTFOLIO_VERSION), revision: z.number().int().nonnegative(), partners: z.array(partner),
  view: dashboardView, dashboardVersions: z.array(dashboardVersion).max(50),
  partnerDashboards: z.record(z.string(), z.object({ view: dashboardView, versions: z.array(dashboardVersion).max(50) }).strict()),
}).strict().refine(doc => new Set(doc.partners.map(p => p.id)).size === doc.partners.length, 'Duplicate partnership')

/** Read the stored format version without validating records.
 * @param json - Complete portfolio JSON.
 * @returns Integer `version` field; a missing or non-integer version throws.
 */
export function portfolioVersion(json: string): number {
  return z.object({ version: z.number().int() }).parse(JSON.parse(json)).version
}

/** Read the stored revision without validating records.
 * @param json - Complete portfolio JSON of any stored version.
 * @returns Non-negative integer `revision` field; a missing or invalid revision throws.
 */
export function portfolioRevision(json: string): number {
  return z.object({ revision: z.number().int().nonnegative() }).parse(JSON.parse(json)).revision
}

/** Decode persisted or remotely supplied JSON, upgrading a stored version 2 document in memory.
 * @param json - Complete versioned portfolio document.
 * @returns Validated version 3 records; other versions and malformed records throw.
 */
export function parsePortfolio(json: string): PortfolioDocument {
  const value: unknown = JSON.parse(json)
  return documentSchema.parse(portfolioVersion(json) === 2 ? upgradeFromV2(parsePortfolioV2(value)) : value)
}

/** Initial real portfolio, without synthetic records or historical data.
 * @returns Fresh empty document.
 */
export function emptyPortfolio(): PortfolioDocument {
  return { version: PORTFOLIO_VERSION, revision: 0, partners: [], view: defaultDashboard(), dashboardVersions: [], partnerDashboards: {} }
}

/** Return the curated initial layout.
 * @returns A fresh layout shared by portfolio and partner dashboards.
 */
export function defaultDashboard(): DashboardView {
  return {
    portfolioFocus: 'size',
    group: 'stage', growth: true, health: true, touchpointDays: null, summary: true, commitments: true,
    timelineZoom: 'term', meetingsRow: true, completedDeliverables: 'shown', comingUpDays: 14, comingUpOwner: 'all',
    recentMeetings: true, recentMeetingsCount: 3, laneOrder: 'agreement',
  }
}
