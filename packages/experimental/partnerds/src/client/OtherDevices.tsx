/** Settings section for guided private phone access over Tailscale and upcoming Partnerds Relay. */
import { z } from 'zod'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import {
  TAILSCALE_DNS_SETTINGS_URL,
  TAILSCALE_DOWNLOAD_URL,
  tailscalePairingLinkSchema,
  tailscaleSessionSchema,
  tailscaleStatusSchema,
  type TailscaleMode,
  type TailscalePairingLink,
  type TailscaleStatus,
} from '../tailscale-types.ts'
import { encodeQrMatrix, qrSvgPath } from './qr.ts'
import css from './OtherDevices.module.css'

/** Props injected into {@link OtherDevices} by the Partnerds client plugin. */
export interface OtherDevicesProps extends PropsLocale<'partnerds'> {
  /** True when the browser is on the same Mac serving Partnerds; false on a remote phone or tablet. */
  isLoopback: boolean
  /** Optional in-memory plan probe returning sharing capability and current local port without invoking Tailscale. */
  plan?: () => Promise<string>
  /** Read current Tailscale installation, sign-in, and connection state (only called on explicit user action). */
  tailscaleStatus: () => Promise<string>
  /** Connect Tailscale to this running Partnerds server (only called on explicit user action). */
  tailscaleConnect: () => Promise<string>
  /** Disconnect Tailscale access. */
  tailscaleDisconnect: () => Promise<string>
  /** Request an on-demand pairing URL for rendering the local QR code. */
  tailscalePairingLink: () => Promise<string>
}

type TailscaleUiState =
  | { phase: 'idle' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; status: TailscaleStatus }

const planDevicesSchema = z.object({
  deviceSharingEnabled: z.boolean().optional(),
  tailscaleMode: z.enum(['system', 'mock']).optional(),
  tailscaleSession: tailscaleSessionSchema.optional(),
})

async function copyText(text: string): Promise<boolean> {
  if (typeof navigator === 'undefined') return false
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}

function buildManualCommands(localPort: number | null): { start: string; stop: string } {
  const port = localPort === null ? '<port>' : String(localPort)
  return {
    start: `tailscale serve --bg http://127.0.0.1:${port}`,
    stop: 'tailscale serve reset',
  }
}

function topBadge(
  t: OtherDevicesProps['t'],
  uiState: TailscaleUiState,
  busy: 'checking' | 'connecting' | 'disconnecting' | 'refreshing-qr' | null,
): { label: string; tone: 'neutral' | 'connected' | 'attention' } {
  if (busy === 'checking') return { label: t('tailscaleChecking'), tone: 'neutral' }
  if (uiState.phase === 'idle') return { label: t('tailscaleOffDefaultBadge'), tone: 'neutral' }
  if (uiState.phase === 'error') return { label: t('tailscaleOffDefaultBadge'), tone: 'attention' }
  switch (uiState.status.state) {
    case 'not-installed':
      return { label: t('tailscaleNotInstalledBadge'), tone: 'neutral' }
    case 'signed-out':
      return { label: t('tailscaleSignedOutBadge'), tone: 'attention' }
    case 'needs-https-approval':
      return { label: t('tailscaleApprovalBadge'), tone: 'attention' }
    case 'ready':
      return { label: t('tailscaleReadyBadge'), tone: 'neutral' }
    case 'connected':
      return { label: t('tailscaleConnectedBadge'), tone: 'connected' }
  }
}

function step1Badge(
  t: OtherDevicesProps['t'],
  uiState: TailscaleUiState,
): { label: string; tone: 'neutral' | 'connected' | 'attention' } | null {
  if (uiState.phase !== 'ready') return null
  switch (uiState.status.state) {
    case 'not-installed':
      return { label: t('tailscaleNotInstalledBadge'), tone: 'neutral' }
    case 'signed-out':
      return { label: t('tailscaleSignedOutBadge'), tone: 'attention' }
    case 'needs-https-approval':
    case 'ready':
    case 'connected':
      return { label: t('tailscaleReadyBadge'), tone: 'connected' }
  }
}

function badgeClassName(tone: 'neutral' | 'connected' | 'attention'): string | undefined {
  if (tone === 'connected') return `${css.badge ?? ''} ${css.badgeConnected ?? ''}`.trim()
  if (tone === 'attention') return `${css.badge ?? ''} ${css.badgeAttention ?? ''}`.trim()
  return css.badge
}

function RelayComingSoonCard({ t }: Pick<OtherDevicesProps, 't'>): ReactNode {
  return (
    <div className={`${css.card} ${css.relayCard}`}>
      <div className={css.cardHeader}>
        <h3 className={css.cardTitle}>{t('relayCardTitle')}</h3>
        <span className={css.badge}>{t('relayComingSoonBadge')}</span>
      </div>
      <p className={css.body}>{t('relayCardBody')}</p>
    </div>
  )
}

/** Render the Settings → Other devices section with guided Tailscale setup and upcoming Partnerds Relay.
 * Tailscale stays strictly off by default and is never invoked on mount; only explicit user clicks call the Tailscale binary.
 * @param props - Translator, local/remote indicator, optional in-memory plan probe, and Host Tailscale commands.
 * @returns The Other devices settings page.
 */
export function OtherDevices({
  t,
  isLoopback,
  plan,
  tailscaleStatus,
  tailscaleConnect,
  tailscaleDisconnect,
  tailscalePairingLink,
}: OtherDevicesProps): ReactNode {
  const [sharingEnabled, setSharingEnabled] = useState<boolean>(true)
  const [tailscaleMode, setTailscaleMode] = useState<TailscaleMode>('system')
  const [localPort, setLocalPort] = useState<number | null>(null)
  const [uiState, setUiState] = useState<TailscaleUiState>({ phase: 'idle' })
  const [pairing, setPairing] = useState<TailscalePairingLink | null>(null)
  const [qrExpired, setQrExpired] = useState(false)
  const [busy, setBusy] = useState<'checking' | 'connecting' | 'disconnecting' | 'refreshing-qr' | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [copiedLink, setCopiedLink] = useState(false)
  const [copiedManual, setCopiedManual] = useState(false)
  const copiedLinkTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const copiedManualTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  useEffect(() => () => {
    clearTimeout(copiedLinkTimer.current)
    clearTimeout(copiedManualTimer.current)
  }, [])

  useEffect(() => {
    if (pairing?.expiresAt === undefined) {
      setQrExpired(false)
      return
    }
    const remaining = pairing.expiresAt - Date.now()
    if (remaining <= 0) {
      setQrExpired(true)
      return
    }
    setQrExpired(false)
    const timer = setTimeout(() => { setQrExpired(true) }, remaining)
    return () => { clearTimeout(timer) }
  }, [pairing])

  const loadPairing = useCallback(async (status: TailscaleStatus): Promise<void> => {
    if (!isLoopback || status.state !== 'connected') {
      setPairing(null)
      setQrExpired(false)
      return
    }
    try {
      const link = tailscalePairingLinkSchema.parse(JSON.parse(await tailscalePairingLink()))
      setPairing(link)
      setQrExpired(false)
    } catch (error) {
      setPairing(null)
      setActionError(error instanceof Error ? error.message : String(error))
    }
  }, [isLoopback, tailscalePairingLink])

  const handleRefreshQr = async (): Promise<void> => {
    setBusy('refreshing-qr')
    setActionError(null)
    try {
      const link = tailscalePairingLinkSchema.parse(JSON.parse(await tailscalePairingLink()))
      setPairing(link)
      setQrExpired(false)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  // Pure in-memory plan check: discovers sharing capability, bound local port, and whether this running session
  // already turned Tailscale on — never invokes the Tailscale binary or opens any network listener.
  useEffect(() => {
    if (!plan) return
    const controller = new AbortController()
    const isAlive = (): boolean => !controller.signal.aborted
    void plan()
      .then(json => planDevicesSchema.parse(JSON.parse(json)))
      .then(async (info) => {
        if (!isAlive()) return
        const enabled = info.deviceSharingEnabled !== false
        setSharingEnabled(enabled)
        if (info.tailscaleMode) setTailscaleMode(info.tailscaleMode)
        if (info.tailscaleSession?.port !== undefined) setLocalPort(info.tailscaleSession.port)
        if (enabled && info.tailscaleSession?.active && info.tailscaleSession.hostname !== null) {
          const activeStatus: TailscaleStatus = {
            mode: info.tailscaleMode ?? 'system',
            state: 'connected',
            url: info.tailscaleSession.url,
            hostname: info.tailscaleSession.hostname,
            approvalUrl: null,
            autoConnect: false,
            writable: true,
            detail: null,
            localPort: info.tailscaleSession.port,
          }
          setUiState({ phase: 'ready', status: activeStatus })
          if (isLoopback) {
            try {
              const link = tailscalePairingLinkSchema.parse(JSON.parse(await tailscalePairingLink()))
              if (isAlive()) setPairing(link)
            } catch {
              // If pairing link minting fails on reopen, the user can still copy the link or turn off cleanly.
            }
          }
        }
      })
      .catch(() => {
        if (isAlive()) setSharingEnabled(true)
      })
    return () => { controller.abort() }
  }, [isLoopback, plan, tailscalePairingLink])

  const handleCheck = async (): Promise<void> => {
    setBusy('checking')
    setActionError(null)
    try {
      const next = tailscaleStatusSchema.parse(JSON.parse(await tailscaleStatus()))
      setTailscaleMode(next.mode)
      if (next.localPort !== undefined && next.localPort !== null) setLocalPort(next.localPort)
      setUiState({ phase: 'ready', status: next })
      await loadPairing(next)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setUiState(prev => prev.phase === 'ready' ? prev : { phase: 'error', message })
      setActionError(t('tailscaleLoadFailed', { error: message }))
    } finally {
      setBusy(null)
    }
  }

  const handleConnect = async (): Promise<void> => {
    setBusy('connecting')
    setActionError(null)
    setCopiedLink(false)
    try {
      const next = tailscaleStatusSchema.parse(JSON.parse(await tailscaleConnect()))
      setTailscaleMode(next.mode)
      if (next.localPort !== undefined && next.localPort !== null) setLocalPort(next.localPort)
      setUiState({ phase: 'ready', status: next })
      await loadPairing(next)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  const handleDisconnect = async (): Promise<void> => {
    setBusy('disconnecting')
    setActionError(null)
    setCopiedLink(false)
    try {
      const next = tailscaleStatusSchema.parse(JSON.parse(await tailscaleDisconnect()))
      setTailscaleMode(next.mode)
      if (next.localPort !== undefined && next.localPort !== null) setLocalPort(next.localPort)
      setUiState({ phase: 'ready', status: next })
      setPairing(null)
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error))
    } finally {
      setBusy(null)
    }
  }

  const handleCopyLink = async (url: string): Promise<void> => {
    const ok = await copyText(url)
    if (!ok) {
      setActionError(t('tailscaleCopyFailed'))
      return
    }
    setActionError(null)
    setCopiedLink(true)
    clearTimeout(copiedLinkTimer.current)
    copiedLinkTimer.current = setTimeout(() => { setCopiedLink(false) }, 2500)
  }

  const manual = useMemo(() => buildManualCommands(localPort), [localPort])

  const handleCopyManual = async (): Promise<void> => {
    const ok = await copyText(`${manual.start}\n${manual.stop}`)
    if (!ok) {
      setActionError(t('tailscaleCopyFailed'))
      return
    }
    setActionError(null)
    setCopiedManual(true)
    clearTimeout(copiedManualTimer.current)
    copiedManualTimer.current = setTimeout(() => { setCopiedManual(false) }, 2500)
  }

  const qrSvg = useMemo(() => {
    if (pairing === null) return null
    const matrix = encodeQrMatrix(pairing.pairingUrl)
    return qrSvgPath(matrix, 4)
  }, [pairing])

  const headerBadge = topBadge(t, uiState, busy)
  const installBadge = step1Badge(t, uiState)
  const status = uiState.phase === 'ready' ? uiState.status : null
  const isStep1Ready = status !== null && (status.state === 'ready' || status.state === 'needs-https-approval' || status.state === 'connected')
  const isConnected = status?.state === 'connected'

  return (
    <section className={css.section} aria-labelledby="partnerds-other-devices-title">
      <div className={css.heading}>
        <h2 id="partnerds-other-devices-title" className={css.title}>{t('otherDevicesTitle')}</h2>
        <p className={css.subtitle}>{t('otherDevicesSubtitle')}</p>
      </div>

      {!sharingEnabled && (
        <div className={css.card}>
          <div className={css.cardHeader}>
            <h3 className={css.cardTitle}>{t('otherDevicesTitle')}</h3>
            <span className={css.badge}>{t('otherDevicesDisabledBadge')}</span>
          </div>
          <p className={css.body}>{t('otherDevicesDisabledBody')}</p>
        </div>
      )}

      {sharingEnabled && !isLoopback && (
        <div className={css.card}>
          <div className={css.cardHeader}>
            <h3 className={css.cardTitle}>{t('tailscaleCardTitle')}</h3>
            <span className={`${css.badge} ${css.badgeConnected}`} role="status">
              <span className={css.badgeDot} aria-hidden="true" />
              {t('tailscaleRemoteConnectedBadge')}
            </span>
          </div>
          <p className={css.body}>{t('tailscaleRemoteReadOnly')}</p>
          <div className={css.actions}>
            <Button variant="outline" disabled>{t('tailscaleDisconnect')}</Button>
          </div>
        </div>
      )}

      {sharingEnabled && isLoopback && (
        <div className={css.card}>
          <div className={css.cardHeader}>
            <div className={css.cardTitleGroup}>
              <h3 className={css.cardTitle}>{t('tailscaleCardTitle')}</h3>
              <span className={css.pill}>{t('tailscaleFreeBadge')}</span>
            </div>
            <span className={badgeClassName(headerBadge.tone)} role="status">
              {headerBadge.tone === 'connected' && <span className={css.badgeDot} aria-hidden="true" />}
              {headerBadge.label}
            </span>
          </div>

          <p className={css.reassurance}>{t('tailscalePrivacyReassurance')}</p>

          <ol className={css.steps}>
            <li className={css.step}>
              <span className={isStep1Ready ? `${css.stepNumber} ${css.stepNumberDone}` : css.stepNumber} aria-hidden="true">1</span>
              <div className={css.stepContent}>
                <div className={css.stepHeader}>
                  <h4 className={css.stepTitle}>{t('tailscaleStep1Title')}</h4>
                  {installBadge !== null && (
                    <span className={badgeClassName(installBadge.tone)} role="status">{installBadge.label}</span>
                  )}
                </div>
                <p className={css.body}>{t('tailscaleStep1Body')}</p>
                {status?.state === 'not-installed' && <p className={css.statusNote}>{t('tailscaleNotInstalledBody')}</p>}
                {status?.state === 'signed-out' && <p className={css.statusNote}>{t('tailscaleSignedOutBody')}</p>}
                {isStep1Ready && status.hostname && (
                  <p className={css.statusNote}>{t('tailscaleReadyBody', { hostname: status.hostname })}</p>
                )}
                <div className={css.actions}>
                  <a className={css.linkButton} href={TAILSCALE_DOWNLOAD_URL} target="_blank" rel="noreferrer">
                    {t('tailscaleDownloadAction')}
                  </a>
                  <Button variant="outline" disabled={busy !== null} onClick={() => { void handleCheck() }}>
                    {busy === 'checking' ? t('tailscaleChecking') : t('tailscaleCheckAction')}
                  </Button>
                </div>
              </div>
            </li>

            <li className={css.step}>
              <span className={isConnected ? `${css.stepNumber} ${css.stepNumberDone}` : css.stepNumber} aria-hidden="true">2</span>
              <div className={css.stepContent}>
                <div className={css.stepHeader}>
                  <h4 className={css.stepTitle}>{t('tailscaleStep2Title')}</h4>
                  {status?.state === 'needs-https-approval' && (
                    <span className={badgeClassName('attention')} role="status">{t('tailscaleApprovalBadge')}</span>
                  )}
                </div>
                <p className={css.body}>
                  {t('tailscaleStep2BodyPrefix')}
                  <strong>{t('tailscaleStep2BodyNav')}</strong>
                  {t('tailscaleStep2BodyMid')}
                  <strong>{t('tailscaleStep2BodySection')}</strong>
                  {t('tailscaleStep2BodyAnd')}
                  <strong>{t('tailscaleStep2BodyAction')}</strong>
                  {t('tailscaleStep2BodySuffix')}
                </p>
                <div className={css.actions}>
                  <a className={css.linkButton} href={TAILSCALE_DNS_SETTINGS_URL} target="_blank" rel="noreferrer">
                    {t('tailscaleOpenDnsSettings')}
                  </a>
                </div>
                {status?.state === 'needs-https-approval' && (
                  <div className={css.approvalBox}>
                    <p className={css.statusNote}>{t('tailscaleApprovalBody')}</p>
                    {status.approvalUrl && (
                      <div className={css.actions}>
                        <a className={css.linkButton} href={status.approvalUrl} target="_blank" rel="noreferrer">
                          {t('tailscaleApprovalAction')}
                        </a>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </li>

            <li className={css.step}>
              <span className={isConnected ? `${css.stepNumber} ${css.stepNumberDone}` : css.stepNumber} aria-hidden="true">3</span>
              <div className={css.stepContent}>
                <h4 className={css.stepTitle}>{t('tailscaleStep3Title')}</h4>
                <p className={css.phoneReminder}>
                  {t('tailscalePhonePrereqPrefix')}
                  <strong>{t('tailscalePhonePrereqApp')}</strong>
                  {t('tailscalePhonePrereqMid')}
                  <strong>{t('tailscalePhonePrereqOn')}</strong>
                  {t('tailscalePhonePrereqSuffix')}
                </p>
                {!isConnected && (
                  <>
                    <p className={css.body}>{t('tailscaleStep3Body')}</p>
                    <div className={css.actions}>
                      <Button variant="primary" disabled={busy !== null} onClick={() => { void handleConnect() }}>
                        {busy === 'connecting' ? t('tailscaleConnecting') : t('tailscaleConnectAction')}
                      </Button>
                    </div>
                  </>
                )}

                {status?.state === 'connected' && (
                  <>
                    <div className={css.connectedLayout}>
                      <div className={css.qrColumn}>
                        {!qrExpired && qrSvg !== null ? (
                          <div className={css.qrCard}>
                            <svg
                              className={css.qrSvg}
                              viewBox={`0 0 ${String(qrSvg.viewBoxSize)} ${String(qrSvg.viewBoxSize)}`}
                              role="img"
                              aria-label={t('tailscaleQrLabel')}
                              shapeRendering="crispEdges"
                            >
                              <rect width={qrSvg.viewBoxSize} height={qrSvg.viewBoxSize} fill="#ffffff" />
                              <path d={qrSvg.d} fill="#111315" />
                            </svg>
                          </div>
                        ) : (
                          <div className={css.qrExpiredBox} role="status">
                            {t('tailscaleQrExpiredNote')}
                          </div>
                        )}
                        {!qrExpired && <p className={css.qrExpiry}>{t('tailscaleQrSingleUseNote')}</p>}
                      </div>
                      <div className={css.qrDetails}>
                        {status.url && (
                          <div className={css.addressBox}>
                            <span className={css.addressLabel}>{t('tailscalePrivateLinkLabel')}</span>
                            <span className={css.addressValue}>{status.url}</span>
                          </div>
                        )}
                        <p className={css.body}>{t('tailscaleQrHelp')}</p>
                        <p className={css.troubleshoot}>{t('tailscaleQrTroubleshoot')}</p>
                        <div className={css.actions}>
                          <Button variant="outline" disabled={busy !== null} onClick={() => { void handleRefreshQr() }}>
                            {busy === 'refreshing-qr' ? t('tailscaleRefreshingQr') : t('tailscaleNewQrAction')}
                          </Button>
                          {status.url && (
                            <Button variant="outline" disabled={busy !== null} onClick={() => { void handleCopyLink(status.url ?? '') }}>
                              {copiedLink ? t('copied') : t('tailscaleCopyLink')}
                            </Button>
                          )}
                          <Button variant="outline" disabled={busy !== null} onClick={() => { void handleDisconnect() }}>
                            {busy === 'disconnecting' ? t('tailscaleDisconnecting') : t('tailscaleDisconnect')}
                          </Button>
                        </div>
                      </div>
                    </div>
                    <p className={css.footnote}>{t('tailscaleQuitNote')}</p>
                  </>
                )}
              </div>
            </li>
          </ol>

          {actionError && <p className={css.error} role="alert">{actionError}</p>}

          <details className={css.manualDetails}>
            <summary className={css.manualSummary}>{t('tailscaleManualSummary')}</summary>
            <div className={css.manualBody}>
              <p className={css.body}>{t('tailscaleManualHelp')}</p>
              <div className={css.commandBlock}>
                <div className={css.commandRow}>
                  <span className={css.commandLabel}>{t('tailscaleManualStartLabel')}</span>
                  <code className={css.commandCode}>{manual.start}</code>
                </div>
                <div className={css.commandRow}>
                  <span className={css.commandLabel}>{t('tailscaleManualStopLabel')}</span>
                  <code className={css.commandCode}>{manual.stop}</code>
                </div>
              </div>
              <div className={css.actions}>
                <Button variant="outline" onClick={() => { void handleCopyManual() }}>
                  {copiedManual ? t('copied') : t('tailscaleManualCopy')}
                </Button>
              </div>
            </div>
          </details>
        </div>
      )}

      <RelayComingSoonCard t={t} />

      {tailscaleMode === 'mock' && (
        <p className={css.previewNote}>{t('tailscalePreviewNote')}</p>
      )}
    </section>
  )
}
