// @vitest-environment jsdom
/** Default model picker: lists routable models, saves the choice, marks providers without a key. */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ModelCatalog } from '@deepseek-ai/dsh-api-remotes/client'
import {
  DEFAULT_MODEL_NAMESPACE, DefaultModelPicker, defaultModelOps, keyMissing, optionValue,
} from '../src/client/DefaultModelPicker.tsx'
import type { ModelsOperations } from '../src/client/operations.ts'
import type { ProviderRow } from '../src/client/store.ts'
import { en } from '../src/client/locales.ts'

afterEach(cleanup)

const t = (key: keyof typeof en): string => en[key]

const CATALOG: ModelCatalog = {
  default: { provider: 'anthropic', model: 'claude-haiku-5-5' },
  routableProviders: ['anthropic', 'chatgpt'],
  groups: [
    { id: 'anthropic', name: 'anthropic', models: [{ id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' }] },
    { id: 'chatgpt', name: 'ChatGPT plan', models: [{ id: 'gpt-6-luna', name: 'Luna' }] },
  ],
  failures: [],
}

/** A page row for a provider whose key the page confirmed missing. */
const MISSING_KEY_ROW = {
  entry: { provider: 'anthropic', displayName: 'anthropic', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'anthropic'] },
  apiKeyEnv: 'ANTHROPIC_API_KEY',
  credential: { configured: false, writable: true },
} as unknown as ProviderRow

function operationsWith(overrides: Partial<ModelsOperations> = {}): ModelsOperations {
  return {
    describeCredential: vi.fn(),
    storeCredential: vi.fn(),
    removeCredential: vi.fn(),
    discoverModels: vi.fn(),
    writeSettings: vi.fn(() => Promise.resolve({ kind: 'written' as const, view: {} as never })),
    modelCatalog: vi.fn(() => Promise.resolve({ kind: 'found' as const, catalog: CATALOG })),
    ...overrides,
  }
}

describe('DefaultModelPicker', () => {
  it('lists every connected model and selects the current default', async () => {
    render(<DefaultModelPicker operations={operationsWith()} rows={[]} revision={0} writable t={t} />)
    const select = await screen.findByLabelText<HTMLSelectElement>(new RegExp(en.defaultModel))
    expect(select.value).toBe(optionValue('anthropic', 'claude-haiku-5-5'))
    expect(screen.getByRole('option', { name: 'Luna' })).toBeTruthy()
  })

  it('saves the chosen model as the default and clears the old reasoning effort', async () => {
    const writeSettings = vi.fn(() => Promise.resolve({ kind: 'written' as const, view: {} as never }))
    render(<DefaultModelPicker operations={operationsWith({ writeSettings })} rows={[]} revision={0} writable t={t} />)
    const select = await screen.findByLabelText<HTMLSelectElement>(new RegExp(en.defaultModel))
    fireEvent.change(select, { target: { value: optionValue('chatgpt', 'gpt-6-luna') } })
    await screen.findByText(en.defaultModelSaved)
    expect(writeSettings).toHaveBeenCalledWith(
      DEFAULT_MODEL_NAMESPACE, defaultModelOps('chatgpt', 'gpt-6-luna'), undefined,
    )
    expect(select.value).toBe(optionValue('chatgpt', 'gpt-6-luna'))
    expect(defaultModelOps('chatgpt', 'gpt-6-luna')).toContainEqual({ op: 'unset', path: ['reasoningEffort'] })
  })

  it('shows the Host refusal when the save fails and keeps the old choice', async () => {
    const operations = operationsWith({
      writeSettings: vi.fn(() => Promise.resolve({ kind: 'refused' as const, message: 'read-only' })),
    })
    render(<DefaultModelPicker operations={operations} rows={[]} revision={0} writable t={t} />)
    const select = await screen.findByLabelText<HTMLSelectElement>(new RegExp(en.defaultModel))
    fireEvent.change(select, { target: { value: optionValue('chatgpt', 'gpt-6-luna') } })
    await screen.findByText('read-only')
    expect(select.value).toBe(optionValue('anthropic', 'claude-haiku-5-5'))
  })

  it('marks a default whose provider has no key, without marking signed-in routes', async () => {
    render(<DefaultModelPicker operations={operationsWith()} rows={[MISSING_KEY_ROW]} revision={0} writable t={t} />)
    await screen.findByText(en.defaultModelNeedsKey)
    expect(screen.getByRole('option', { name: `Claude Haiku 5.5 · ${en.defaultModelNoKey}` })).toBeTruthy()
    expect(screen.getByRole('option', { name: 'Luna' })).toBeTruthy()
    expect(keyMissing([MISSING_KEY_ROW], 'chatgpt')).toBe(false)
  })

  it('keeps an unlisted default visible instead of silently showing another model', async () => {
    const operations = operationsWith({
      modelCatalog: vi.fn(() => Promise.resolve({
        kind: 'found' as const, catalog: { ...CATALOG, default: { provider: 'gone', model: 'old-model' } },
      })),
    })
    render(<DefaultModelPicker operations={operations} rows={[]} revision={0} writable t={t} />)
    const select = await screen.findByLabelText<HTMLSelectElement>(new RegExp(en.defaultModel))
    expect(select.value).toBe(optionValue('gone', 'old-model'))
    expect(screen.getByRole('option', { name: `old-model · ${en.defaultModelUnavailable}` })).toBeTruthy()
  })

  it('reports a catalog read failure and disables nothing else', async () => {
    const operations = operationsWith({
      modelCatalog: vi.fn(() => Promise.resolve({ kind: 'refused' as const, message: 'offline' })),
    })
    render(<DefaultModelPicker operations={operations} rows={[]} revision={0} writable t={t} />)
    await waitFor(() => { expect(screen.getByText(`${en.defaultModelLoadFailed}: offline`)).toBeTruthy() })
  })

  it('disables the choice when settings are read-only', async () => {
    render(<DefaultModelPicker operations={operationsWith()} rows={[]} revision={0} writable={false} t={t} />)
    const select = await screen.findByLabelText<HTMLSelectElement>(new RegExp(en.defaultModel))
    expect(select.disabled).toBe(true)
  })
})
