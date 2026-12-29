/** The partner page's "Customize view" disclosure: native controls for every partner layout option. */
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { defaultDashboard } from '../schema.ts'
import type { DashboardVersion, DashboardView } from '../schema.ts'
import css from './workspace.module.css'

interface Props extends PropsLocale<'partnerds'> {
  layout: DashboardView
  versions: DashboardVersion[]
  busy: boolean
  apply: (view: DashboardView, label: string) => Promise<boolean>
}

const zooms = [['term', 'zoomTerm'], ['quarter', 'zoomQuarter'], ['month', 'zoomMonth']] as const
const completed = [['shown', 'completedShown'], ['collapsed', 'completedCollapsed']] as const
const owners = [['all', 'ownerAll'], ['us', 'ownerUs'], ['partner', 'ownerPartner']] as const
const lanes = [['agreement', 'laneAgreement'], ['due', 'laneDue'], ['behind', 'laneBehind']] as const
/** Render the saved partner layout options as native selects and checkboxes.
 * @param props - Current layout, saved versions, busy flag, and the command that saves a layout with a version label.
 * @returns A closed-by-default disclosure; each change saves one restore point through `apply`.
 */
export function LayoutControls({ layout, versions, busy, apply, t }: Props) {
  const [previous] = versions
  const undo = previous ? () => { void apply(previous.view, t('undoLayout')) } : undefined
  const change = (patch: Partial<DashboardView>) => { void apply({ ...layout, ...patch }, t('manualLayout')) }
  const toggle = (field: 'meetingsRow' | 'recentMeetings' | 'summary' | 'commitments' | 'health', key: 'showMeetingsRow' | 'showRecentMeetings' | 'showSummary' | 'showComingUp' | 'showHealth') =>
    <label><input type="checkbox" checked={layout[field]} disabled={busy} onChange={(event) => { change({ [field]: event.target.checked }) }}/>{t(key)}</label>
  return <details className={css.disclosure}><summary>{t('customize')}</summary>
    <div className={css.layoutControls}>
      <fieldset className={css.layoutGroup}>
        <legend>{t('groupTimeline')}</legend>
        <label>{t('optTimelineZoom')}<select value={layout.timelineZoom} disabled={busy} onChange={(event) => { change({ timelineZoom: event.target.value as DashboardView['timelineZoom'] }) }}>
          {zooms.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}</select></label>
        {toggle('meetingsRow', 'showMeetingsRow')}
        <label>{t('optCompleted')}<select value={layout.completedDeliverables} disabled={busy} onChange={(event) => { change({ completedDeliverables: event.target.value as DashboardView['completedDeliverables'] }) }}>
          {completed.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}</select></label>
        <label>{t('optLaneOrder')}<select value={layout.laneOrder} disabled={busy} onChange={(event) => { change({ laneOrder: event.target.value as DashboardView['laneOrder'] }) }}>
          {lanes.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}</select></label>
      </fieldset>
      <fieldset className={css.layoutGroup}>
        <legend>{t('groupComingUp')}</legend>
        {toggle('commitments', 'showComingUp')}
        <label>{t('optComingUpWindow')}<select value={layout.comingUpDays} disabled={busy} onChange={(event) => { change({ comingUpDays: Number(event.target.value) as DashboardView['comingUpDays'] }) }}>
          {([7, 14, 30] as const).map(days => <option key={days} value={days}>{t('comingUpWindow', { days })}</option>)}</select></label>
        <label>{t('optComingUpOwner')}<select value={layout.comingUpOwner} disabled={busy} onChange={(event) => { change({ comingUpOwner: event.target.value as DashboardView['comingUpOwner'] }) }}>
          {owners.map(([value, key]) => <option key={value} value={value}>{t(key)}</option>)}</select></label>
      </fieldset>
      <fieldset className={css.layoutGroup}>
        <legend>{t('groupRecentMeetings')}</legend>
        {toggle('recentMeetings', 'showRecentMeetings')}
        <label>{t('optRecentCount')}<select value={layout.recentMeetingsCount} disabled={busy} onChange={(event) => { change({ recentMeetingsCount: Number(event.target.value) as DashboardView['recentMeetingsCount'] }) }}>
          {([3, 5] as const).map(count => <option key={count} value={count}>{t('recentLatest', { count })}</option>)}</select></label>
      </fieldset>
      <fieldset className={css.layoutGroup}>
        <legend>{t('groupSections')}</legend>
        {toggle('summary', 'showSummary')}
        {toggle('health', 'showHealth')}
      </fieldset>
    </div>
    <div className={css.actions}>
      <Button disabled={busy || !undo} onClick={undo}>{t('undoLayout')}</Button>
      <Button disabled={busy} onClick={() => { void apply(defaultDashboard(), t('restore')) }}>{t('restore')}</Button>
    </div>
  </details>
}
