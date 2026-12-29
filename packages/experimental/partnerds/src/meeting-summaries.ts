/** Host-side records of each Partnerds Pal meeting summary and the action items it suggested. */
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import { calendarDate } from './domain.ts'
import type { ActionItem, DeliverableSuggestion } from './meeting-summary.ts'
import { assertSafeVaultPath, stableIdSuffix, writePrivateJson } from './vault-storage.ts'
import type { VaultPaths } from './vault-storage.ts'

const actionItem = z.object({
  id: z.string().min(1), title: z.string().min(1), owner: z.enum(['us', 'partner']).nullable(),
  due: z.string().transform(calendarDate).nullable(), quote: z.string().nullable(), status: z.enum(['pending', 'added', 'dismissed']),
  deliverableId: z.string().nullable().default(null),
  suggestedDeliverableId: z.string().nullable().default(null),
  goalTitle: z.string().nullable().default(null),
}).strict()

const deliverableSuggestion = z.object({
  id: z.string().min(1), title: z.string().min(1), start: z.string().transform(calendarDate).nullable(),
  due: z.string().transform(calendarDate).nullable(), quote: z.string().nullable(), status: z.enum(['pending', 'added', 'dismissed']),
  deliverableId: z.string().nullable(),
}).strict()

/** One summary attempt for one meeting; a stored failure stops automatic summaries from retrying it. */
export const meetingSummaryRecord = z.object({
  version: z.literal(1),
  meetingId: z.string().min(1),
  transcript: z.string().min(1),
  status: z.enum(['ready', 'error']),
  error: z.string().nullable(),
  summary: z.string().nullable(),
  deliverables: z.array(deliverableSuggestion).default([]),
  actionItems: z.array(actionItem),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  sessionId: z.string().nullable(),
  createdAt: z.string(),
}).strict()

/** Stored summary record. */
export type MeetingSummaryRecord = z.infer<typeof meetingSummaryRecord>

/** Reads and writes `.partnerds/meetings/<partner suffix>/<meeting suffix>.json`, which only Partnerds reads. */
export class MeetingSummaries {
  /** @param paths - Configured vault paths. */
  constructor(private readonly paths: VaultPaths) {}

  private directory(partnerId: string): string { return join(this.paths.metadata, 'meetings', stableIdSuffix(partnerId)) }

  private async path(partnerId: string, meetingId: string): Promise<string> {
    return assertSafeVaultPath(this.paths, join(this.directory(partnerId), `${stableIdSuffix(meetingId)}.json`))
  }

  /** Read one meeting's summary record.
   * @param partnerId - Partnership that owns the meeting.
   * @param meetingId - Meeting id.
   * @returns The validated record, or null when the meeting was never summarized.
   */
  async read(partnerId: string, meetingId: string): Promise<MeetingSummaryRecord | null> {
    const text = await readFile(await this.path(partnerId, meetingId), 'utf8').catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    })
    return text === null ? null : meetingSummaryRecord.parse(JSON.parse(text))
  }

  /** List every summary record for one partnership.
   * @param partnerId - Partnership id.
   * @returns Validated records in no particular order.
   */
  async list(partnerId: string): Promise<MeetingSummaryRecord[]> {
    const directory = await assertSafeVaultPath(this.paths, this.directory(partnerId))
    const entries = await readdir(directory).catch((error: unknown) => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [] as string[]
      throw error
    })
    const records = await Promise.all(entries.filter(name => name.endsWith('.json'))
      .map(async name => meetingSummaryRecord.parse(JSON.parse(await readFile(join(directory, name), 'utf8')))))
    return records
  }

  /** Replace one meeting's summary record.
   * @param partnerId - Partnership that owns the meeting.
   * @param record - Complete record; it is validated before writing.
   */
  async save(partnerId: string, record: MeetingSummaryRecord): Promise<void> {
    await writePrivateJson(await this.path(partnerId, record.meetingId), meetingSummaryRecord.parse(record))
  }

  /** Record that the user added or dismissed one suggested action item.
   * @param partnerId - Partnership that owns the meeting.
   * @param meetingId - Meeting whose summary suggested the item.
   * @param itemId - Action item id; an unknown meeting or item throws.
   * @param status - What the user did.
   * @returns The updated item.
   */
  async resolve(partnerId: string, meetingId: string, itemId: string, status: 'added' | 'dismissed'): Promise<ActionItem> {
    const record = await this.read(partnerId, meetingId)
    const item = record?.actionItems.find(entry => entry.id === itemId)
    if (!record || !item) throw new Error('Suggested action item not found')
    const updated: ActionItem = { ...item, status }
    await this.save(partnerId, { ...record, actionItems: record.actionItems.map(entry => entry.id === itemId ? updated : entry) })
    return updated
  }

  /** Record that the user added a suggested deliverable, with some of its action items as tasks, or dismissed it.
   * @param partnerId - Partnership that owns the meeting.
   * @param meetingId - Meeting whose summary suggested the deliverable.
   * @param suggestionId - Suggested deliverable id; an unknown meeting or suggestion throws.
   * @param status - What the user did.
   * @param deliverableId - The deliverable created when added, or null when dismissed.
   * @param itemIds - Action items added as tasks with it; each must be one of this meeting's items, or the call throws.
   * @returns The updated suggestion.
   */
  async resolveDeliverable(
    partnerId: string, meetingId: string, suggestionId: string, status: 'added' | 'dismissed', deliverableId: string | null,
    itemIds: readonly string[],
  ): Promise<DeliverableSuggestion> {
    const record = await this.read(partnerId, meetingId)
    const suggestion = record?.deliverables.find(entry => entry.id === suggestionId)
    if (!record || !suggestion) throw new Error('Suggested deliverable not found')
    if (itemIds.some(id => !record.actionItems.some(entry => entry.id === id))) throw new Error('Suggested action item not found')
    const updated: DeliverableSuggestion = { ...suggestion, status, deliverableId }
    await this.save(partnerId, {
      ...record,
      deliverables: record.deliverables.map(entry => entry.id === suggestionId ? updated : entry),
      actionItems: record.actionItems.map(entry => itemIds.includes(entry.id) ? { ...entry, status: 'added' as const } : entry),
    })
    return updated
  }
}
