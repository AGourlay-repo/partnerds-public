/** Scoped assistant acceptance through the production agent loop and a keyless model. */
import { expect, test } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { mountAgentLoopTestDependencies, mountAgentLoopTestHarness } from '@deepseek-ai/dsh-agent-loop-testkit'
import DefaultModel from '@deepseek-ai/dsh-agent-default-model'
import { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { parseReply, PartnershipAssistant } from '../src/assistant.ts'
import { ConversationStore } from '../src/conversation-store.ts'
import { defaultDashboard } from '../src/schema.ts'
import { examplePortfolio } from '../src/examples.ts'
import type { AssistantRequest } from '../src/assistant-types.ts'
import type { CalendarDate } from '../src/domain.ts'
import { assistantPrompt, ASSISTANT_PERSONA } from '../src/assistant-prompt.ts'

class FixtureAdapter extends LlmAdapter {
  requests: GenerateOptions[] = []
  output = JSON.stringify({ answer: 'Interaction history is unavailable. The proposed widget will show that.', dashboard: { ...defaultDashboard(), touchpointDays: 90 } })
  override listModels() {
    return Promise.resolve([
      { provider: 'fixture', id: 'fixture', name: 'Fixture' },
      { provider: 'fixture', id: 'alternate', name: 'Alternate' },
    ])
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

test('scoped model responses persist, proposals remain inert, and invalid responses do not enter history', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'partnerds-assistant-'))
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'fixture' })
    const adapter = new FixtureAdapter()
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
    const limits = { timeoutMs: 5000, maxTokens: 4096, maxContextCharacters: 60000 }
    const assistant = new PartnershipAssistant(ctx, directory, limits)
    const partner = examplePortfolio()[0]!
    const request: AssistantRequest = { scope: partner.id, examples: true, mode: 'design', prompt: 'Show touchpoints over 90 days', view: defaultDashboard() }
    const promptInput: unknown = JSON.parse(assistantPrompt(request, [partner], [], '2026-11-13' as CalendarDate))
    expect({ persona: ASSISTANT_PERSONA, input: promptInput }).toMatchSnapshot()
    const turn = await assistant.ask(request, [partner], new AbortController().signal)
    expect(turn.dashboard?.touchpointDays).toBe(90)
    expect(turn.task).toBe('dashboard-suggestion')
    expect(turn.sessionId).toMatch(/^partnerds-dashboard-suggestion-/)
    expect(request.view.touchpointDays).toBeNull()
    expect(adapter.requests).toHaveLength(1)
    const input = JSON.stringify(adapter.requests[0]!.messages)
    expect(input).toContain(partner.name)
    expect(input).not.toContain('Cedar Coffee')
    expect(adapter.requests[0]!.tools ?? []).toHaveLength(0)
    const switched = await assistant.ask({ ...request, modelSelection: { provider: 'fixture', model: 'alternate' } }, [partner], new AbortController().signal)
    expect(switched.model).toBe('alternate')
    expect(adapter.requests.at(-1)?.model).toBe('alternate')
    expect(await assistant.read(partner.id, true)).toEqual([turn, switched])
    expect(await new PartnershipAssistant(ctx, directory, limits).read(partner.id, true)).toEqual([])
    expect(await assistant.read(null, true)).toEqual([])
    expect(await assistant.read(partner.id, false)).toEqual([])
    const answer = await assistant.ask({ ...request, mode: 'ask' }, [partner], new AbortController().signal)
    expect(answer.dashboard).toBeNull()
    expect(answer.task).toBe('question')
    expect(answer.sessionId).toMatch(/^partnerds-question-/)
    adapter.output = '{"answer":"invalid","dashboard":{"script":"run"}}'
    await expect(assistant.ask(request, [partner], new AbortController().signal)).rejects.toThrow()
    expect(await assistant.read(partner.id, true)).toHaveLength(3)
    const canceled = new AbortController()
    canceled.abort()
    await expect(assistant.ask(request, [partner], canceled.signal)).rejects.toThrow()
    expect(await assistant.read(partner.id, true)).toHaveLength(3)
    const conversations = new ConversationStore(directory)
    const firstChat = await conversations.create(partner.id, partner.name, true)
    const secondChat = await conversations.create(partner.id, partner.name, true)
    const multiChatAssistant = new PartnershipAssistant(ctx, directory, limits, conversations)
    adapter.output = JSON.stringify({ answer: 'A scoped answer.', dashboard: null })
    await multiChatAssistant.ask({ ...request, conversationId: firstChat.id, prompt: 'A private first-chat question', mode: 'ask' }, [partner], new AbortController().signal)
    await multiChatAssistant.ask({ ...request, conversationId: secondChat.id, prompt: 'A separate second-chat question', mode: 'ask' }, [partner], new AbortController().signal)
    expect(await conversations.read(partner.id, partner.name, true, firstChat.id)).toHaveLength(1)
    expect(await conversations.read(partner.id, partner.name, true, secondChat.id)).toHaveLength(1)
    expect(JSON.stringify(adapter.requests.at(-1)?.messages)).not.toContain('A private first-chat question')
    expect(ctx.agents.list()).toHaveLength(0)
  } finally {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

test('a portfolio proposal keeps the current partner-only layout options', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'partnerds-assistant-portfolio-'))
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'fixture' })
    const adapter = new FixtureAdapter()
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
    const assistant = new PartnershipAssistant(ctx, directory, { timeoutMs: 5000, maxTokens: 4096, maxContextCharacters: 60000 })
    const current = {
      ...defaultDashboard(), summary: false, commitments: false, timelineZoom: 'month', meetingsRow: false, completedDeliverables: 'collapsed',
      comingUpDays: 30, comingUpOwner: 'us', recentMeetings: false, recentMeetingsCount: 5, laneOrder: 'behind',
    } as const
    adapter.output = JSON.stringify({ answer: 'Changed.', dashboard: { ...defaultDashboard(), growth: false, group: 'attention' } })
    const turn = await assistant.ask({ scope: null, examples: true, mode: 'design', prompt: 'Hide growth', view: current }, examplePortfolio(), new AbortController().signal)
    expect(turn.dashboard).toEqual({ ...current, growth: false, group: 'attention' })
  } finally {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

test('a partner proposal keeps the current value of every partner layout option the model omits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'partnerds-assistant-omit-'))
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'fixture' })
    const adapter = new FixtureAdapter()
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
    const assistant = new PartnershipAssistant(ctx, directory, { timeoutMs: 5000, maxTokens: 4096, maxContextCharacters: 60000 })
    const current = { ...defaultDashboard(), laneOrder: 'behind', comingUpDays: 30 } as const
    const { laneOrder: _lane, comingUpDays: _days, ...withoutOptions } = { ...defaultDashboard(), health: false }
    adapter.output = JSON.stringify({ answer: 'Changed.', dashboard: withoutOptions })
    const scope = examplePortfolio()[0]!.id
    const turn = await assistant.ask({ scope, examples: true, mode: 'design', prompt: 'Hide health', view: current }, examplePortfolio(), new AbortController().signal)
    expect(turn.dashboard).toEqual({ ...current, health: false })
    for (const output of ['"text"', '{"answer":"x"}', '{"answer":"x","dashboard":[]}', '{"answer":"x","dashboard":{"health":false}}']) {
      adapter.output = output
      await expect(assistant.ask({ scope, examples: true, mode: 'design', prompt: 'Bad', view: current }, examplePortfolio(), new AbortController().signal)).rejects.toThrow()
    }
  } finally {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

test('the persona names every partner layout option and value, and design answers return the complete layout', () => {
  for (const text of [
    'timelineZoom', 'term', 'quarter', 'month', 'meetingsRow', 'completedDeliverables', 'shown', 'collapsed', 'comingUpDays', '7, 14, or 30',
    'comingUpOwner', 'all', 'us', 'partner', 'recentMeetings', 'recentMeetingsCount', '3 or 5', 'laneOrder', 'agreement', 'due', 'behind',
    'complete layout',
  ]) expect(ASSISTANT_PERSONA).toContain(text)
  const widgets = (scope: string | null) => (JSON.parse(assistantPrompt({ scope, examples: true, mode: 'design', prompt: 'x', view: defaultDashboard() }, [], [], '2026-11-13' as CalendarDate)) as { widgets: string }).widgets
  expect(widgets('p')).toContain('timelineZoom')
  expect(widgets(null)).toContain('Preserve summary, commitments and every partner layout option')
})

test('a design answer that changes each partner layout option is accepted, and invalid values are refused', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'partnerds-assistant-options-'))
  const ctx = new Context()
  try {
    await mountAgentLoopTestDependencies(ctx)
    await mountAgentLoopTestHarness(ctx)
    await ctx.plugin(DefaultModel, { provider: 'fixture', model: 'fixture' })
    const adapter = new FixtureAdapter()
    ctx.effect(() => ctx.llm.registerAdapter(['fixture'], adapter))
    const assistant = new PartnershipAssistant(ctx, directory, { timeoutMs: 5000, maxTokens: 4096, maxContextCharacters: 60000 })
    const partner = examplePortfolio()[0]!
    const request: AssistantRequest = { scope: partner.id, examples: true, mode: 'design', prompt: 'Change the layout', view: defaultDashboard() }
    const changes = {
      timelineZoom: 'quarter', meetingsRow: false, completedDeliverables: 'collapsed', comingUpDays: 7, comingUpOwner: 'us',
      recentMeetings: false, recentMeetingsCount: 5, laneOrder: 'due',
    } as const
    for (const [field, value] of Object.entries(changes)) {
      adapter.output = JSON.stringify({ answer: 'Changed.', dashboard: { ...defaultDashboard(), [field]: value } })
      const turn = await assistant.ask(request, [partner], new AbortController().signal)
      expect(turn.dashboard).toEqual({ ...defaultDashboard(), [field]: value })
    }
    const invalid = { timelineZoom: 'year', meetingsRow: 'no', completedDeliverables: 'hidden', comingUpDays: 10, comingUpOwner: 'them', recentMeetings: 1, recentMeetingsCount: 4, laneOrder: 'name' }
    for (const [field, value] of Object.entries(invalid)) {
      adapter.output = JSON.stringify({ answer: 'Changed.', dashboard: { ...defaultDashboard(), [field]: value } })
      await expect(assistant.ask(request, [partner], new AbortController().signal)).rejects.toThrow()
    }
  } finally {
    await ctx.fiber.dispose()
    await rm(directory, { recursive: true, force: true })
  }
})

test('a question answer may be a JSON object, and one whose closing quote a model escaped by mistake is recovered', () => {
  expect(parseReply('Plain words.', 'ask')).toEqual({ answer: 'Plain words.', dashboard: null })
  expect(parseReply('{"answer":{"summary":"S"},"dashboard":null}', 'ask')).toEqual({ answer: '{"summary":"S"}', dashboard: null })
  expect(parseReply('{"answer":"{\\"summary\\":\\"S\\"}","dashboard":null}', 'ask')).toEqual({ answer: '{"summary":"S"}', dashboard: null })
  expect(parseReply('{"answer":"{\\"summary\\":\\"S\\",\\"dashboard\\":null}', 'ask'))
    .toEqual({ answer: '{"summary":"S","dashboard":null}', dashboard: null })
  expect(() => parseReply('{"answer":"{\\"summary\\":\\"S', 'ask')).toThrow(SyntaxError)
  expect(() => parseReply('{"answer":"just words', 'ask')).toThrow(SyntaxError)
  expect(() => parseReply('{"answer":"{\\"summary\\":\\"S\\",\\"dashboard\\":null}', 'design')).toThrow(SyntaxError)
  expect(parseReply('{"answer":{"summary":"S"},"dashboard":null}', 'design')).toEqual({ answer: { summary: 'S' }, dashboard: null })
})
