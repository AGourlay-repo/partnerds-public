/** Primary Partnerds navigation and workspace utilities. */
import { useEffect, useRef, useState } from 'react'
import { Button, Tooltip } from '@deepseek-ai/dsh-client-ui-primitives'
import { partnerdsLockup, partnerdsMark } from './brand-assets.ts'
import type { SidebarProps } from './props.ts'
import css from './workspace.module.css'

/** Render three primary destinations and workspace utilities.
 * @param props - Workspace navigation, persistence, and settings.
 * @returns The Partnerds workspace rail.
 */
export function Sidebar(props: SidebarProps) {
  const { t, actions } = props
  const { page, selected, mode, modeChosen } = props.useStore(state => state)
  const exampleOnly = props.usePortfolio(s => s.exampleOnly === true)
  const defaultMode = props.usePortfolio(s => s.defaultMode)
  const realCount = props.usePortfolio(s => s.document.partners.length)
  const effectiveMode = exampleOnly
    ? 'examples'
    : !modeChosen
      ? (defaultMode ?? mode)
      : mode
  const active = props.usePanelInfo(info => info.activePanelId) === 'partnerds'
  const sidebarRef = useRef<HTMLElement>(null)
  const menu = useRef<HTMLDetailsElement>(null)
  const [moreOpen, setMoreOpen] = useState(false)
  const [storage, setStorage] = useState<{ canOpen: boolean; displayPath: string } | null>(null)
  const [error, setError] = useState('')
  const [opening, setOpening] = useState(false)
  useEffect(() => {
    if (!moreOpen) return
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMoreOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => { document.removeEventListener('keydown', onKeyDown) }
  }, [moreOpen])
  useEffect(() => {
    let live = true
    void props.storageInfo().then((json) => { if (live) setStorage(JSON.parse(json) as { canOpen: boolean; displayPath: string }) })
      .catch((reason: unknown) => { if (live) setError(String(reason)) })
    return () => { live = false }
  }, [props.storageInfo])
  const openStorage = async () => {
    const abort = new AbortController()
    try { setOpening(true); await props.openDataFolder(abort.signal); setError('') } catch (reason: unknown) { setError(String(reason)) } finally { setOpening(false) }
  }
  const navigate = (destination: 'chat' | 'portfolio' | 'directory') => {
    setMoreOpen(false)
    if (destination === 'portfolio') actions.mode(effectiveMode)
    else actions[destination]()
    props.open()
  }
  const openSettings = () => {
    setMoreOpen(false)
    const button = sidebarRef.current?.querySelector<HTMLButtonElement>('[data-settings-mount] button[aria-haspopup="dialog"]')
    button?.click()
  }
  const destinations = [
    { id: 'chat', labelKey: 'chatDestination', icon: <path d="M4 5h16v11H9l-5 4z" /> },
    { id: 'portfolio', labelKey: 'portfolio', icon: <path d="M4 4h16v16H4zM8 15v-3m4 3V8m4 7v-5" /> },
    { id: 'directory', labelKey: 'partnerships', icon: <path d="M5 4h14v16H5zm4 5h6m-6 4h6m-6 4h4" /> },
  ] as const

  return <aside ref={sidebarRef} className={css.sidebar} data-collapsed={props.collapsed}>
    <details className={css.workspaceMenu} ref={menu}>
      <summary aria-label={t('workspaceMenu')}>
        <img className={css.workspaceLogo} alt={t('brand')} src={partnerdsMark} />
        <span aria-hidden="true">⌄</span>
      </summary>
      <div className={css.workspaceMenuItems}>
        {exampleOnly
          ? props.resetExamples && <Button onClick={() => { if (menu.current) menu.current.open = false; props.resetExamples?.(); actions.mode('examples'); props.open() }}>{t('resetExamples')}</Button>
          : <>
            <Button onClick={() => { if (menu.current) menu.current.open = false; actions.mode(effectiveMode === 'examples' ? 'real' : 'examples'); props.open() }}>
              {t(effectiveMode === 'examples' ? (realCount === 0 ? 'startBlankWorkspace' : 'realWorkspace') : 'examples')}
            </Button>
            {effectiveMode === 'examples' && props.resetExamples && (
              <Button onClick={() => { if (menu.current) menu.current.open = false; props.resetExamples?.(); actions.mode('examples'); props.open() }}>
                {t('resetExamples')}
              </Button>
            )}
          </>}
        <Button className={css.workspaceResize} onClick={props.toggleSidebar}>{t(props.collapsed ? 'expand' : 'collapse')}</Button>
      </div>
    </details>
    <nav className={css.workspaceNav} aria-label={t('workspaceNavigation')}>
      {destinations.map(({ id, labelKey, icon }) => <button key={id} type="button" className={css.navItem}
        aria-label={t(labelKey)} title={t(labelKey)}
        aria-current={active && !moreOpen && (page === id || (id === 'chat' && page === 'conversation') || (id === 'directory' && page === 'portfolio' && selected)) && !(id === 'portfolio' && selected) ? 'page' : undefined}
        onClick={() => { navigate(id) }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg>
        <span>{t(labelKey)}</span>
      </button>)}
      <button
        type="button"
        className={`${css.navItem} ${css.mobileMoreButton}`}
        aria-label={t('moreMenu')}
        title={t('moreMenu')}
        aria-expanded={moreOpen}
        aria-haspopup="menu"
        aria-current={moreOpen || (active && page === 'plugins') ? 'page' : undefined}
        onClick={() => { setMoreOpen(current => !current) }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <circle cx="5" cy="12" r="1.7" fill="currentColor" />
          <circle cx="12" cy="12" r="1.7" fill="currentColor" />
          <circle cx="19" cy="12" r="1.7" fill="currentColor" />
        </svg>
        <span>{t('moreMenu')}</span>
      </button>
    </nav>
    {moreOpen && <>
      <div className={css.moreBackdrop} aria-hidden="true" onClick={() => { setMoreOpen(false) }} />
      <div className={css.moreSheet} role="dialog" aria-label={t('moreMenu')}>
        <div className={css.moreSheetHeader}>
          <strong>{t('moreMenu')}</strong>
          <button type="button" className={css.moreSheetClose} aria-label={t('close')} onClick={() => { setMoreOpen(false) }}>×</button>
        </div>
        {error && <p role="alert" className={css.sidebarError}>{error}</p>}
        <div className={css.moreSheetList}>
          <button type="button" className={css.moreSheetItem} onClick={openSettings}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
            <span>{t('settings')}</span>
          </button>
          <button type="button" className={css.moreSheetItem} onClick={() => { setMoreOpen(false); actions.plugins(); props.open() }}>
            <span className={css.moreSheetGlyph} aria-hidden="true">◇</span>
            <span>{t('plugins')}</span>
          </button>
          <button type="button" className={css.moreSheetItem} onClick={() => { setMoreOpen(false); actions.openWelcome(); props.open() }}>
            <span className={css.moreSheetGlyph} aria-hidden="true">✦</span>
            <span>{t('welcome')}</span>
          </button>
          <hr className={css.moreDivider} />
          {exampleOnly
            ? props.resetExamples && (
              <button type="button" className={css.moreSheetItem} onClick={() => { setMoreOpen(false); props.resetExamples?.(); actions.mode('examples'); props.open() }}>
                <span className={css.moreSheetGlyph} aria-hidden="true">↺</span>
                <span>{t('resetExamples')}</span>
              </button>
            )
            : <>
              <button type="button" className={css.moreSheetItem} onClick={() => { setMoreOpen(false); actions.mode(effectiveMode === 'examples' ? 'real' : 'examples'); props.open() }}>
                <img className={css.moreSheetLogo} alt="" aria-hidden="true" src={partnerdsMark} />
                <span>{t(effectiveMode === 'examples' ? (realCount === 0 ? 'startBlankWorkspace' : 'realWorkspace') : 'examples')}</span>
              </button>
              {effectiveMode === 'examples' && props.resetExamples && (
                <button type="button" className={css.moreSheetItem} onClick={() => { setMoreOpen(false); props.resetExamples?.(); actions.mode('examples'); props.open() }}>
                  <span className={css.moreSheetGlyph} aria-hidden="true">↺</span>
                  <span>{t('resetExamples')}</span>
                </button>
              )}
            </>}
          {storage?.canOpen && (
            <button type="button" className={css.moreSheetItem} disabled={opening} onClick={() => { setMoreOpen(false); void openStorage() }}>
              <span className={css.moreSheetGlyph} aria-hidden="true">⌂</span>
              <span>{t(opening ? 'openingHostFolder' : 'workspaceFolder')}</span>
            </button>
          )}
        </div>
      </div>
    </>}
    <div className={css.sidebarFoot}>
      {error && <p role="alert" className={`${css.sidebarError} ${css.desktopUtility}`}>{error}</p>}
      {storage?.canOpen && <Tooltip label={t('storageLocation', { path: storage.displayPath })}><Button className={`${css.workspaceFolder} ${css.desktopUtility}`} aria-label={t('openHostFolder')} disabled={opening} onClick={() => { void openStorage() }}>{props.collapsed ? '⌂' : t(opening ? 'openingHostFolder' : 'workspaceFolder')}</Button></Tooltip>}
      <Button className={css.desktopUtility} aria-label={t('welcome')} onClick={() => { actions.openWelcome(); props.open() }}><span aria-hidden="true">✦</span><span className={css.workspaceUtilityLabel}>{t('welcome')}</span></Button>
      <Button className={css.desktopUtility} aria-label={t('plugins')} onClick={() => { actions.plugins(); props.open() }}><span aria-hidden="true">◇</span><span className={css.workspaceUtilityLabel}>{t('plugins')}</span></Button>
      <div className={css.settingsSlotMount} data-settings-mount="true">
        {props.renderSlot('sidebar.settings', { wide: !props.collapsed })}
      </div>
      <div className={css.desktopUtility}>
        {props.renderSlot('sidebar.footer.action', { wide: !props.collapsed })}
      </div>
      <img className={css.sidebarAttribution} src={props.collapsed ? partnerdsMark : partnerdsLockup} alt={t('brand')} />
    </div>
  </aside>
}
