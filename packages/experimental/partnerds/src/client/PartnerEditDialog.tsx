/** Edit partnership dialog: logo and website, name, group, summary, stage, attention, and contacts, saved together as one record.
 * Marked as an internal working group, it edits a purpose, meeting rhythm, and teammates in place of stage and attention. */
import { useState } from 'react'
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { randomUUID } from '@deepseek-ai/dsh-util-crypto'
import { parseAnnualValue, PARTNER_GROUP_MAX, stageAt, websiteUrl, WORKING_GROUP_TEXT_MAX } from '../domain.ts'
import type { Attention, CalendarDate, PartnerLogo, Partnership, Stage } from '../domain.ts'
import { PARTNERSHIP_NAME_MAX } from '../schema.ts'
import { Shell } from './EditDialogs.tsx'
import type { DialogProps } from './EditDialogs.tsx'
import { LogoField, logoProblemText } from './PartnerLogo.tsx'
import type { PendingLogo } from './PartnerLogo.tsx'
import type { Injected } from './props.ts'
import { TeammatesField, teammateDrafts, teammatesFrom } from './WorkingGroup.tsx'
import css from './workspace.module.css'

const STAGES = ['prospect', 'active', 'renewal', 'closed'] as const satisfies readonly Stage[]
const ATTENTIONS = ['unknown', 'on-track', 'needs-attention', 'at-risk'] as const satisfies readonly Attention[]

interface PartnerEditProps extends DialogProps {
  today: CalendarDate
  findLogos: Injected['findLogos']
  saveLogo: Injected['saveLogo']
  logoImage: Injected['logoImage']
  /** Group names already in use, offered as suggestions. */
  groups?: readonly string[]
}

/** Edit one partnership; a newly chosen logo is saved to the partnership folder only when the whole form saves.
 * @param props - Partnership, record save, logo Remote calls, and close action.
 * @returns Modal dialog.
 */
export function PartnerEditDialog({
  partner, busy, save, onClose, t, today, findLogos, saveLogo, logoImage, groups = [],
}: PartnerEditProps) {
  const [website, setWebsite] = useState(partner.website ?? '')
  const [readingLogo, setReadingLogo] = useState(false)
  const [pending, setPending] = useState<PendingLogo>({ kind: 'keep' })
  const [name, setName] = useState(partner.name)
  const [group, setGroup] = useState(partner.group ?? '')
  const [summary, setSummary] = useState(partner.summary)
  const [stage, setStage] = useState<Stage>(stageAt(partner, today) ?? 'prospect')
  const [status, setStatus] = useState<Attention>(partner.attention.status)
  const [reason, setReason] = useState(partner.attention.reasons.join('\n'))
  const [internal, setInternal] = useState(partner.workingGroup !== null)
  const [meets, setMeets] = useState(partner.workingGroup?.meets ?? '')
  const [teammates, setTeammates] = useState(() => teammateDrafts(partner.workingGroup?.teammates ?? []))
  const [contacts, setContacts] = useState(() => teammateDrafts(partner.contacts))
  const [annualValue, setAnnualValue] = useState(() => partner.annualValue === null ? '' : String(partner.annualValue))

  const submit = (): Partnership | string => {
    if (!name.trim()) return t('nameRequired')
    if (name.trim().length > PARTNERSHIP_NAME_MAX) return t('titleTooLong', { max: PARTNERSHIP_NAME_MAX })
    let site: string | null = null
    if (website.trim()) { try { site = websiteUrl(website) } catch { return t('logoInvalid') } }
    const shared = {
      ...partner, name: name.trim(), group: group.trim() || null, website: site, logo: pending.kind === 'remove' ? null : partner.logo,
      summary, summaryEvidence: summary === partner.summary ? partner.summaryEvidence : null,
    }
    // A working group keeps its stored stage and attention untouched, so unmarking it later restores them.
    if (internal) {
      const people = teammatesFrom(teammates, t)
      return typeof people === 'string' ? people : { ...shared, workingGroup: { meets: meets.trim() || null, teammates: people } }
    }
    const reasons = reason.split('\n').map(value => value.trim()).filter(Boolean)
    if (status !== 'unknown' && reasons.length === 0) return t('reasonRequired')
    let yearly: number | null = null
    try { yearly = parseAnnualValue(annualValue) } catch { return t('annualValueInvalid') }
    const people = teammatesFrom(contacts, t, 'contacts')
    if (typeof people === 'string') return people
    return {
      ...shared, workingGroup: null, contacts: people, annualValue: yearly,
      attention: { status, reasons: status === 'unknown' ? [] : reasons },
      stageHistory: stage === stageAt(partner, today) ? partner.stageHistory : [...partner.stageHistory, { date: today, stage }],
    }
  }
  /** Save a chosen image to the partnership folder first, so the record never names a file that was not written. */
  const persist = async (record: Partnership): Promise<boolean> => {
    if (pending.kind !== 'image') return save(record)
    let logo: PartnerLogo
    try { logo = JSON.parse(await saveLogo(partner.id, pending.base64, pending.sourceUrl)) as PartnerLogo } catch (caught) {
      throw new Error(logoProblemText(caught, t), { cause: caught })
    }
    return save({ ...record, logo })
  }

  return <Shell title={t('edit')} busy={busy || readingLogo} submit={submit} removal={null} save={persist} onClose={onClose} t={t}>
    {!partner.example && <LogoField partner={partner} website={website} onWebsite={setWebsite} pending={pending} onPending={setPending}
      disabled={busy || readingLogo} onReading={setReadingLogo} findLogos={findLogos} logoImage={logoImage} t={t} />}
    <label>{t('name')}<Input autoFocus value={name} maxLength={PARTNERSHIP_NAME_MAX} onChange={(event) => { setName(event.target.value) }} /></label>
    <label>{t('group')}<Input value={group} maxLength={PARTNER_GROUP_MAX} placeholder={t('groupHelp')} list="partnerds-groups" onChange={(event) => { setGroup(event.target.value) }} /></label>
    <datalist id="partnerds-groups">{groups.map(item => <option key={item} value={item} />)}</datalist>
    <label className={css.checkRow}>
      <input type="checkbox" checked={internal} aria-label={t('internalGroup')} aria-describedby="partnerds-internal-help"
        onChange={(event) => { setInternal(event.target.checked) }} />
      <span>{t('internalGroup')}<small id="partnerds-internal-help">{t('internalGroupHelp')}</small></span></label>
    <label>{t(internal ? 'purpose' : 'summary')}<textarea rows={3} value={summary} placeholder={t(internal ? 'purposeHelp' : 'noSummary')}
      onChange={(event) => { setSummary(event.target.value) }} /></label>
    {internal ? <>
      <label>{t('meets')}<Input value={meets} maxLength={WORKING_GROUP_TEXT_MAX} placeholder={t('meetsHelp')} onChange={(event) => { setMeets(event.target.value) }} /></label>
      <TeammatesField teammates={teammates} onChange={setTeammates} newId={randomUUID} disabled={busy} t={t} />
    </> : <><div className={css.formGrid}>
      <label>{t('stageField')}
        <select value={stage} onChange={(event) => { setStage(event.target.value as Stage) }}>
          {STAGES.map(item => <option key={item} value={item}>{t(item)}</option>)}
        </select>
      </label>
      <label>{t('assessment')}
        <select value={status} onChange={(event) => { setStatus(event.target.value as Attention) }}>
          {ATTENTIONS.map(item => <option key={item} value={item}>{t(item)}</option>)}
        </select>
      </label>
    </div>
    <label>{t('annualValueField')}
      <Input inputMode="decimal" value={annualValue} placeholder={t('annualValuePlaceholder')}
        onChange={(event) => { setAnnualValue(event.target.value) }} />
    </label>
    {status !== 'unknown' && <label>{t('reason')}
      <textarea rows={2} value={reason} placeholder={t('reasonHelp')} onChange={(event) => { setReason(event.target.value) }} />
    </label>}
    <TeammatesField kind="contacts" teammates={contacts} onChange={setContacts} newId={randomUUID} disabled={busy} t={t} /></>}
  </Shell>
}
