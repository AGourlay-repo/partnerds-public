/** Each Partnerds job uses the model chosen for it on the Models page, or the default model when none is chosen. */
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { SettingsProvider } from '@deepseek-ai/dsh-settings'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import Partnerds from '../src/index.ts'
import { MODEL_JOBS_SETTINGS_NAMESPACE } from '../src/model-jobs.ts'
import { defaultDashboard } from '../src/schema.ts'

/** The smallest real settings provider: one in-memory document, always writable. */
class MemorySettings extends SettingsProvider {
  doc: Record<string, unknown> = {}
  get writable(): boolean { return true }
  protected load(): Promise<Record<string, unknown>> { return Promise.resolve(structuredClone(this.doc)) }
  protected persist(ns: SettingsNamespace, section: Record<string, unknown>): Promise<void> {
    this.doc = { ...this.doc, [ns]: structuredClone(section) }
    return Promise.resolve()
  }
}

class FixtureAdapter extends LlmAdapter {
  requests: GenerateOptions[] = []
  output = 'An answer.'
  override listModels() {
    return Promise.resolve([{ provider: 'fixture', id: 'quick', name: 'Quick' }, { provider: 'fixture', id: 'strong', name: 'Strong' }])
  }
  async *stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const text = this.output
    yield { type: 'block-start', index: 0, blockType: 'text' }
    yield { type: 'text-delta', index: 0, text }
    yield { type: 'block-end', index: 0, block: { type: 'text', text } }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

const signal = new AbortController().signal
const extraction = { summary: 'A reporting agreement.', value: null, term: { start: null, end: null }, deliverables: [], items: [] }
const question = (mode: 'ask' | 'design' = 'ask', modelSelection?: { provider: string; model: string }) => JSON.stringify({
  scope: null, examples: true, mode, prompt: 'What is due next?', view: defaultDashboard(), ...(modelSelection ? { modelSelection } : {}),
})
type Choices = { jobs: Record<string, { provider: string; model: string } | null>; writable: boolean; catalog: { default: unknown } }
const strong = JSON.stringify({ provider: 'fixture', model: 'strong' })

async function withService(
  run: (env: { service: Partnerds; adapter: FixtureAdapter; settings: MemorySettings }) => Promise<void>,
  config: Record<string, unknown> = {},
): Promise<void> {
  const directory = await mkdtemp(join(tmpdir(), 'partnerds-model-jobs-'))
  const ctx = new Context()
  try {
    await ctx.plugin(MemorySettings)
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'quick' })
    const adapter = new FixtureAdapter()
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: directory, ...config } as never))
    // models() waits for storage to finish starting, so teardown never removes a folder that is still being written.
    await service.models()
    await run({ service, adapter, settings: ctx.get('settings') as MemorySettings })
  } finally {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
}

test('every job follows the default model until one is chosen for it', async () => {
  await withService(async ({ service, adapter }) => {
    const choices = JSON.parse(await service.jobModelChoices()) as Choices
    expect(choices.jobs).toEqual({
      'agreement-reading': null, 'context-import': null, question: null, 'dashboard-suggestion': null, 'meeting-summary': null,
    })
    expect(choices.writable).toBe(true)
    expect(choices.catalog.default).toEqual({ provider: 'fixture', model: 'quick' })
    const turn = JSON.parse(await service.ask(question(), signal)) as { model: string; task: string }
    expect(turn).toMatchObject({ model: 'quick', task: 'question' })
    expect(adapter.requests.at(-1)?.model).toBe('quick')
  })
})

test('a chat question uses the model chosen for questions, and a model picked in the chat still wins', async () => {
  await withService(async ({ service, adapter, settings }) => {
    const saved = JSON.parse(await service.setJobModel('question', strong)) as Choices
    expect(saved.jobs['question']).toEqual({ provider: 'fixture', model: 'strong' })
    expect(settings.doc[MODEL_JOBS_SETTINGS_NAMESPACE]).toEqual({ question: { provider: 'fixture', model: 'strong' } })
    expect(JSON.parse(await service.ask(question(), signal))).toMatchObject({ model: 'strong', task: 'question' })
    expect(adapter.requests.at(-1)?.model).toBe('strong')
    const picked = JSON.parse(await service.ask(question('ask', { provider: 'fixture', model: 'quick' }), signal)) as { model: string }
    expect(picked.model).toBe('quick')
    expect(adapter.requests.at(-1)?.model).toBe('quick')
  })
})

test('pasted context uses the model chosen for that job and not the one chosen for questions', async () => {
  await withService(async ({ service, adapter }) => {
    adapter.output = JSON.stringify({ answer: JSON.stringify(extraction), dashboard: null })
    await service.setJobModel('context-import', strong)
    await service.extractContextDraft('New partner', 'Report due December 1, 2026.', signal)
    expect(adapter.requests.at(-1)?.model).toBe('strong')
    await service.setJobModel('context-import', null)
    await service.extractContextDraft('New partner', 'Report due December 1, 2026.', signal)
    expect(adapter.requests.at(-1)?.model).toBe('quick')
  })
})

test('the composition summary model is the meeting summary choice until the user sets that job to the default model', async () => {
  await withService(async ({ service }) => {
    const composed = JSON.parse(await service.jobModelChoices()) as Choices
    expect(composed.jobs['meeting-summary']).toEqual({ provider: 'fixture', model: 'strong' })
    const reset = JSON.parse(await service.setJobModel('meeting-summary', null)) as Choices
    expect(reset.jobs['meeting-summary']).toBeNull()
  }, { summaryProvider: 'fixture', summaryModel: 'strong' })
})

test('a job model the catalog no longer lists fails before any request and names the Models page', async () => {
  await withService(async ({ service, adapter, settings }) => {
    adapter.output = JSON.stringify({ answer: JSON.stringify(extraction), dashboard: null })
    await settings.mutate(MODEL_JOBS_SETTINGS_NAMESPACE, [{ op: 'set', path: ['context-import'], value: { provider: 'fixture', model: 'gone' } }])
    await expect(service.extractContextDraft('New partner', 'Some context.', signal)).rejects.toThrow('on the Models page')
    expect(adapter.requests).toHaveLength(0)
  })
})

test('saving refuses an unknown job, an unlisted model, and a deployment without settings', async () => {
  await withService(async ({ service }) => {
    await expect(service.setJobModel('poetry', strong)).rejects.toThrow()
    await expect(service.setJobModel('question', JSON.stringify({ provider: 'fixture', model: 'gone' }))).rejects.toThrow('no longer available')
    expect((JSON.parse(await service.jobModelChoices()) as Choices).jobs['question']).toBeNull()
  })
  const directory = await mkdtemp(join(tmpdir(), 'partnerds-model-jobs-'))
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'quick' })
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], new FixtureAdapter()))
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: directory } as never))
    await service.models()
    expect(ctx.get('settings')).toBeUndefined()
    expect((JSON.parse(await service.jobModelChoices()) as Choices).writable).toBe(false)
    await expect(service.setJobModel('question', strong)).rejects.toThrow('cannot be saved')
  } finally {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})
