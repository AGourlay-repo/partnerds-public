/** Scoped conversations and reviewable dashboard proposals. */
import { useEffect, useRef, useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { conversationTurn } from '../assistant-types.ts'
import type { AssistantRequest, ConversationTurn } from '../assistant-types.ts'
import type { Meeting, Partnership } from '../domain.ts'
import { transcriptFileName } from '../meeting-summary.ts'
import { defaultDashboard } from '../schema.ts'
import type { DashboardVersion, DashboardView } from '../schema.ts'
import css from './workspace.module.css'

interface Props extends PropsLocale<'partnerds'> {
  landing?: { empty: boolean; header: React.ReactNode }
  scope: string | null
  conversationId?: string | undefined
  chatOnly?: boolean | undefined
  quickChat?: { create(): Promise<string>; open(id: string): void } | undefined
  onTurn?: (() => void) | undefined
  label: string
  examples: boolean
  exampleRecords?: Partnership[] | undefined
  meetings?: readonly Meeting[] | undefined
  view: DashboardView
  versions: DashboardVersion[]
  busy: boolean
  ask: (request: AssistantRequest, signal: AbortSignal) => Promise<string>
  history: (scope: string | null, examples: boolean, conversationId?: string, exampleName?: string) => Promise<string>
  models: () => Promise<string>
  apply: (view: DashboardView, label: string) => Promise<boolean>
}

interface ModelCatalog {
  default: { provider: string; model: string }
  groups: { id: string; name: string; models: { id: string; name: string }[] }[]
}

type Translate = PropsLocale<'partnerds'>['t']

const zoomKeys = { term: 'zoomTerm', quarter: 'zoomQuarter', month: 'zoomMonth' } as const
const completedKeys = { shown: 'completedShown', collapsed: 'completedCollapsed' } as const
const ownerKeys = { all: 'ownerAll', us: 'ownerUs', partner: 'ownerPartner' } as const
const laneKeys = { agreement: 'laneAgreement', due: 'laneDue', behind: 'laneBehind' } as const

/** Name and readable value of each partner layout option in a proposed layout.
 * @param view - Proposed partner layout.
 * @param t - Locale lookup.
 * @returns Option label and value pairs; the Coming up window and owner and the recent meetings count appear only while their
 * sections are shown.
 */
function previewOptions(view: DashboardView, t: Translate): [string, string][] {
  return [
    [t('optTimelineZoom'), t(zoomKeys[view.timelineZoom])],
    [t('optMeetingsRow'), t(view.meetingsRow ? 'visibleWidget' : 'hiddenWidget')],
    [t('optCompleted'), t(completedKeys[view.completedDeliverables])],
    [t('optComingUp'), view.commitments ? `${t('comingUpWindow', { days: view.comingUpDays })} · ${t(ownerKeys[view.comingUpOwner])}` : t('hiddenWidget')],
    [t('optRecentMeetings'), view.recentMeetings ? t('recentLatest', { count: view.recentMeetingsCount }) : t('hiddenWidget')],
    [t('optLaneOrder'), t(laneKeys[view.laneOrder])],
  ]
}

/** Tab copies the suggested question into an empty draft. Enter sends and Shift+Enter inserts a newline.
 * @param props - Model commands, scope, reviewed layout callback, and optional isolated dashboard-chat creation.
 * @returns Prompt, conversation, preview, and restore controls.
 */
export function AssistantPanel(props: Props) {
  const { t } = props
  const composer = useRef<HTMLTextAreaElement>(null)
  const [prompt, setPrompt] = useState('')
  const [mode, setMode] = useState<'ask' | 'design'>('ask')
  const [transcriptMeetingId, selectTranscript] = useState('')
  const canAttachTranscript = !props.examples && props.scope !== null && (props.chatOnly || mode === 'ask')
  const transcriptMeetings = canAttachTranscript ? (props.meetings ?? [])
    .filter(meeting => meeting.source === 'pal' && transcriptFileName(meeting.notes) !== null)
    .toSorted((a, b) => b.date.localeCompare(a.date)) : []
  const attachedTranscript = transcriptMeetings.some(meeting => meeting.id === transcriptMeetingId)
  const [turns, setTurns] = useState<ConversationTurn[]>([])
  const [pending, setPending] = useState<ConversationTurn | null>(null)
  const [error, setError] = useState('')
  const [controller, setController] = useState<AbortController | null>(null)
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null)
  const [selectedModel, setSelectedModel] = useState('')
  const [latestChat, setLatestChat] = useState<string | null>(null)
  const conversation = useRef<HTMLDivElement>(null)
  const modelKey = `partnerds:model:${props.examples ? 'examples' : 'real'}:${props.scope ?? 'portfolio'}${props.conversationId && props.conversationId !== 'original' ? ':' + props.conversationId : ''}`
  useEffect(() => {
    try { setSelectedModel(localStorage.getItem(modelKey) ?? '') } catch { setSelectedModel('') }
  }, [modelKey])
  useEffect(() => {
    let live = true
    void props.models().then((json) => { if (live) setCatalog(JSON.parse(json) as ModelCatalog) })
      .catch((reason: unknown) => { if (live) setError(String(reason)) })
    return () => { live = false }
  }, [props.models])
  const options = catalog?.groups.flatMap(group => group.models.map(model => ({ provider: group.id, model: model.id }))) ?? []
  const configured = options.some(option => JSON.stringify(option) === selectedModel)
  const modelSelection = configured ? JSON.parse(selectedModel) as { provider: string; model: string } : undefined
  useEffect(() => {
    if (props.quickChat) return
    let live = true
    void props.history(props.scope, props.examples, props.conversationId, props.examples ? props.label : undefined).then((json) => {
      const parsed = conversationTurn.array().parse(JSON.parse(json))
      if (live) setTurns(current => [...parsed, ...current.filter(turn => !parsed.some(saved => saved.id === turn.id))])
    }).catch((reason: unknown) => { if (live) setError(String(reason)) })
    return () => { live = false }
  }, [props.scope, props.examples, props.conversationId, props.label, props.history, props.quickChat])
  useEffect(() => () => { controller?.abort() }, [controller])
  useEffect(() => {
    if (props.chatOnly && conversation.current) conversation.current.scrollTop = conversation.current.scrollHeight
  }, [turns.length, props.chatOnly])
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!prompt.trim() || controller || props.busy) return
    const abort = new AbortController()
    setController(abort); setError(''); setPending(null)
    try {
      const conversationId = props.quickChat ? await props.quickChat.create() : props.conversationId
      abort.signal.throwIfAborted()
      const json = await props.ask({ scope: props.scope, ...(conversationId ? { conversationId } : {}), ...(attachedTranscript ? { transcriptMeetingId } : {}), examples: props.examples, exampleRecords: props.exampleRecords, prompt, mode: props.chatOnly ? 'ask' : mode, view: props.view, ...(modelSelection === undefined ? {} : { modelSelection }) }, abort.signal)
      abort.signal.throwIfAborted()
      const turn = conversationTurn.parse(JSON.parse(json))
      setTurns(current => props.quickChat ? [turn] : [...current, turn]); setPending(turn.dashboard ? turn : null); setPrompt(''); selectTranscript('')
      if (props.quickChat && conversationId) setLatestChat(conversationId)
      props.onTurn?.()
    } catch (error) { if (!abort.signal.aborted) setError(String(error)) }
    finally { setController(null) }
  }
  const newChat = async () => {
    if (!props.quickChat || controller || props.busy) return
    const abort = new AbortController()
    setController(abort); setError('')
    try {
      const id = await props.quickChat.create()
      if (!abort.signal.aborted) props.quickChat.open(id)
    } catch (error) { if (!abort.signal.aborted) setError(String(error)) }
    finally { setController(null) }
  }
  const apply = async (view: DashboardView, label: string) => {
    if (await props.apply(view, label)) setPending(null)
  }
  const preview = pending?.dashboard
  const placeholderKey = props.landing ? 'workspaceChatPlaceholder' : !props.chatOnly && mode === 'design' ? 'designExample' : 'askExample'
  const placeholder = t(placeholderKey)
  return <section className={css.assistant} aria-label={t('assistant')}>
    {props.quickChat && <div className={css.actions}><Button disabled={!!controller || props.busy} onClick={() => { void newChat() }}>{t('newConversation')}</Button>{latestChat && <Button disabled={!!controller || props.busy} onClick={() => props.quickChat?.open(latestChat)}>{t('openConversation')}</Button>}</div>}
    {props.landing ? props.landing.header :
      <div className={css.assistantScope}><span>{t('scopeLabel')} · {props.label}</span>{!props.chatOnly && <select aria-label={t('promptMode')} value={mode} onChange={(e) => { setMode(e.target.value as 'ask' | 'design'); setPending(null); selectTranscript('') }}><option value="ask">{t('askMode')}</option><option value="design">{t('designMode')}</option></select>}</div>}
    {props.landing && !turns.length && <div className={css.chatWelcome}>
      <h1>{t('workspaceChatTitle')}</h1>
      {props.landing.empty ? <p>{t('chatEmptyWorkspace')}</p> : <div className={css.starterPrompts}>
        {(['chatPromptDue', 'chatPromptMeetings'] as const).map(key => <Button key={key} variant="outline" disabled={!!controller}
          onClick={() => { setPrompt(t(key)); composer.current?.focus() }}>{t(key)}</Button>)}
      </div>}
    </div>}
    <form onSubmit={(event) => { void submit(event) }}><label className={css.promptLabel} htmlFor="partnership-prompt">{t(!props.chatOnly && mode === 'design' ? 'designPlaceholder' : props.scope === null ? 'askPortfolio' : 'askPartner')}</label><textarea ref={composer} id="partnership-prompt" aria-describedby="partnership-prompt-hint" onKeyDown={(event) => {
      // oxlint-disable-next-line typescript/no-deprecated -- IME keyCode 229 fallback for Safari/WebKit composition.
      if (event.shiftKey || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
      if (event.key === 'Tab' && !event.altKey && !event.ctrlKey && !event.metaKey && !event.repeat
        && event.currentTarget.value === '' && placeholderKey === 'askExample' && placeholder) {
        event.preventDefault()
        setPrompt(placeholder)
        return
      }
      if (event.key !== 'Enter') return
      event.preventDefault()
      if (!event.repeat) event.currentTarget.form?.requestSubmit()
    }} rows={2} maxLength={2000} value={prompt} onChange={(e) => { setPrompt(e.target.value) }} placeholder={placeholder} />
    {transcriptMeetings.length > 0 && <div className={css.modelPicker}>
      <label htmlFor="partnership-transcript">{t('attachMeetingTranscript')}</label>
      <select id="partnership-transcript" value={attachedTranscript ? transcriptMeetingId : ''} disabled={!!controller || props.busy}
        aria-describedby={attachedTranscript ? 'partnership-transcript-help' : undefined} onChange={(e) => { selectTranscript(e.target.value) }}>
        <option value="">{t('noTranscriptAttached')}</option>
        {transcriptMeetings.map(meeting => <option key={meeting.id} value={meeting.id}>{meeting.date} · {meeting.title}</option>)}
      </select>
      {attachedTranscript && <p id="partnership-transcript-help" className={css.promptHint}>{t('transcriptProviderNotice')}</p>}
    </div>}
    <div className={css.actions}>
      <div className={css.modelPicker}>
        <label htmlFor="partnership-model">{t('chooseModel')}</label>
        <select id="partnership-model" value={configured ? selectedModel : ''} disabled={!!controller || catalog === null} onChange={(e) => {
          setSelectedModel(e.target.value)
          try {
            if (e.target.value) localStorage.setItem(modelKey, e.target.value)
            else localStorage.removeItem(modelKey)
          } catch { /* Browser storage may be disabled. */ }
        }}>
          <option value="">{t('defaultModel')}{catalog ? ` · ${catalog.default.model}` : ''}</option>
          {catalog?.groups.map(group => (
            <optgroup key={group.id} label={group.name}>
              {group.models.map(model => (
                <option key={model.id} value={JSON.stringify({ provider: group.id, model: model.id })}>{model.name}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
      <Button
        type="submit"
        variant="primary"
        aria-label={t(controller ? 'thinking' : mode === 'design' ? 'previewDashboard' : 'sendQuestion')}
        disabled={!!controller || props.busy || !prompt.trim()}
      >
        ↑
      </Button>
      {controller && <Button onClick={() => { controller.abort() }}>{t('cancel')}</Button>}
    </div>
    <p id="partnership-prompt-hint" className={`${css.promptHint} ${css.promptKeyboardHint}`}>{t('promptKeyboardHint')}</p></form>
    {error && <p role="alert" className={css.error}>{error}<br/>{t('modelSettingsHelp')}</p>}
    {turns.length > 0 && <div ref={conversation} aria-live="polite" className={css.conversation}>{turns.map(turn => <article key={turn.id}><p className={css.question}>{turn.prompt}</p><p className={css.answer}>{turn.answer}</p><small>{turn.provider} · {turn.model}</small>{turn.dashboard && <Button disabled={!!controller || props.busy} onClick={() => { setPending(turn) }}>{t('reviewLayout')}</Button>}</article>)}</div>}
    {preview && <div className={css.layoutPreview}><span className={css.badge}>{t('previewOnly')}</span><h3>{t('layoutPreview')}</h3><div className={css.previewGrid}>{(props.scope === null ? ['growth', 'health'] as const : ['summary', 'health', 'commitments'] as const).map(key => <div key={key} data-visible={preview[key]}>{t(key === 'commitments' ? 'comingUp' : key)} · {t(preview[key] ? 'visibleWidget' : 'hiddenWidget')}</div>)}{preview.touchpointDays !== null && <div>{t('touchpoints')} · {preview.touchpointDays} {t('days')}<p>{t('touchpointsMissing')}</p></div>}</div>{props.scope === null && <p>{t(preview.portfolioFocus === 'revenue' ? 'focusRevenue' : preview.portfolioFocus === 'engagement' ? 'focusEngagement' : preview.portfolioFocus === 'leads' ? 'focusLeads' : 'focusSize')} · {t(preview.group)}</p>}{props.scope !== null && <ul className={css.previewOptions}>{previewOptions(preview, t).map(([name, value]) => <li key={name}>{name} · {value}</li>)}</ul>}<div className={css.actions}><Button variant="primary" disabled={props.busy} onClick={() => { void apply(preview, pending.prompt) }}>{t('applyDashboard')}</Button><Button onClick={() => { setPending(null) }}>{t('discardPreview')}</Button></div></div>}
    {!props.chatOnly && <details className={css.history}><summary>{t('dashboardHistory')}</summary><div className={css.actions}><Button disabled={props.busy || !props.versions.length} onClick={() => { const previous = props.versions[0]; if (previous) void apply(previous.view, t('undoLayout')) }}>{t('undoLayout')}</Button><Button disabled={props.busy} onClick={() => { void apply(defaultDashboard(), t('restore')) }}>{t('restore')}</Button></div>{props.versions.length === 0 && <p>{t('noVersions')}</p>}{props.versions.map(version => <div className={css.historyRow} key={version.id}><div>{t('beforeChange')} {version.name}<small>{new Date(version.createdAt).toLocaleString()}</small></div><Button disabled={props.busy} onClick={() => { void apply(version.view, t('restoredVersion')) }}>{t('restoreVersion')}</Button></div>)}</details>}
  </section>
}
