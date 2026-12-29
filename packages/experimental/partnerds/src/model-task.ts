/** Names for the jobs Partnerds sends to a model, recorded on each request so model choice can follow the job. */
import { z } from 'zod'

/** Every job a Partnerds model request performs today. */
export const MODEL_TASKS = ['agreement-reading', 'context-import', 'question', 'dashboard-suggestion', 'meeting-summary'] as const

/** One named model job. */
export const modelTask = z.enum(MODEL_TASKS)
/** One named model job. */
export type ModelTask = z.infer<typeof modelTask>

/** Name the job of a scoped conversation request that did not state one.
 * @param mode - Request mode: `ask` answers a question, `design` proposes a dashboard.
 * @returns `dashboard-suggestion` for design requests; otherwise `question`.
 */
export function conversationTask(mode: 'ask' | 'design'): ModelTask {
  return mode === 'design' ? 'dashboard-suggestion' : 'question'
}
