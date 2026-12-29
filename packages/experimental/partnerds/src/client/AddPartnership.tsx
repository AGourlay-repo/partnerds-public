/**
 * Add Partnership walkthrough: name the partner, then upload an agreement, paste another AI's answer, or start blank.
 * Nothing is saved before the user creates the dashboard.
 */
import { useEffect, useRef, useState } from 'react'
import type { MutableRefObject } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button, Input, Modal, writeClipboard } from '@deepseek-ai/dsh-client-ui-primitives'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import type { AgreementExtraction } from '../agreement-context.ts'
import { agreementProposal, withoutEvidence } from '../agreement-proposal.ts'
import { createPartnership } from '../domain.ts'
import type { AgreementProposal, CalendarDate, Partnership, PartnershipId } from '../domain.ts'
import { PARTNERSHIP_NAME_MAX, defaultDashboard } from '../schema.ts'
import type { DashboardView } from '../schema.ts'
import { AgreementReview } from './AgreementReview.tsx'
import { PartnerdsMarkAnimated } from './PartnerdsMarkAnimated.tsx'
import type { Injected } from './props.ts'
import css from './workspace.module.css'

interface Props extends PropsLocale<'partnerds'> {
  open: boolean
  /** Example mode: only a blank start is offered, because example partners cannot store files. */
  examples: boolean
  today: CalendarDate
  busy: boolean
  readAgreementDraft: Injected['readAgreementDraft']
  extractAgreementDraft: Injected['extractAgreementDraft']
  extractContextDraft: Injected['extractContextDraft']
  attachReviewed: Injected['attachReviewed']
  /** Save the new partnership and its Overview sections in one write; resolves false when the save did not happen. */
  create: (record: Partnership, view: DashboardView) => Promise<boolean>
  /** Called after a successful create, with the new partnership id. */
  onCreated: (id: PartnershipId) => void
  onClose: () => void
}
type Translator = Props['t']

/** Where the proposal comes from; an upload carries the id its stored agreement will use. */
type Source = { kind: 'upload'; file: File; agreementId: string } | { kind: 'paste'; text: string }
/** One read result waiting for review. */
interface Reviewing {
  draft: Partnership
  proposal: AgreementProposal
  extraction: AgreementExtraction
  /** The uploaded file to store with the dashboard; null for pasted text. */
  upload: { agreementId: string; name: string; base64: string } | null
  found: string
}
type Stage =
  | { step: 'start' }
  | { step: 'paste' }
  | { step: 'reading' }
  | { step: 'problem'; source: Source; message: string; failed: Failed; timedOut?: boolean }
  | { step: 'review'; reviewing: Reviewing }
/** Which stage of a read failed: reading the file locally, or extracting with the AI provider. */
type Failed = 'read' | 'extract'
type Sections = Pick<DashboardView, 'commitments' | 'summary' | 'health'>
/** A dashboard that exists although its agreement file was not stored; `attach` repeats the store with the same agreement id. */
interface Failure { id: PartnershipId; message: string; attach: () => Promise<string> }
/** What the dialog needs to know to decide whether closing is allowed. */
interface Guard { saving: boolean; review: boolean }

/* oxlint-disable typescript/no-non-null-assertion -- the class name is defined in workspace.module.css */
const nameInput = css.addNameInput!
/* oxlint-enable typescript/no-non-null-assertion */

/**
 * The longest the walkthrough waits for a read before giving up. The Host stops an agreement reading after four minutes by default;
 * this outer limit means a request that never answers at all (a dropped connection, a stuck provider) still ends in the
 * problem step instead of leaving the reading screen up forever.
 */
export const READ_DEADLINE_MS = 300_000
/** How long a step runs before the reading screen shows its elapsed time and the "this can take a while" note. */
export const SLOW_STEP_MS = 10_000

/** Format whole seconds as m:ss. */
const clock = (ms: number): string => {
  const seconds = Math.floor(ms / 1000)
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)

function readBase64(file: File, message: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = reader.result as string // `readAsDataURL` always produces a string
      resolve(result.slice(result.indexOf(',') + 1))
    }
    reader.onerror = () => { reject(new Error(message)) }
    reader.readAsDataURL(file)
  })
}

interface ReviewStepProps extends Pick<Props, 'busy' | 'create' | 'attachReviewed' | 'onCreated'> {
  reviewing: Reviewing
  saving: boolean
  setSaving: (saving: boolean) => void
  onAttachFailed: (failure: Failure) => void
  /** Return to the start step, keeping the entered name. */
  onBack: () => void
  /** Create a blank partnership with the entered name instead. */
  onBlank: () => void
  blocked: boolean
  t: Translator
}

/** Section suggestions above the shared review; the dashboard is created, and any agreement file stored, only from its primary button. */
function ReviewStep({
  reviewing, saving, setSaving, busy, create, attachReviewed, onCreated, onAttachFailed, onBack, onBlank, blocked, t,
}: ReviewStepProps) {
  const { draft, proposal, extraction, upload, found } = reviewing
  const [sections, setSections] = useState<Sections>({ commitments: true, summary: proposal.summary !== null, health: false })
  const stored = JSON.stringify(extraction)
  const attach = upload
    ? (id: PartnershipId) => attachReviewed(id, upload.agreementId, upload.name, upload.base64, stored)
    : null
  const save = async (record: Partnership): Promise<boolean> => {
    setSaving(true)
    try {
      if (!await create(record, { ...defaultDashboard(), ...sections })) return false
      if (attach) {
        try {
          await attach(record.id)
        } catch (error) {
          onAttachFailed({ id: record.id, message: messageOf(error), attach: () => attach(record.id) })
          return true
        }
      }
      onCreated(record.id)
      return true
    } finally { setSaving(false) }
  }
  const toggle = (key: keyof Sections, label: string) => <label className={css.reviewItem}>
    <input type="checkbox" checked={sections[key]} disabled={busy || saving} onChange={() => { setSections({ ...sections, [key]: !sections[key] }) }} />
    <span>{label}</span>
  </label>
  const sectionToggles = <>
    {toggle('commitments', t('showComingUp'))}
    {toggle('summary', t('showSummary'))}
    {toggle('health', t('showHealth'))}
  </>
  return <>
    {!proposal.review && <>
      <p>{found}</p>
      <fieldset className={css.reviewGroup}>
        <legend>{t('dashboardSections')}</legend>
        {sectionToggles}
      </fieldset>
    </>}
    <AgreementReview key={proposal.id} partner={draft} proposal={proposal} busy={busy || saving} submitKey="createDashboard" helpKey="createHelp" save={save} t={t} />
    {proposal.review && <details className={css.disclosure}>
      <summary>{t('dashboardSections')}</summary>
      {sectionToggles}
    </details>}
    <div className={css.actions}>
      <Button onClick={onBack}>{t('back')}</Button>
      <Button disabled={blocked || saving} onClick={onBlank}>{t('addBlank')}</Button>
    </div>
  </>
}

interface WalkthroughProps extends Props {
  request: MutableRefObject<AbortController | null>
  close: () => void
  onGuard: (guard: Guard) => void
}

function Walkthrough({
  examples, today, busy, readAgreementDraft, extractAgreementDraft, extractContextDraft, attachReviewed, create, onCreated,
  request, close, onGuard, t,
}: WalkthroughProps) {
  const [stage, setStage] = useState<Stage>({ step: 'start' })
  const [name, setName] = useState('')
  const [text, setText] = useState('')
  const [copied, setCopied] = useState(false)
  const [progress, setProgress] = useState<{ done: string[]; current: string | null }>({ done: [], current: null })
  const [elapsed, setElapsed] = useState(0)
  const [saving, setSaving] = useState(false)
  const [attachFailure, setAttachFailure] = useState<Failure | null>(null)
  const flow = useRef<HTMLDivElement>(null)
  const firstRender = useRef(true)
  useEffect(() => () => { request.current?.abort() }, [request])
  const reviewing = stage.step === 'review'
  useEffect(() => {
    onGuard({ saving, review: reviewing })
    return () => { onGuard({ saving: false, review: false }) }
  }, [onGuard, saving, reviewing])
  // The first step focuses its name input; later steps move focus to their heading, or failing that their first control.
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return }
    const heading = flow.current?.querySelector<HTMLElement>('h3')
    heading?.setAttribute('tabindex', '-1')
    const control = 'button:not(:disabled), input:not(:disabled), textarea:not(:disabled)'
    const target = heading ?? flow.current?.querySelector<HTMLElement>(control)
    target?.focus()
  }, [stage.step, attachFailure])
  // The current step's elapsed time, so a slow AI answer reads as working rather than frozen.
  const reading = stage.step === 'reading'
  useEffect(() => {
    setElapsed(0)
    if (!reading || progress.current === null) return
    const started = Date.now()
    const timer = setInterval(() => { setElapsed(Date.now() - started) }, 1000)
    return () => { clearInterval(timer) }
  }, [reading, progress.current])
  const trimmed = name.trim()
  const blocked = busy || saving || trimmed === ''

  const startBlank = async () => {
    const record: Partnership = { ...createPartnership(randomUUID() as PartnershipId, trimmed, today), example: examples }
    setSaving(true)
    try {
      if (await create(record, defaultDashboard())) onCreated(record.id)
    } finally { setSaving(false) }
  }

  const run = async (source: Source) => {
    const controller = new AbortController()
    request.current = controller
    const { signal } = controller
    const done: string[] = []
    const advance = (finished: string, next: string | null) => {
      done.push(finished)
      setProgress({ done: [...done], current: next })
    }
    setProgress({ done: [], current: t(source.kind === 'upload' ? 'readingAgreement' : 'readingContext') })
    setStage({ step: 'reading' })
    let failed: Failed = source.kind === 'upload' ? 'read' : 'extract'
    // Give up on a read that never answers. Aborting makes any late answer or error below return without changing the screen.
    const deadline = setTimeout(() => {
      if (signal.aborted) return
      controller.abort()
      setStage({ step: 'problem', source, message: t('readTimedOutDetails', { time: clock(READ_DEADLINE_MS) }), failed, timedOut: true })
    }, READ_DEADLINE_MS)
    try {
      const draft = createPartnership(randomUUID() as PartnershipId, trimmed, today)
      let extraction: AgreementExtraction
      let proposal: AgreementProposal
      let upload: Reviewing['upload'] = null
      if (source.kind === 'upload') {
        const base64 = await readBase64(source.file, t('fileReadError'))
        const read = JSON.parse(await readAgreementDraft(base64, signal)) as { pages: string[] }
        if (signal.aborted) return
        advance(t('readPages', { count: read.pages.length }), t('findingItems'))
        failed = 'extract'
        extraction = (JSON.parse(await extractAgreementDraft(trimmed, base64, signal)) as { extraction: AgreementExtraction }).extraction
        proposal = agreementProposal(draft, source.agreementId, extraction)
        upload = { agreementId: source.agreementId, name: source.file.name, base64 }
      } else {
        extraction = (JSON.parse(await extractContextDraft(trimmed, source.text, signal)) as { extraction: AgreementExtraction }).extraction
        proposal = withoutEvidence(agreementProposal(draft, `context-${randomUUID()}`, extraction))
      }
      if (signal.aborted) return
      const found = t('foundItems', { deliverables: proposal.deliverables.length, tasks: proposal.commitments.length })
      advance(found, null)
      setStage({ step: 'review', reviewing: { draft, proposal, extraction, upload, found } })
    } catch (error) {
      if (!signal.aborted) setStage({ step: 'problem', source, message: messageOf(error), failed })
    } finally {
      clearTimeout(deadline)
    }
  }

  const copy = async () => {
    if (await writeClipboard(t('contextPrompt', { name: trimmed }))) setCopied(true)
  }

  const retryAttach = async (failure: Failure) => {
    setSaving(true)
    try {
      await failure.attach()
      onCreated(failure.id)
    } catch (error) {
      setAttachFailure({ ...failure, message: messageOf(error) })
    } finally { setSaving(false) }
  }

  const body = () => {
    if (attachFailure) {
      return <>
        <p role="alert">{t('attachAfterCreateFailed', { message: attachFailure.message })}</p>
        <div className={css.actions}>
          <Button disabled={saving} onClick={() => { void retryAttach(attachFailure) }}>{t('retryAttach')}</Button>
          <Button variant="primary" disabled={saving} onClick={() => { onCreated(attachFailure.id) }}>{t('openNewDashboard')}</Button>
        </div>
      </>
    }
    if (stage.step === 'start') {
      return <>
        <label className={css.addName}>{t('addNameHelp')}<Input className={nameInput} value={name} autoFocus onChange={(event) => { setName(event.target.value) }} maxLength={PARTNERSHIP_NAME_MAX} /></label>
        <div className={css.choices}>
          {!examples && <label className={css.choice} data-disabled={blocked}>
            <strong>{t('addUpload')}</strong><span>{t('addUploadHelp')}</span>
            <input
              type="file" accept="application/pdf,.pdf" aria-label={t('addUpload')} disabled={blocked}
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void run({ kind: 'upload', file, agreementId: randomUUID() })
              }}
            />
          </label>}
          {!examples && <button type="button" className={css.choice} disabled={blocked} onClick={() => { setStage({ step: 'paste' }) }}>
            <strong>{t('addPaste')}</strong><span>{t('addPasteHelp')}</span>
          </button>}
          <button type="button" className={css.choice} disabled={blocked} onClick={() => { void startBlank() }}>
            <strong>{t('addBlank')}</strong><span>{t('addBlankHelp')}</span>
          </button>
        </div>
        {examples && <p>{t('addExamplesBlankOnly')}</p>}
        <div className={css.actions}><Button onClick={close}>{t('cancel')}</Button></div>
      </>
    }
    if (stage.step === 'paste') {
      return <>
        <p className={css.pasteIntro}>{t('pasteIntro')}</p>
        <textarea className={css.promptBox} readOnly rows={8} aria-label={t('copyPrompt')} value={t('contextPrompt', { name: trimmed })} />
        <div className={css.actions}><Button variant="outline" onClick={() => { void copy() }}>{copied ? t('copied') : t('copyPrompt')}</Button></div>
        <label className={css.addName}>{t('pasteAnswer')}<textarea rows={8} value={text} onChange={(event) => { setText(event.target.value) }} /></label>
        <div className={css.actions}>
          <Button onClick={() => { setStage({ step: 'start' }) }}>{t('back')}</Button>
          <Button variant="primary" disabled={text.trim() === ''} onClick={() => { void run({ kind: 'paste', text }) }}>{t('continue')}</Button>
        </div>
      </>
    }
    if (stage.step === 'reading') {
      return <div className={css.reading}>
        <PartnerdsMarkAnimated className={css.readingMark} />
        <h3>{trimmed}</h3>
        <div role="status" aria-live="polite">
          <ul className={css.stages}>
            {progress.done.map(label => <li key={label} data-done="true">{label}</li>)}
            {progress.current && <li>
              {progress.current}
              {elapsed >= SLOW_STEP_MS && <span className={css.stageTime}> {clock(elapsed)}</span>}
            </li>}
          </ul>
          {elapsed >= SLOW_STEP_MS && progress.current === t('findingItems') && <p className={css.stageNote}>{t('findingItemsSlow')}</p>}
        </div>
        <div className={css.actions}><Button onClick={close}>{t('cancel')}</Button></div>
      </div>
    }
    if (stage.step === 'problem') {
      return <>
        <p>{t(stage.timedOut ? 'readTimedOut' : stage.failed === 'read' ? 'readFileProblem' : 'readProblem')}</p>
        <details className={css.disclosure}><summary>{t(stage.failed === 'read' || stage.timedOut ? 'readFileDetails' : 'readProblemDetails')}</summary><p>{stage.message}</p></details>
        <div className={css.actions}>
          {(stage.failed === 'extract' || stage.timedOut) && <Button variant="primary" onClick={() => { void run(stage.source) }}>{t('tryAgain')}</Button>}
          <Button disabled={busy || saving} onClick={() => { void startBlank() }}>{t('addBlank')}</Button>
          <Button onClick={() => { setStage({ step: 'start' }) }}>{t('back')}</Button>
        </div>
      </>
    }
    return <ReviewStep
      reviewing={stage.reviewing} saving={saving} setSaving={setSaving} busy={busy} create={create}
      attachReviewed={attachReviewed} onCreated={onCreated}
      onAttachFailed={setAttachFailure} t={t} blocked={busy || saving}
      onBack={() => { setStage({ step: 'start' }) }} onBlank={() => { void startBlank() }}
    />
  }
  return <div className={css.addFlow} ref={flow}>{body()}</div>
}

/** Render the Add Partnership dialog.
 * @param props - Open state, read and store commands, and the create and close callbacks.
 * @returns Nothing while closed; otherwise the walkthrough in a modal. Closing at any step aborts in-flight reads and creates
 * nothing; the walkthrough state is dropped whenever the dialog is closed.
 */
export function AddPartnership(props: Props) {
  const { open, onClose, t } = props
  const request = useRef<AbortController | null>(null)
  const [guard, setGuard] = useState<Guard>({ saving: false, review: false })
  // A save in progress cannot be interrupted: its outcome (including a failed file store) must still be shown.
  const close = () => {
    if (guard.saving) return
    request.current?.abort()
    onClose()
  }
  /* oxlint-disable typescript/no-non-null-assertion -- both class names are defined in workspace.module.css */
  const [dialog, content] = [css.addDialog!, css.addContent!]
  /* oxlint-enable typescript/no-non-null-assertion */
  return <Modal
    open={open} onClose={close} closeOnMask={!guard.review} title={t('addTitle')} closeLabel={t('close')} className={dialog} contentClassName={content}
  >
    <Walkthrough {...props} request={request} close={close} onGuard={setGuard} />
  </Modal>
}
