/** Host-side settings section holding the model chosen for each Partnerds job. */
import Schema from '@deepseek-ai/schemastery'
import { MODEL_TASKS } from './model-task.ts'
import type { ModelTask } from './model-task.ts'

/** Settings namespace holding the model chosen for each job. */
export const MODEL_JOBS_SETTINGS_NAMESPACE = 'partnerds-model-jobs'

/** One job's chosen provider and model. */
export interface JobModel { provider: string; model: string }

/** The model chosen for each job; a job left out follows the default model. */
export type JobModels = Partial<Record<ModelTask, JobModel>>

const jobModel: Schema<JobModel | null> = Schema.union([
  Schema.object({ provider: Schema.string().required(), model: Schema.string().required() }),
  Schema.const(null),
])

/** Schema of the per-job model settings section: each job holds a whole choice, or is absent. */
export const MODEL_JOBS_SCHEMA: Schema<JobModels> = Schema.object(
  Object.fromEntries(MODEL_TASKS.map(task => [task, jobModel])) as Record<ModelTask, typeof jobModel>,
) as unknown as Schema<JobModels>

/** Read one job's choice from a resolved settings section.
 * @param jobs - Resolved per-job settings.
 * @param task - Job to look up.
 * @returns A detached provider and model, or undefined when the job follows the default model.
 */
export function jobSelection(jobs: JobModels, task: ModelTask): JobModel | undefined {
  const chosen = jobs[task]
  return chosen ? { provider: chosen.provider, model: chosen.model } : undefined
}
