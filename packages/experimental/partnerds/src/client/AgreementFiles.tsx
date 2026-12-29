/**
 * Agreement uploads for one partnership: the file chooser, source-backed overviews, and the review that adds agreement items to the
 * dashboard.
 */
import { useEffect, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { fullDate } from './format.ts'
import type { Injected } from './props.ts'
import css from './workspace.module.css'
import type { AgreementExtraction, AgreementReport } from '../agreement-context.ts'
import { agreementOverview } from '../agreement-overview.ts'
import { agreementProposal } from '../agreement-proposal.ts'
import type { Partnership } from '../domain.ts'
import { AgreementReview } from './AgreementReview.tsx'

interface Item { id: string; name: string; createdAt: string; bytes: number; report?: AgreementReport }
interface Props extends PropsLocale<'partnerds'> {
  partner: Partnership
  /** True while a portfolio save is in progress. */
  busy: boolean
  /** Save an updated partnership; resolves false when the save did not happen. */
  update: (record: Partnership) => Promise<boolean>
  /** Open the Agreement tab with the given agreement's review already open. */
  onReview: (id: string) => void
  files: Injected['files']
  attach: Injected['attach']
  processAgreement: Injected['processAgreement']
  compact: boolean
}
type Translator = Props['t']
type Fact = AgreementExtraction['items'][number]

const pageLabels = {
  readable: 'pageReadable', sparse: 'pageSparse', 'suspected-scanned': 'pageScanned', failed: 'pageFailed',
} as const

function ReadingCoverage({ report, t }: { report: AgreementReport; t: Translator }) {
  const states = report.pageStates
  if (states === undefined) return null
  const incomplete = states.some(state => state.status === 'suspected-scanned' || state.status === 'failed')
  const sparse = states.some(state => state.status === 'sparse')
  return <details className={css.factEvidence}>
    <summary>{t('readingCoverage')}</summary>
    <p>{t(incomplete ? 'readingIncomplete' : sparse ? 'readingSparse' : 'readingComplete')}</p>
    <ul>{states.map(state => <li key={state.page}>
      {t('pageReading', { page: state.page, status: t(pageLabels[state.status]) })}
      {state.error && <span> · {state.error}</span>}
    </li>)}</ul>
  </details>
}

function Evidence({ fact, t }: { fact: Fact; t: Translator }) {
  return <details className={css.factEvidence}><summary>{t('source', { page: fact.page })}</summary><blockquote>{fact.quote}</blockquote></details>
}

function FactList({ facts, empty, t }: { facts: Fact[]; empty: string; t: Translator }) {
  if (facts.length === 0) return <p className={css.muted}>{empty}</p>
  return <ul className={css.factList}>{facts.map((fact, index) => <li key={fact.title + index}>
    <strong>{fact.title}</strong>
    {(fact.due || fact.timing) && <span>{fact.due ? fullDate(fact.due) : fact.timing}</span>}
    <Evidence fact={fact} t={t}/>
  </li>)}</ul>
}

function AgreementOverview({ partnerName, extraction, t }: { partnerName: string; extraction: AgreementExtraction; t: Translator }) {
  const overview = agreementOverview(partnerName, extraction)
  const responsibilityCount = overview.ours.length + overview.partner.length + overview.shared.length
  const term = overview.term.start && overview.term.end ? t('dateRange', { start: fullDate(overview.term.start), end: fullDate(overview.term.end) }) : overview.term.start ? fullDate(overview.term.start) : overview.term.end ? fullDate(overview.term.end) : t('notSpecified')
  return <div className={css.agreementOverview}>
    <div className={css.agreementIntro}><div><span className={css.badge}>{t('agreementSourceTruth')}</span><p>{extraction.summary}</p></div><dl className={css.agreementStats}>
      <div><dt>{t('contractValue')}</dt><dd>{overview.value ?? t('notSpecified')}</dd></div>
      <div><dt>{t('agreementTerm')}</dt><dd>{term}</dd></div>
      <div><dt>{t('extractedItems')}</dt><dd>{responsibilityCount}</dd></div>
    </dl></div>
    <section className={css.agreementSection}><h3>{t('datedTimeline')}</h3>
      {overview.milestones.length === 0 ? <p className={css.muted}>{t('notSpecified')}</p> : <ol className={css.timeline}>
        {overview.milestones.map((fact, index) => <li key={fact.title + index}>
          <time dateTime={fact.due}>{fullDate(fact.due)}</time><strong>{fact.title}</strong><Evidence fact={fact} t={t}/>
        </li>)}
      </ol>}
      {overview.relative.length > 0 && <details className={css.relativeTiming}><summary>{t('labelWithCount', { label: t('relativeTiming'), count: overview.relative.length })}</summary><FactList facts={overview.relative} empty={t('notSpecified')} t={t}/></details>}
    </section>
    <section className={css.agreementSection}><div className={css.responsibilityGrid}>
      <div><h3>{t('ourDeliverables')}</h3><FactList facts={overview.ours} empty={t('noPartyDeliverables')} t={t}/></div>
      <div><h3>{t('partnerDeliverables', { partner: partnerName })}</h3><FactList facts={overview.partner} empty={t('noPartyDeliverables')} t={t}/></div>
    </div>{overview.shared.length > 0 && <details className={css.sharedFacts}><summary>{t('labelWithCount', { label: t('sharedDeliverables'), count: overview.shared.length })}</summary><FactList facts={overview.shared} empty={t('noPartyDeliverables')} t={t}/></details>}
    </section>
  </div>
}

/** Show a native file picker, persisted originals, and the review that adds agreement items to the dashboard.
 * @param props - Partnership, its save command, and attachment commands.
 * @returns Attachment list, agreement overview and review, or only the agreements still waiting when `compact`.
 */
export function AgreementFiles({ partner, busy, update, onReview, files, attach, processAgreement, compact, t }: Props) {
  const [items, setItems] = useState<Item[]>([])
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [processing, setProcessing] = useState(false)
  const [reviewing, setReviewing] = useState<string | null>(null)
  const process = async (id: string, review = false) => {
    setProcessing(true); setError('')
    try {
      const report: AgreementReport = JSON.parse(await processAgreement(partner.id, id, review, new AbortController().signal))
      setItems(current => current.map(item => item.id === id ? { ...item, report } : item))
    } catch (error) { setError(String(error)) }
    finally { setProcessing(false) }
  }
  useEffect(() => {
    let live = true
    if (!partner.example) void files(partner.id, null)
      .then((json) => { if (live) setItems(JSON.parse(json)) })
      .catch((error) => { if (live) setError(String(error)) })
    return () => { live = false }
  }, [partner.id, partner.example, files])
  const upload = async (file: File) => {
    setUploading(true); setError('')
    try {
      const encoded = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          const result = String(reader.result)
          resolve(result.slice(result.indexOf(',') + 1))
        }
        reader.onerror = () => reject(new Error(t('fileReadError')))
        reader.readAsDataURL(file)
      })
      const added: Item = JSON.parse(await attach(partner.id, file.name, encoded))
      setItems(current => [...current, added])
      await process(added.id)
    } catch (error) { setError(String(error)) }
    finally { setUploading(false) }
  }
  const download = async (item: Item) => {
    try {
      const original = JSON.parse(await files(partner.id, item.id)) as { base64: string }
      const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(original.base64), char => char.charCodeAt(0))], { type: 'application/pdf' }))
      const link = document.createElement('a'); link.href = url; link.download = item.name; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch (error) { setError(String(error)) }
  }
  const waiting = (item: Item) => item.report?.status !== 'ready' || !item.report.reviewed
  const shown = compact ? items.filter(waiting) : items
  if (compact && shown.length === 0 && !error) return null
  return <section className={css.panel}>
    <h2>{t(compact ? 'agreementsToReview' : 'attachedAgreements')}</h2>
    {!compact && <><p>{t(partner.example ? 'attachmentExample' : 'attachmentHelp')}</p>{!partner.example && <label className={css.filePicker}>{t(uploading ? 'saving' : 'browseAgreement')}<input type="file" accept="application/pdf,.pdf" disabled={uploading || processing} onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); event.target.value = '' }} /></label>}</>}
    {processing && <p role="status">{t('processingAgreement')}</p>}
    {error && <p role="alert">{error}</p>}
    {shown.map((item) => {
      const report = item.report
      const ready = report?.status === 'ready' ? report : null
      const open = reviewing === item.id
      const status = ready ? t(ready.reviewed ? 'reviewedAgreement' : compact ? 'readyToReview' : 'unreviewedAgreement') : report?.error
      const action = !ready
        ? <Button disabled={processing || uploading} onClick={() => { void process(item.id) }}>{t('processAgreement')}</Button>
        : compact
          ? <Button onClick={() => { setReviewing(item.id); onReview(item.id) }}>{t('reviewNow')}</Button>
          : <Button aria-expanded={open} disabled={processing} onClick={() => { setReviewing(open ? null : item.id) }}>
            {t(ready.reviewed ? 'reviewAgain' : 'reviewForDashboard')}
          </Button>
      return <article className={css.agreementDocument} key={item.id}>
        <div className={css.documentBar}>
          <div><strong>{item.name}</strong><span>{status}</span></div>
          <div className={css.actions}>
            {!compact && <Button onClick={() => { void download(item) }}>{t('downloadOriginal')}</Button>}
            {action}
          </div>
        </div>
        {!compact && open && ready?.extraction && <AgreementReview
          partner={partner} proposal={agreementProposal(partner, item.id, ready.extraction)} busy={busy} save={update} t={t}
          {...ready.reviewed ? {} : { onDismiss: () => { setReviewing(null); void process(item.id, true) } }}
          onSaved={() => { if (!ready.reviewed) void process(item.id, true) }} />}
        {!compact && ready?.extraction && <AgreementOverview partnerName={partner.name} extraction={ready.extraction} t={t}/>}
        {report && (!compact || !ready) && <ReadingCoverage report={report} t={t} />}
      </article>
    })}
  </section>
}
