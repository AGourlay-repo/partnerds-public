/**
 * Default model picker at the top of the Models page: every model the Host can
 * route right now, grouped by provider, with the deployment default selected.
 * Choosing one writes the `agent-default-model` settings section, which every
 * request without its own selection reads live (new chats, agreement reading).
 * A provider whose page row reports a missing key is still listed but marked,
 * so the choice that would fail is visible before it is made.
 */

import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-remotes/client'
import type { ModelsOperations } from './operations.ts'
import type { ProviderRow } from './store.ts'
import type { en } from './locales.ts'
import styles from './ModelsSection.module.css'

/** Settings namespace owned by the default-model service. */
export const DEFAULT_MODEL_NAMESPACE = 'agent-default-model'

/** Separator inside a select value; provider and model ids never contain NUL. */
const SEPARATOR = '\u0000'

/** Encode one provider/model pair as a select value. */
export function optionValue(provider: string, model: string): string {
  return `${provider}${SEPARATOR}${model}`
}

/**
 * Settings operations that replace the stored default with one pair. The
 * reasoning effort belongs to the previous model, so it is cleared.
 * @param provider - provider route id.
 * @param model - provider-owned model id.
 * @returns ordered path operations for the default-model namespace.
 */
export function defaultModelOps(provider: string, model: string): Parameters<ModelsOperations['writeSettings']>[1] {
  return [
    { op: 'set', path: ['provider'], value: provider },
    { op: 'set', path: ['model'], value: model },
    { op: 'unset', path: ['reasoningEffort'] },
  ]
}

/**
 * Whether the page knows this provider has no key yet. Routes the page does
 * not list (signed-in connections such as a ChatGPT plan) are never marked.
 * @param rows - the page's joined provider rows.
 * @param provider - provider route id.
 * @returns true only for a listed provider whose credential is confirmed missing.
 */
export function keyMissing(rows: readonly ProviderRow[], provider: string): boolean {
  const row = rows.find(candidate => candidate.entry.provider === provider)
  return row !== undefined && row.apiKeyEnv !== undefined && row.credential?.configured === false
}

/** Props of {@link DefaultModelPicker}. */
export interface DefaultModelPickerProps {
  /** Host operations; the catalog read and the settings write go through them. */
  operations: ModelsOperations
  /** Joined provider rows, used only to mark providers without a key. */
  rows: readonly ProviderRow[]
  /** Changes whenever the page reloads, so the catalog follows new providers and keys. */
  revision: unknown
  /** Whether the settings document accepts writes. */
  writable: boolean
  /** Section copy. */
  t: (key: keyof typeof en) => string
}

type CatalogState =
  | { status: 'loading' }
  | { status: 'ready'; catalog: ModelCatalog }
  | { status: 'error'; message: string }

/**
 * Render the default model picker.
 * @param props - operations, page rows, and copy.
 * @returns the picker card.
 */
export function DefaultModelPicker({ operations, rows, revision, writable, t }: DefaultModelPickerProps): ReactNode {
  const [state, setState] = useState<CatalogState>({ status: 'loading' })
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<{ kind: 'saved' | 'error'; text: string } | undefined>(undefined)

  useEffect(() => {
    let current = true
    void operations.modelCatalog().then((outcome) => {
      if (!current) return
      setState(outcome.kind === 'found'
        ? { status: 'ready', catalog: outcome.catalog }
        : { status: 'error', message: outcome.message })
    })
    return () => { current = false }
  }, [operations, revision])

  if (state.status === 'loading') {
    return <div className={styles['defaultCard']}><p className={styles['intro']}>{t('defaultModelLoading')}</p></div>
  }
  if (state.status === 'error') {
    return (
      <div className={styles['defaultCard']}>
        <p className={styles['error']}>{`${t('defaultModelLoadFailed')}: ${state.message}`}</p>
      </div>
    )
  }

  const { catalog } = state
  const selected = optionValue(catalog.default.provider, catalog.default.model)
  const listed = catalog.groups.some(group => group.models.some(model => optionValue(group.id, model.id) === selected))
  const choose = (value: string): void => {
    const [provider, model] = value.split(SEPARATOR) as [string, string]
    setSaving(true)
    setNotice(undefined)
    void operations.writeSettings(DEFAULT_MODEL_NAMESPACE, defaultModelOps(provider, model), undefined)
      .then((written) => {
        if (written.kind !== 'written') {
          setNotice({ kind: 'error', text: written.message })
          return
        }
        setState({ status: 'ready', catalog: { ...catalog, default: { provider, model } } })
        setNotice({ kind: 'saved', text: t('defaultModelSaved') })
      })
      .finally(() => { setSaving(false) })
  }

  return (
    <div className={styles['defaultCard']}>
      <label className={styles['field']}>
        <span className={styles['defaultTitle']}>{t('defaultModel')}</span>
        <span className={styles['defaultHelp']}>{t('defaultModelHelp')}</span>
        <select
          className={`${styles['input']} ${styles['selectInput']} ${styles['defaultSelect']}`}
          value={selected}
          disabled={!writable || saving}
          onChange={(event) => { choose(event.target.value) }}
        >
          {listed ? null : <option value={selected}>{`${catalog.default.model} · ${t('defaultModelUnavailable')}`}</option>}
          {catalog.groups.map(group => (
            <optgroup key={group.id} label={group.name}>
              {group.models.map(model => (
                <option key={model.id} value={optionValue(group.id, model.id)}>
                  {keyMissing(rows, group.id) ? `${model.name} · ${t('defaultModelNoKey')}` : model.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      {listed && keyMissing(rows, catalog.default.provider)
        ? <p className={styles['notice']}>{t('defaultModelNeedsKey')}</p>
        : null}
      {notice === undefined
        ? null
        : (
          <p className={notice.kind === 'saved' ? styles['savedNotice'] : styles['error']} role="status" aria-live="polite">
            {notice.text}
          </p>
        )}
    </div>
  )
}
