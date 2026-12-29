/** Fields shared by suggested-task forms: owner, editable task name, and the transcript lines a meeting suggestion came from. */
import { useState } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { ACTION_ITEM_TITLE_MAX } from '../meeting-summary.ts'
import type { ContextLine } from '../meeting-summary.ts'
import css from './workspace.module.css'

type Translate = PropsLocale<'partnerds'>['t']

/** Owner select for a suggested task.
 * @param props - Current owner, change handler, disabled state, whether the label is for screen readers only, and translate.
 * @returns The labelled select.
 */
export function OwnerField({ value, onChange, disabled, hideLabel = false, t }: {
  value: 'us' | 'partner'
  onChange: (owner: 'us' | 'partner') => void
  disabled: boolean
  hideLabel?: boolean
  t: Translate
}) {
  return <label>{hideLabel ? <span className={css.srOnly}>{t('owner')}</span> : t('owner')}
    <select value={value} disabled={disabled} onChange={(event) => { onChange(event.target.value as 'us' | 'partner') }}>
      <option value="us">{t('us')}</option>
      <option value="partner">{t('partner')}</option>
    </select>
  </label>
}

/** Editable name of a suggested task, so the user can reword it before adding it.
 * @param props - Current name, change handler, disabled state, whether the label is for screen readers only, and translate.
 * @returns The labelled text input, limited to the action item title length.
 */
export function TaskTitleField({ value, onChange, disabled, hideLabel = false, t }: {
  value: string
  onChange: (title: string) => void
  disabled: boolean
  hideLabel?: boolean
  t: Translate
}) {
  return <label className={css.suggestionTitle}>{hideLabel ? <span className={css.srOnly}>{t('taskTitle')}</span> : t('taskTitle')}
    <Input value={value} maxLength={ACTION_ITEM_TITLE_MAX} disabled={disabled} onChange={(event) => { onChange(event.target.value) }} />
  </label>
}

/** What Show in transcript needs for one action item. */
export interface Peek { load: () => Promise<string>; open: () => Promise<void>; quote: string | null }

const messageOf = (caught: unknown): string => caught instanceof Error ? caught.message : String(caught)

/** Show in transcript: the transcript lines around an item's quote, loaded once, with Open full transcript.
 * @param props - The item's transcript loaders and quote, whether the toggle is a small text link for dense lists, and translate.
 * @returns The toggle button and, while open, the matching lines or a not-found note with the quote.
 */
export function TranscriptPeek({ peek, compact = false, t }: { peek: Peek; compact?: boolean; t: Translate }) {
  const [lines, setLines] = useState<ContextLine[] | null>(null)
  const [showing, setShowing] = useState(false)
  const [contextError, setContextError] = useState<string | null>(null)
  const toggle = async () => {
    if (showing) { setShowing(false); return }
    setShowing(true)
    if (lines !== null) return
    setContextError(null)
    try { setLines((JSON.parse(await peek.load()) as { lines: ContextLine[] }).lines) } catch (caught) {
      setContextError(messageOf(caught))
    }
  }
  const open = async () => {
    setContextError(null)
    try { await peek.open() } catch (caught) { setContextError(messageOf(caught)) }
  }
  return <>
    {compact
      ? <button type="button" className={css.textLink} aria-expanded={showing} onClick={() => { void toggle() }}>
        {t(showing ? 'hideTranscript' : 'showInTranscript')}
      </button>
      : <Button aria-expanded={showing} onClick={() => { void toggle() }}>{t(showing ? 'hideTranscript' : 'showInTranscript')}</Button>}
    {showing && <div className={css.transcriptContext}>
      {contextError !== null && <p role="alert" className={css.fieldError}>{contextError}</p>}
      {lines === null && contextError === null && <p className={css.summaryHint}>{t('transcriptLoading')}</p>}
      {lines !== null && lines.length === 0 && <>
        <p className={css.summaryHint}>{t('transcriptNoMatch')}</p>
        {peek.quote !== null && <blockquote>{peek.quote}</blockquote>}
      </>}
      {lines !== null && lines.length > 0 && <ol aria-label={t('transcriptExcerpt')}>
        {lines.map((line, index) => <li key={index}>{line.match ? <mark>{line.text}</mark> : line.text}</li>)}
      </ol>}
      <Button onClick={() => { void open() }}>{t('openTranscript')}</Button>
    </div>}
  </>
}
