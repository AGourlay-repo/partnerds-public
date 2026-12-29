/** Compact header settings button and focus-priority popover for the Portfolio dashboard. */
import { useEffect, useRef, useState } from 'react'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import { PORTFOLIO_FOCUSES } from '../schema.ts'
import type { PortfolioFocus } from '../schema.ts'
import css from './workspace.module.css'

interface Props extends PropsLocale<'partnerds'> {
  focus: PortfolioFocus
  busy: boolean
  onChange: (focus: PortfolioFocus) => Promise<boolean>
}

const FOCUS_LABELS: Record<PortfolioFocus, 'focusSize' | 'focusRevenue' | 'focusEngagement' | 'focusLeads'> = {
  size: 'focusSize',
  revenue: 'focusRevenue',
  engagement: 'focusEngagement',
  leads: 'focusLeads',
}

const FOCUS_DESCRIPTIONS: Record<PortfolioFocus, 'focusSizeDesc' | 'focusRevenueDesc' | 'focusEngagementDesc' | 'focusLeadsDesc'> = {
  size: 'focusSizeDesc',
  revenue: 'focusRevenueDesc',
  engagement: 'focusEngagementDesc',
  leads: 'focusLeadsDesc',
}

/** Render the compact View settings trigger and its "What is important to you?" focus selector popover.
 * @param props - Active focus priority, save busy state, change handler, and locale translator.
 * @returns Anchored trigger button and accessible popover dialog.
 */
export function PortfolioViewSettings({ focus, busy, onChange, t }: Props) {
  const [open, setOpen] = useState(false)
  const anchorRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const selectRef = useRef<HTMLSelectElement>(null)

  useEffect(() => {
    if (!open) return
    selectRef.current?.focus()
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null
      if (target && anchorRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  return (
    <div ref={anchorRef} className={css.viewAnchor}>
      <button
        ref={triggerRef}
        type="button"
        className={css.viewTrigger}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={t('viewSettings')}
        onClick={() => { setOpen(current => !current) }}
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
        <span className={css.viewTriggerLabel}>{t('viewButton')}</span>
        <span className={css.viewTriggerFocus}>· {t(FOCUS_LABELS[focus])}</span>
      </button>
      {open && (
        <div role="dialog" aria-label={t('viewSettings')} className={css.viewPopover}>
          <div className={css.viewPopoverHead}>
            <strong>{t('viewButton')}</strong>
            <button
              type="button"
              className={css.viewClose}
              aria-label={t('close')}
              onClick={() => {
                setOpen(false)
                triggerRef.current?.focus()
              }}
            >
              ×
            </button>
          </div>
          <label className={css.viewField} htmlFor="portfolio-focus-select">
            <span>{t('whatIsImportant')}</span>
            <select
              ref={selectRef}
              id="portfolio-focus-select"
              value={focus}
              disabled={busy}
              onChange={(event) => { void onChange(event.target.value as PortfolioFocus) }}
            >
              {PORTFOLIO_FOCUSES.map(option => (
                <option key={option} value={option}>{t(FOCUS_LABELS[option])}</option>
              ))}
            </select>
          </label>
          <p className={css.viewFocusDesc}>{t(FOCUS_DESCRIPTIONS[focus])}</p>
        </div>
      )}
    </div>
  )
}
