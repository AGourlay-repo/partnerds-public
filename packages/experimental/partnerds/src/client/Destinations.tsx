/** Portfolio home and the searchable directory. */
import { useRef, useState } from 'react'
import type { RefObject } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { partnerGroups, partnershipAttention, stageAt } from '../domain.ts'
import type { CalendarDate, Partnership, PartnershipId, Stage } from '../domain.ts'
import type { PortfolioFocus } from '../schema.ts'
import { nextTask } from '../timeline.ts'
import {
  portfolioLeads, portfolioMetrics, portfolioRevenue, portfolioTotals, QUIET_DAYS, quietPartners,
} from '../portfolio-metrics.ts'
import { portfolioSchedule } from '../portfolio-schedule.ts'
import type { PortfolioScheduleItem } from '../portfolio-schedule.ts'
import { formatCurrency, fullDate } from './format.ts'
import { PartnerAvatar } from './PartnerLogo.tsx'
import { PortfolioViewSettings } from './PortfolioViewSettings.tsx'
import css from './workspace.module.css'

type BaseProps = PropsLocale<'partnerds'> & {
  partners: Partnership[]
  today: CalendarDate
  open: (id: PartnershipId) => void
  add: () => void
}

const stages = ['prospect', 'active', 'renewal', 'closed'] as const
const dateFormatter = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' })
/** Format a saved workspace calendar date without a timezone shift.
 * @param date - ISO calendar day.
 * @returns Short localised month and day.
 */
export function shortDate(date: CalendarDate) { return dateFormatter.format(new Date(date)) }

/** Render schedule items that open their owning partnership, with optional inline check-off for tasks.
 * @param props - Items to render, navigation callback, and optional task completion handler.
 * @returns Schedule item list with inline check-off controls on task rows when completion is enabled.
 */
export function ScheduleList({ items, t, open, busy = false, onComplete }: Pick<BaseProps, 't' | 'open'> & {
  items: PortfolioScheduleItem[]
  busy?: boolean
  onComplete?: (partnerId: PartnershipId, taskId: string) => Promise<boolean>
}) {
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const hasCheckable = onComplete !== undefined && items.some(item => item.kind === 'scheduleCommitment')

  const handleComplete = async (key: string, partnerId: PartnershipId, taskId: string): Promise<void> => {
    if (!onComplete || busy || savingKey !== null) return
    setSavingKey(key)
    try {
      await onComplete(partnerId, taskId)
    } finally {
      setSavingKey(null)
    }
  }

  return <ul className={css.scheduleList}>{items.map(({ partner, kind, id, title, date }) => {
    const itemKey = `${partner.id}:${kind}:${id}`
    const isSaving = savingKey === itemKey
    return <li key={itemKey} className={css.scheduleRow}>
      {hasCheckable && (kind === 'scheduleCommitment' ? (
        <button
          type="button"
          className={css.scheduleCheck}
          aria-label={t('completeTaskNamed', { title })}
          aria-busy={isSaving}
          data-saving={isSaving}
          disabled={busy || savingKey !== null}
          onClick={(event) => {
            event.stopPropagation()
            void handleComplete(itemKey, partner.id, id)
          }}
        >
          <span className={css.scheduleCheckBox} aria-hidden="true">
            <svg viewBox="0 0 12 10" width="12" height="10" fill="none">
              <path d="M1.5 5.2L4.5 8.2L10.5 1.8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </button>
      ) : (
        <span className={css.scheduleCheckSpacer} aria-hidden="true" />
      ))}
      <button type="button" className={css.scheduleOpen} onClick={() => { open(partner.id) }}>
        <time dateTime={date}>{shortDate(date)}</time>
        <span><strong>{title}</strong><small>{partner.name} · {t(kind)}</small></span>
        <span aria-hidden="true">↗</span>
      </button>
    </li>
  })}</ul>
}

function termLabel(start: CalendarDate | null, end: CalendarDate | null, t: BaseProps['t']): string {
  if (start && end) return t('dateRange', { start: fullDate(start), end: fullDate(end) })
  if (start) return t('startsOn', { date: fullDate(start) })
  if (end) return t('dueOn', { date: fullDate(end) })
  return t('termNotSet')
}

/** Render the focus KPI strip, upcoming/overdue work, and one focused insight card.
 * @param props - Workspace records, active focus, navigation links, and inline overdue task completion.
 * @returns Portfolio home.
 */
export function PortfolioHome({
  t, partners, today, open, add, importPartners, directory, examples, focus, onChangeFocus, busy, completeTask, overdueRef, focusOverdue, logoImage,
}: BaseProps & {
  importPartners?: () => void
  focus: PortfolioFocus
  onChangeFocus: (focus: PortfolioFocus) => Promise<boolean>
  busy: boolean
  overdueRef: RefObject<HTMLElement>
  focusOverdue: () => void
  completeTask: (partnerId: PartnershipId, taskId: string) => Promise<boolean>
  directory: (stage: Stage) => void
  examples: (() => void) | undefined
  logoImage?: (partner: string) => Promise<string>
}) {
  const quietRef = useRef<HTMLElement>(null)
  const focusQuiet = (): void => {
    const section = quietRef.current
    if (!section) return
    section.scrollIntoView({ behavior: 'smooth', block: 'start' })
    section.focus({ preventScroll: true })
  }
  const { upcoming, overdue } = portfolioSchedule(partners, today)
  const partnerships = partners.filter(partner => partner.workingGroup === null)
  const metrics = portfolioMetrics(partnerships, today)
  const revenue = portfolioRevenue(partnerships, today)
  const leads = portfolioLeads(partnerships, today)
  const quietRows = quietPartners(partnerships, today)
  const attentionCounts = (['on-track', 'needs-attention', 'at-risk', 'unknown'] as const).map(status => ({
    status,
    count: partnerships.filter(partner => partnershipAttention(partner, today).status === status).length,
  }))
  const needsAttentionCount = (attentionCounts.find(item => item.status === 'needs-attention')?.count ?? 0)
    + (attentionCounts.find(item => item.status === 'at-risk')?.count ?? 0)
  const atRiskCount = attentionCounts.find(item => item.status === 'at-risk')?.count ?? 0
  const maxStage = Math.max(1, ...Object.values(metrics.stages))
  const dates = [
    ...new Set(partnerships.flatMap(partner => partner.stageHistory.map(change => change.date)).filter(date => date <= today)),
  ].sort()
  if (dates.length && dates.at(-1) !== today) dates.push(today)
  const growth = portfolioTotals(partnerships, dates)
  const maxGrowth = Math.max(1, ...growth.map(point => point.total))
  const firstDate = Date.parse(dates[0] ?? today)
  const x = (date: string) => 30 + (Date.parse(date) - firstDate) / Math.max(1, Date.parse(today) - firstDate) * 540
  const points = growth.map(point => `${x(point.date)},${155 - point.total / maxGrowth * 125}`).join(' ')
  const missingAnnual = revenue.activeInYear - revenue.recordedCount
  const resolveLogo = logoImage ?? (() => Promise.resolve('null'))

  return <div className={css.destination}>
    <div className={css.portfolioHeader}>
      <h1>{t('portfolio')}</h1>
      <div className={css.actions}>
        {importPartners && partners.length > 0 && <Button onClick={importPartners}>{t('importPartners')}</Button>}
        <PortfolioViewSettings focus={focus} busy={busy} onChange={onChangeFocus} t={t} />
      </div>
    </div>
    {partners.length === 0 ? <section className={css.empty}>
      <h2>{t('empty')}</h2><p>{t('emptyHelp')}</p>
      <div className={css.actions}>
        <Button variant="primary" onClick={add}>{t('add')}</Button>
        {importPartners && <Button onClick={importPartners}>{t('importPartners')}</Button>}
        {examples && <Button onClick={examples}>{t('examples')}</Button>}
      </div>
    </section> : <>
      <section className={css.metrics} aria-label={t('metrics')}>
        {focus === 'size' && <>
          <div className={css.metric}>
            <span>{t('metricActiveRenewal')}</span>
            <strong>{metrics.stages.active + metrics.stages.renewal}</strong>
            <small>{t('metricActiveRenewalSub', { active: metrics.stages.active, renewal: metrics.stages.renewal })}</small>
          </div>
          <div className={css.metric}>
            <span>{t('metricTotalOpen')}</span>
            <strong>{metrics.total}</strong>
            <small>{t('metricAdded', { count: metrics.added })}</small>
          </div>
          <button type="button" className={css.metric} onClick={() => { directory('prospect') }}>
            <span>{t('metricProspects')}</span>
            <strong>{metrics.stages.prospect}</strong>
            <small>{t('metricOpenPipeline')}</small>
          </button>
          <button type="button" className={css.metric} onClick={() => { directory('closed') }}>
            <span>{t('metricClosed')}</span>
            <strong>{metrics.stages.closed}</strong>
            <small>{t('metricClosedSub')}</small>
          </button>
        </>}
        {focus === 'revenue' && <>
          <div className={css.metric}>
            <span>{t('metricAnnualRevenue', { year: revenue.year })}</span>
            <strong>{formatCurrency(revenue.annualTotal)}</strong>
            <small>{t('metricValuesRecordedValue', { recorded: revenue.recordedCount, total: revenue.activeInYear })} {t('metricValuesRecorded').toLocaleLowerCase()}</small>
          </div>
          <div className={css.metric}>
            <span>{t('metricActiveInYear', { year: revenue.year })}</span>
            <strong>{revenue.activeInYear}</strong>
            <small>{t('metricActiveInYearSub', { year: revenue.year })}</small>
          </div>
          <div className={css.metric}>
            <span>{t('metricValuesRecorded')}</span>
            <strong>{t('metricValuesRecordedValue', { recorded: revenue.recordedCount, total: revenue.activeInYear })}</strong>
            <small>{missingAnnual > 0 ? t('metricMissingAnnual', { count: missingAnnual }) : t('metricAllValuesRecorded')}</small>
          </div>
          <div className={css.metric}>
            <span>{t('metricRenewingInYear', { year: revenue.year })}</span>
            <strong>{revenue.renewingCount}</strong>
            <small>{revenue.renewingTotal > 0 ? t('metricRecordedSum', { amount: formatCurrency(revenue.renewingTotal) }) : t('metricNoRecordedValues')}</small>
          </div>
        </>}
        {focus === 'engagement' && <>
          <div className={css.metric}>
            <span>{t('metricMeetings')}</span>
            <strong>{metrics.meetings}</strong>
            <small>{t('metricMeetingsBefore', { count: metrics.meetingsBefore })}</small>
          </div>
          <button type="button" className={css.metric} onClick={focusQuiet}>
            <span>{t('metricQuiet')}</span>
            <strong>{metrics.quiet.length}</strong>
            <small>{t('metricQuietHelp', { days: QUIET_DAYS })}</small>
          </button>
          <div className={css.metric}>
            <span>{t('metricOpen')}</span>
            <strong>{metrics.open}</strong>
            {metrics.overdue > 0
              ? <button type="button" className={css.metricLink} onClick={focusOverdue}><small data-alert="true">{t('metricOverdue', { count: metrics.overdue })}</small></button>
              : <small data-alert={false}>{t('metricOverdue', { count: metrics.overdue })}</small>}
          </div>
          <div className={css.metric}>
            <span>{t('metricNeedsAttention')}</span>
            <strong>{needsAttentionCount}</strong>
            <small data-alert={atRiskCount > 0}>{t('metricAtRiskCount', { count: atRiskCount })}</small>
          </div>
        </>}
        {focus === 'leads' && <>
          <button type="button" className={css.metric} onClick={() => { directory('prospect') }}>
            <span>{t('metricActiveProspects')}</span>
            <strong>{leads.activeProspects}</strong>
            <small>{t('metricViewInPartnerships')}</small>
          </button>
          <div className={css.metric}>
            <span>{t('metricAddedMonth')}</span>
            <strong>{leads.addedThisMonth}</strong>
            <small>{t('metricAddedYear', { count: leads.addedThisYear, year: leads.year })}</small>
          </div>
          <div className={css.metric}>
            <span>{t('metricQuietProspects')}</span>
            <strong>{leads.quietProspects}</strong>
            <small>{t('metricQuietHelp', { days: QUIET_DAYS })}</small>
          </div>
          <div className={css.metric}>
            <span>{t('metricWonYear', { year: leads.year })}</span>
            <strong>{leads.wonThisYear}</strong>
            <small>{t('metricConvertedActive')}</small>
          </div>
        </>}
      </section>

      <div className={css.portfolioOverview}>
        <section className={css.panel}><h2>{t('upcomingSchedule')}</h2>
          {upcoming.length ? <ScheduleList items={upcoming} t={t} open={open} /> : <p>{t('scheduleEmpty')}</p>}
        </section>
        <section ref={overdueRef} tabIndex={-1} className={`${css.panel} ${css.overduePanel}`} aria-label={t('overdueSchedule')}><h2>{t('overdueSchedule')}</h2>
          {overdue.length ? <ScheduleList items={overdue} t={t} open={open} busy={busy} onComplete={completeTask} /> : <p>{t('overdueScheduleEmpty')}</p>}
        </section>
      </div>

      {focus === 'size' && <section className={`${css.panel} ${css.insightPanel}`}>
        <div className={css.insightSplit}>
          <div>
            <h2>{t('pipeline')}</h2>
            <div className={css.pipelineLinks}>{stages.map(stage => <button type="button" key={stage} onClick={() => { directory(stage) }}>
              <span>{t(stage)}</span><strong>{metrics.stages[stage]}</strong>
              <span aria-hidden="true" className={css.pipelineTrack}><i style={{ width: `${metrics.stages[stage] / maxStage * 100}%` }} /></span>
            </button>)}</div>
          </div>
          <div>
            <div className={css.panelHeading}>
              <div><h2>{t('growth')}</h2><p className={css.insightSub}>{t('growthSub')}</p></div>
              <strong className={css.bigNumber}>{metrics.total}</strong>
            </div>
            {growth.length ? <svg className={css.chart} viewBox="0 0 600 195" role="img" aria-label={t('growth')}>
              <title>{growth.map(point => `${point.date}: ${point.total}`).join('; ')}</title>
              <line x1="30" y1="155" x2="570" y2="155" className={css.gridline} />
              <line x1="30" y1="30" x2="570" y2="30" className={css.gridline} />
              <text x="5" y="159">0</text><text x="5" y="34">{maxGrowth}</text>
              <polyline points={points} className={css.trend} />
              {growth.map(point => <circle key={point.date} cx={x(point.date)} cy={155 - point.total / maxGrowth * 125} r="4" className={css.point}><title>{point.date}: {point.total}</title></circle>)}
              <text x="30" y="185">{dates[0]}</text><text x="570" y="185" textAnchor="end">{today}</text>
            </svg> : <p>{t('noHistory')}</p>}
          </div>
        </div>
      </section>}

      {focus === 'revenue' && <section className={`${css.panel} ${css.insightPanel}`}>
        <div className={css.insightHeader}>
          <div>
            <h2>{t('revenueInsightTitle', { year: revenue.year })}</h2>
            <p className={css.insightSub}>{t('revenueInsightHelp', { recorded: revenue.recordedCount, total: revenue.activeInYear })}</p>
          </div>
          <strong className={css.bigNumber}>{formatCurrency(revenue.annualTotal)}</strong>
        </div>
        {revenue.rows.length === 0 ? <p>{t('revenueEmpty', { year: revenue.year })}</p> : (
          <ul className={css.insightList}>
            {revenue.rows.map(row => (
              <li key={row.partner.id}>
                <button type="button" className={css.insightRow} onClick={() => { open(row.partner.id) }}>
                  <PartnerAvatar className={css.avatar} partner={row.partner} logoImage={resolveLogo} aria-hidden="true" />
                  <span className={css.insightMeta}>
                    <strong>{row.partner.name}</strong>
                    <small>
                      {termLabel(row.start, row.end, t)}
                      {row.renewingThisYear && <span className={css.insightTag}>{t('renewingTag', { year: revenue.year })}</span>}
                    </small>
                  </span>
                  <span className={css.insightValue}>
                    {row.annualValue !== null ? (
                      <strong>{t('annualValuePerYear', { amount: formatCurrency(row.annualValue) })}</strong>
                    ) : (
                      <>
                        <span className={css.insightMissing}>{t('noAnnualValueYet')}</span>
                        {row.termValue && <small>{t('agreementValueNote', { value: row.termValue })}</small>}
                      </>
                    )}
                  </span>
                  <span aria-hidden="true">↗</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>}

      {focus === 'engagement' && <section className={`${css.panel} ${css.insightPanel}`}>
        <div className={css.insightSplit}>
          <div>
            <h2>{t('health')}</h2>
            <div className={css.healthBar} aria-hidden="true">
              {attentionCounts.filter(item => item.count).map(item => (
                <span key={item.status} data-status={item.status} style={{ flex: item.count }} />
              ))}
            </div>
            <div className={css.healthSummary}>
              {attentionCounts.map(item => (
                <div key={item.status} className={css.healthSummaryRow}>
                  <span><i className={css.dot} data-status={item.status} />{t(item.status)}</span>
                  <strong>{item.count}</strong>
                </div>
              ))}
            </div>
          </div>
          <section ref={quietRef} tabIndex={-1} className={css.quietSection} aria-label={t('quietSectionTitle', { days: QUIET_DAYS })}>
            <h2>{t('quietSectionTitle', { days: QUIET_DAYS })}</h2>
            {quietRows.length === 0 ? <p>{t('quietEmpty', { days: QUIET_DAYS })}</p> : (
              <ul className={css.insightList}>
                {quietRows.map(({ partner: item, daysQuiet, lastMeetingDate }) => (
                  <li key={item.id}>
                    <button type="button" className={css.insightRow} onClick={() => { open(item.id) }}>
                      <PartnerAvatar className={css.avatar} partner={item} logoImage={resolveLogo} aria-hidden="true" />
                      <span className={css.insightMeta}>
                        <strong>{item.name}</strong>
                        <small>{lastMeetingDate ? t('quietDaysAgo', { days: daysQuiet }) : t('quietNoMeeting', { days: daysQuiet })}</small>
                      </span>
                      <span aria-hidden="true">↗</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </section>}

      {focus === 'leads' && <section className={`${css.panel} ${css.insightPanel}`}>
        <div className={css.insightHeader}>
          <h2>{t('leadsInsightTitle')}</h2>
          <div className={css.actions}>
            <Button onClick={() => { directory('prospect') }}>{t('viewProspects')}</Button>
            <Button variant="primary" onClick={add}>{t('add')}</Button>
          </div>
        </div>
        {leads.rows.length === 0 ? <p>{t('leadsEmpty')}</p> : (
          <ul className={css.insightList}>
            {leads.rows.map(row => (
              <li key={row.partner.id}>
                <button type="button" className={css.insightRow} onClick={() => { open(row.partner.id) }}>
                  <PartnerAvatar className={css.avatar} partner={row.partner} logoImage={resolveLogo} aria-hidden="true" />
                  <span className={css.insightMeta}>
                    <strong>{row.partner.name}</strong>
                    <small>{row.nextAction?.title ?? t('noAction')}</small>
                  </span>
                  <span className={css.insightValue}>
                    {row.quiet ? (
                      <span className={css.quietBadge}>{t('leadsQuietTag', { days: row.daysSinceActivity })}</span>
                    ) : (
                      <small>{row.lastMeetingDate ? t('leadsLastMeeting', { date: shortDate(row.lastMeetingDate) }) : t('leadsAddedOn', { date: shortDate(row.partner.created) })}</small>
                    )}
                  </span>
                  <span aria-hidden="true">↗</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>}
    </>}
  </div>
}

/** Render the single directory of partnership records and internal groups.
 * @param props - Records, the selected stage, and links to existing record pages.
 * @returns Search controls and matching rows.
 */
export function PartnershipDirectory({ t, partners, today, open, add, importPartners, stage, setStage, logoImage }: BaseProps & {
  importPartners?: () => void
  stage: Stage | ''
  setStage: (stage: Stage | '') => void
  logoImage: (partner: string) => Promise<string>
}) {
  const [query, setQuery] = useState('')
  const matching = partners.filter(partner => partner.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    && (!stage || (partner.workingGroup === null && stageAt(partner, today) === stage)))
    .sort((a, b) => a.name.localeCompare(b.name))
  const renderRow = (partner: Partnership) => {
    const currentStage = stageAt(partner, today)
    const task = nextTask(partner)
    return <button key={partner.id} className={css.directoryRow} type="button" onClick={() => { open(partner.id) }}>
      <PartnerAvatar className={css.avatar} partner={partner} logoImage={logoImage} aria-hidden="true" />
      <span><strong>{partner.name}</strong><small>{task ? task.title + (task.due ? ' · ' + shortDate(task.due) : '') : t('noAction')}</small></span>
      {!partner.workingGroup && currentStage && <small>{t(currentStage)}</small>}
    </button>
  }
  const partnerships = matching.filter(partner => partner.workingGroup === null)
  const grouped = partnerGroups(partnerships)
  const groups = matching.filter(partner => partner.workingGroup !== null)
  return <div className={css.destination}>
    <div className={css.directoryHeading}>
      <h1>{t('partnerships')}</h1>
      <div className={css.actions}>
        {importPartners && <Button onClick={importPartners}>{t('importPartners')}</Button>}
        <Button variant="primary" onClick={add}>{t('add')}</Button>
      </div>
    </div>
    <div className={css.directoryFilters}>
      <input type="search" aria-label={t('searchPartnerships')} placeholder={t('searchPartnerships')} value={query} onChange={(event) => { setQuery(event.target.value) }} />
      <select aria-label={t('filterStage')} value={stage} onChange={(event) => { setStage(event.target.value as Stage | '') }}>
        <option value="">{t('allStages')}</option>{stages.map(value => <option key={value} value={value}>{t(value)}</option>)}
      </select>
    </div>
    {!matching.length && <p role="status">{t('noSearchResults')}</p>}
    <div className={css.directoryRows}>{
      grouped.some(group => group.name !== null) ? grouped.map(group =>
        <details open key={group.name ?? ''}><summary>{group.name ?? t('otherPartners')} · {group.partners.length}</summary>
          {group.partners.map(renderRow)}
        </details>) : partnerships.map(renderRow)}</div>
    {!!groups.length && <section className={css.directoryRows}><h2>{t('workingGroups')}</h2>{groups.map(renderRow)}</section>}
  </div>
}
