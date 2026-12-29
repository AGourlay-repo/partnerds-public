/** Models page card: the model each Partnerds job uses when its request names none. */
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { z } from 'zod'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { MODEL_TASKS } from '../model-task.ts'
import type { ModelTask } from '../model-task.ts'
import type { PartnerdsKey } from './locales.ts'
import css from './JobModels.module.css'

const pick = z.object({ provider: z.string(), model: z.string() })
/** Host answer of `jobModelChoices` and `setJobModel`. */
export const jobModelChoices = z.object({
  jobs: z.record(z.enum(MODEL_TASKS), pick.nullable()),
  catalog: z.object({
    default: pick,
    groups: z.array(z.object({ id: z.string(), name: z.string(), models: z.array(z.object({ id: z.string(), name: z.string() })) })),
  }),
  writable: z.boolean(),
})
/** Parsed model choices for every job. */
export type JobModelChoices = z.infer<typeof jobModelChoices>

/** Each job with the dictionary keys of its title and help, in the order the card lists them. */
const JOB_ROWS: readonly (readonly [ModelTask, PartnerdsKey, PartnerdsKey])[] = [
  ['agreement-reading', 'jobAgreementReading', 'jobAgreementReadingHelp'],
  ['context-import', 'jobContextImport', 'jobContextImportHelp'],
  ['question', 'jobQuestion', 'jobQuestionHelp'],
  ['dashboard-suggestion', 'jobDashboardSuggestion', 'jobDashboardSuggestionHelp'],
  ['meeting-summary', 'jobMeetingSummary', 'jobMeetingSummaryHelp'],
]

/** Encode a choice as a select value; the empty value is the default model. */
const value = (choice: { provider: string; model: string } | null) => choice === null ? '' : JSON.stringify(choice)

/** Display name of a catalog model, or its id when the catalog no longer lists it. */
function modelName(catalog: JobModelChoices['catalog'], choice: { provider: string; model: string }): string | undefined {
  return catalog.groups.find(group => group.id === choice.provider)?.models.find(model => model.id === choice.model)?.name
}

/** Props of {@link JobModels}. */
export interface JobModelsProps extends PropsLocale<'partnerds'> {
  /** Reads the choice for every job with the routable catalog. */
  jobModelChoices: () => Promise<string>
  /** Saves one job's choice; null sets it to the default model. */
  setJobModel: (task: ModelTask, modelJson: string | null) => Promise<string>
}

type State = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; choices: JobModelChoices }

/** Render one select per job, saving each change as it is made.
 * @param props - Translator and the Host requests.
 * @returns The card.
 */
export function JobModels({ t, jobModelChoices: read, setJobModel }: JobModelsProps): ReactNode {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [saving, setSaving] = useState<ModelTask | null>(null)
  const [notice, setNotice] = useState<{ kind: 'saved' | 'error'; text: string } | null>(null)
  useEffect(() => {
    let live = true
    void read().then(json => jobModelChoices.parse(JSON.parse(json)))
      .then((choices) => { if (live) setState({ status: 'ready', choices }) })
      .catch((error: unknown) => { if (live) setState({ status: 'error', message: error instanceof Error ? error.message : String(error) }) })
    return () => { live = false }
  }, [read])

  if (state.status !== 'ready') {
    return (
      <section className={css.card} aria-labelledby="partnerds-job-models">
        <h3 id="partnerds-job-models" className={css.title}>{t('jobModelsTitle')}</h3>
        {state.status === 'loading'
          ? <p className={css.help}>{t('jobModelsLoading')}</p>
          : <p className={css.error}>{t('jobModelsLoadFailed', { error: state.message })}</p>}
      </section>
    )
  }

  const { choices } = state
  const defaultName = modelName(choices.catalog, choices.catalog.default) ?? choices.catalog.default.model
  const choose = (task: ModelTask, title: PartnerdsKey, selected: string): void => {
    setSaving(task)
    setNotice(null)
    void setJobModel(task, selected === '' ? null : selected)
      .then(json => jobModelChoices.parse(JSON.parse(json)))
      .then((next) => {
        setState({ status: 'ready', choices: next })
        setNotice({ kind: 'saved', text: t('jobModelSaved', { job: t(title) }) })
      })
      .catch((error: unknown) => { setNotice({ kind: 'error', text: error instanceof Error ? error.message : String(error) }) })
      .finally(() => { setSaving(null) })
  }

  return (
    <section className={css.card} aria-labelledby="partnerds-job-models">
      <h3 id="partnerds-job-models" className={css.title}>{t('jobModelsTitle')}</h3>
      <p className={css.help}>{t('jobModelsHelp')}</p>
      {choices.writable ? null : <p className={css.notice}>{t('jobModelsReadOnly')}</p>}
      <div className={css.rows}>
        {JOB_ROWS.map(([task, title, help]) => {
          const chosen = choices.jobs[task] ?? null
          const unavailable = chosen !== null && modelName(choices.catalog, chosen) === undefined ? chosen : null
          return (
            <label key={task} className={css.row}>
              <span className={css.job}>
                <span className={css.jobTitle}>{t(title)}</span>
                <span className={css.help}>{t(help)}</span>
              </span>
              <select
                className={css.select}
                value={value(chosen)}
                disabled={!choices.writable || saving !== null}
                onChange={(event) => { choose(task, title, event.target.value) }}
              >
                <option value="">{t('jobUseDefault', { model: defaultName })}</option>
                {unavailable === null
                  ? null
                  : <option value={value(unavailable)}>{t('jobModelUnavailable', { model: unavailable.model })}</option>}
                {choices.catalog.groups.map(group => (
                  <optgroup key={group.id} label={group.name}>
                    {group.models.map(model => (
                      <option key={model.id} value={value({ provider: group.id, model: model.id })}>{model.name}</option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </label>
          )
        })}
      </div>
      {notice === null
        ? null
        : <p className={notice.kind === 'saved' ? css.saved : css.error} role="status" aria-live="polite">{notice.text}</p>}
    </section>
  )
}
