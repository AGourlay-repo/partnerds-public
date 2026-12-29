/** Validated assistant requests, responses, and persisted conversation records. */
import { z } from 'zod'
import { dashboardView, partnershipSchema } from './schema.ts'
import type { Partnership } from './domain.ts'
import { modelTask } from './model-task.ts'

/** Only approved widget settings may be proposed by the model. */
export const assistantResponse = z.object({ answer: z.string().min(1).max(64000), dashboard: dashboardView.nullable() }).strict()
/** Provider and model chosen instead of the default model. */
export const modelSelection = z.object({ provider: z.string().min(1), model: z.string().min(1) }).strict()
/** Prompt accepted by the Host; partner context is resolved from stored records. */
export const assistantRequest = z.object({ scope: z.string().min(1).nullable(), conversationId: z.string().min(1).optional(), transcriptMeetingId: z.string().min(1).max(256).optional(), examples: z.boolean(), exampleRecords: z.array(partnershipSchema.refine(p => p.example)).optional(), prompt: z.string().trim().min(1).max(2000), mode: z.enum(['ask', 'design']), view: dashboardView, modelSelection: modelSelection.optional() }).strict().refine(request => request.examples || request.exampleRecords === undefined, 'Real context must come from storage')
  .refine(request => request.conversationId === undefined || request.scope !== null, 'Portfolio conversations use the existing history')
  .refine(request => request.transcriptMeetingId === undefined || (!request.examples && request.scope !== null && request.mode === 'ask'), 'A transcript can only be attached to a real partnership question')
/** One completed conversation turn, attributed to its source session and model job; turns stored before job names have no `task`. */
export const conversationTurn = z.object({ id: z.string(), prompt: z.string(), answer: z.string(), dashboard: dashboardView.nullable(),
  createdAt: z.string(), sessionId: z.string(), provider: z.string(), model: z.string(), task: modelTask.optional() }).strict()
/** Persisted conversation response consumed by the client. */
export type ConversationTurn = z.infer<typeof conversationTurn>
/** Validated request passed to the assistant runner. */
export type AssistantRequest = Omit<z.infer<typeof assistantRequest>, 'exampleRecords'> & { exampleRecords?: Partnership[] | undefined }
