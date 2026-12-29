/** Optional date field that reads "No date" when empty and can be cleared. */
import { Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import css from './workspace.module.css'

type Translate = PropsLocale<'partnerds'>['t']

/** Optional date field for task due dates and deliverable start and due dates.
 * WebKit draws an empty date input with today's date in ordinary text, which reads as a chosen date; this field hides those
 * placeholder segments while the input is empty and unfocused and shows the No date text instead.
 * @param props.label - Visible field label; it is also the input's accessible name.
 * @param props.value - `YYYY-MM-DD`, or an empty string for no date.
 * @param props.onChange - Receives the new value; Clear date sends an empty string.
 * @param props.disabled - Disables the input and Clear date.
 * @param props.hideLabel - Keeps the label for screen readers only, for rows under a shared column heading.
 * @param props.clearable - Shows Clear date while a date is set; defaults to true.
 * @param props.t - Partnerds locale translate.
 * @returns The labelled date input, with Clear date beside it while a date is set and `clearable` is true.
 */
export function DateField({ label, value, onChange, disabled = false, hideLabel = false, clearable = true, t }: {
  label: string
  hideLabel?: boolean
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  clearable?: boolean
  t: Translate
}) {
  const empty = value === ''
  return <div className={css.dateField}>
    <label>{hideLabel ? <span className={css.srOnly}>{label}</span> : label}
      <span className={css.dateValue} data-empty={empty || undefined} data-placeholder={t('noDate')}>
        <Input type="date" value={value} disabled={disabled} onChange={(event) => { onChange(event.target.value) }} />
      </span>
    </label>
    {!empty && clearable && <button type="button" className={css.clearDate} disabled={disabled} aria-label={t('clearDateNamed', { field: label })}
      onClick={() => { onChange('') }} />}
  </div>
}
