/** Frozen version 2 portfolio schema, kept only to upgrade stored version 2 documents. */
import { z } from 'zod'
import { calendarDate } from './domain.ts'
import type { PartnershipId } from './domain.ts'

/* jscpd:ignore-start -- frozen copy of the version 2 definitions in schema.ts; later schema.ts edits must not reach it */
const date = z.string().transform(value => calendarDate(value))
const stage = z.enum(['prospect', 'active', 'renewal', 'closed'])
const evidence = z.object({
  documentId: z.string().min(1), version: z.number().int().positive(),
  page: z.number().int().positive(), quote: z.string().min(1),
}).strict()
const partnershipV2 = z.object({
  id: z.string().min(1).transform(value => value as PartnershipId), name: z.string().trim().min(1).max(200), summary: z.string().max(20000),
  example: z.boolean(), created: date,
  summaryEvidence: evidence.nullable(),
  stageHistory: z.array(z.object({ date, stage }).strict()).min(1),
  attention: z.object({ status: z.enum(['on-track', 'needs-attention', 'at-risk', 'unknown']), reasons: z.array(z.string().min(1).max(2000)) }).strict(),
  commitments: z.array(z.object({ id: z.string().min(1), title: z.string().trim().min(1).max(2000), owner: z.enum(['us', 'partner']), due: date.nullable(), completed: z.boolean(), evidence: evidence.nullable() }).strict()),
}).strict().refine(p => p.stageHistory.every(change => change.date >= p.created), 'Stage history predates partnership')
  .refine(p => new Set(p.commitments.map(item => item.id)).size === p.commitments.length, 'Duplicate commitment')
  .refine(p => p.attention.status === 'unknown' || p.attention.reasons.length > 0, 'An assessment requires a reason')
const partner = partnershipV2.refine(p => !p.example, 'Examples cannot enter real storage')

const dashboardViewV2 = z.object({ group: z.enum(['stage', 'attention']), growth: z.boolean(), health: z.boolean(), touchpointDays: z.number().int().min(7).max(365).nullable(), summary: z.boolean(), commitments: z.boolean() }).strict()
const dashboardVersionV2 = z.object({
  id: z.string().min(1), name: z.string().min(1).max(120), createdAt: z.iso.datetime(),
  prompt: z.string().max(2000), view: dashboardViewV2,
}).strict()

const documentV2 = z.object({
  version: z.literal(2), revision: z.number().int().nonnegative(), partners: z.array(partner),
  view: dashboardViewV2, dashboardVersions: z.array(dashboardVersionV2).max(50),
  partnerDashboards: z.record(z.string(), z.object({ view: dashboardViewV2, versions: z.array(dashboardVersionV2).max(50) }).strict()),
}).strict().refine(doc => new Set(doc.partners.map(p => p.id)).size === doc.partners.length, 'Duplicate partnership')
/* jscpd:ignore-end */

/** Version 2 portfolio exactly as stored before agreement terms, deliverables, meetings, and extensions. */
export type PortfolioDocumentV2 = z.infer<typeof documentV2>

/** Validate a stored version 2 document without changing it.
 * @param value - Decoded JSON whose `version` is 2.
 * @returns Validated version 2 document; malformed records throw.
 */
export function parsePortfolioV2(value: unknown): PortfolioDocumentV2 {
  return documentV2.parse(value)
}

/** Adjacent version 2 to version 3 upgrade; validation of the result belongs to the caller.
 * @param document - Validated version 2 document.
 * @returns Plain version 3 object with empty terms, deliverables, meetings, extensions, and unlinked tasks.
 */
export function upgradeFromV2(document: PortfolioDocumentV2): unknown {
  return {
    ...document,
    version: 3,
    partners: document.partners.map(partner => ({
      ...partner,
      commitments: partner.commitments.map(item => ({ ...item, deliverableId: null, meetingId: null })),
      term: { start: null, startEvidence: null, end: null, endEvidence: null, value: null, valueEvidence: null },
      deliverables: [], meetings: [], extensions: {},
    })),
  }
}
