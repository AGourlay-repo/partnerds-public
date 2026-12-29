// @vitest-environment jsdom
/** Settings → Other devices guided Tailscale setup, Partnerds Relay card, and local inline SVG QR generation. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OtherDevices } from '../src/client/OtherDevices.tsx'
import { encodeQrMatrix, qrSvgPath } from '../src/client/qr.ts'
import { en } from '../src/client/locales.ts'
import { TAILSCALE_DNS_SETTINGS_URL, TAILSCALE_DOWNLOAD_URL, type TailscaleStatus } from '../src/tailscale-types.ts'

afterEach(cleanup)

function translate(key: keyof typeof en, params?: Record<string, string>): string {
  return Object.entries(params ?? {}).reduce<string>((text, [name, value]) => text.replace(`{${name}}`, value), en[key])
}

function makeStatus(overrides: Partial<TailscaleStatus> = {}): string {
  const status: TailscaleStatus = {
    mode: 'system',
    state: 'ready',
    url: 'https://studio-mac.tail-example.ts.net',
    hostname: 'studio-mac.tail-example.ts.net',
    approvalUrl: null,
    autoConnect: false,
    writable: true,
    detail: null,
    localPort: 54321,
    ...overrides,
  }
  return JSON.stringify(status)
}

function makePlan(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    pro: false,
    subscriptionRequired: true,
    examplePortfolioOnly: false,
    defaultMode: 'examples',
    allowExternalLogoLookup: false,
    deviceSharingEnabled: true,
    lanSharingEnabled: false,
    tailscaleMode: 'system',
    tailscaleSession: { active: false, url: null, hostname: null, port: 54321 },
    ...overrides,
  })
}

describe('local QR code encoder', () => {
  it('encodes pairing URLs into a valid ISO QR matrix and SVG path', () => {
    const matrix = encodeQrMatrix('https://studio-mac.tail-example.ts.net/?token=AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_12345')
    expect(matrix.version).toBeGreaterThanOrEqual(4)
    expect(matrix.size).toBe(matrix.version * 4 + 17)
    expect(matrix.modules).toHaveLength(matrix.size * matrix.size)
    // Top-left finder pattern corner and center are dark.
    expect(matrix.modules[0]).toBe(true)
    expect(matrix.modules[3 * matrix.size + 3]).toBe(true)
    const { d, viewBoxSize } = qrSvgPath(matrix, 4)
    expect(viewBoxSize).toBe(matrix.size + 8)
    expect(d.startsWith('M')).toBe(true)
  })

  it('rejects oversized payloads', () => {
    expect(() => encodeQrMatrix('x'.repeat(500))).toThrow()
  })
})

describe('OtherDevices settings section', () => {
  it('stays strictly off by default on mount with zero Tailscale or LAN calls and renders Relay Coming soon card', async () => {
    const fetchSpy = vi.fn()
    vi.stubGlobal('fetch', fetchSpy)
    const tailscaleStatus = vi.fn(async () => makeStatus())
    const tailscaleConnect = vi.fn(async () => makeStatus({ state: 'connected' }))
    const tailscaleDisconnect = vi.fn(async () => makeStatus({ state: 'ready' }))
    const tailscalePairingLink = vi.fn(async () => JSON.stringify({
      url: 'https://studio-mac.tail-example.ts.net',
      pairingUrl: 'https://studio-mac.tail-example.ts.net/?token=fixture',
    }))
    try {
      const { container } = render(
        <OtherDevices
          t={translate as never}
          isLoopback={true}
          plan={async () => makePlan()}
          tailscaleStatus={tailscaleStatus}
          tailscaleConnect={tailscaleConnect}
          tailscaleDisconnect={tailscaleDisconnect}
          tailscalePairingLink={tailscalePairingLink}
        />,
      )
      expect(await screen.findByText(en.tailscalePrivacyReassurance)).toBeTruthy()
      expect(screen.getByText(en.tailscaleOffDefaultBadge)).toBeTruthy()
      expect(screen.getByText(en.tailscaleStep1Title)).toBeTruthy()
      expect(screen.getByText(en.tailscaleStep2Title)).toBeTruthy()
      expect(screen.getByText(en.tailscaleStep3Title)).toBeTruthy()
      expect(screen.getByText(en.relayCardTitle)).toBeTruthy()
      expect(screen.getByText(en.relayComingSoonBadge)).toBeTruthy()
      expect(screen.getByText(en.relayCardBody)).toBeTruthy()

      const download = screen.getByRole('link', { name: en.tailscaleDownloadAction }) as HTMLAnchorElement
      expect(download.href).toBe(TAILSCALE_DOWNLOAD_URL)
      const dnsSettings = screen.getByRole('link', { name: en.tailscaleOpenDnsSettings }) as HTMLAnchorElement
      expect(dnsSettings.href).toBe(TAILSCALE_DNS_SETTINGS_URL)

      // Step 2 brand-new account click-path and Step 3 phone prerequisite reminder are visible.
      expect(screen.getByText(en.tailscaleStep2BodyNav)).toBeTruthy()
      expect(screen.getByText(en.tailscaleStep2BodySection)).toBeTruthy()
      expect(screen.getByText(en.tailscaleStep2BodyAction)).toBeTruthy()
      expect(container.textContent).toContain(
        'If Tailscale opens a welcome screen first, finish or skip it—then open Network → DNS in the left sidebar, scroll down to HTTPS Certificates, and click Enable HTTPS.',
      )
      expect(container.textContent).toContain(
        'Before scanning: make sure the free Tailscale app is installed on your phone, signed into the same account, and toggled ON.',
      )

      // Strict default-off guarantee: no Tailscale binary invocation or LAN fetch on mount.
      expect(tailscaleStatus).not.toHaveBeenCalled()
      expect(tailscaleConnect).not.toHaveBeenCalled()
      expect(tailscaleDisconnect).not.toHaveBeenCalled()
      expect(tailscalePairingLink).not.toHaveBeenCalled()
      expect(fetchSpy).not.toHaveBeenCalled()

      // Zero personal Same Wi-Fi or personal domain strings appear in the public settings screen.
      const text = container.textContent ?? ''
      expect(text).not.toMatch(/Same Wi-Fi/i)
      expect(text).not.toMatch(/lan\.partnerds\.ing/i)
      expect(text).not.toMatch(/preview\.partnerds\.ing/i)
      expect(text).not.toMatch(/Cloudflare/i)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('checks Tailscale only when clicked and renders not-installed, signed-out, and ready states cleanly', async () => {
    const responses = [
      makeStatus({ state: 'not-installed', url: null, hostname: null }),
      makeStatus({ state: 'signed-out', url: null, hostname: null }),
      makeStatus({ state: 'ready' }),
    ]
    let call = 0
    const tailscaleStatus = vi.fn(async () => responses[call++] ?? makeStatus())

    render(
      <OtherDevices
        t={translate as never}
        isLoopback={true}
        plan={async () => makePlan()}
        tailscaleStatus={tailscaleStatus}
        tailscaleConnect={vi.fn()}
        tailscaleDisconnect={vi.fn()}
        tailscalePairingLink={vi.fn()}
      />,
    )

    const checkBtn = await screen.findByRole('button', { name: en.tailscaleCheckAction })
    expect(tailscaleStatus).not.toHaveBeenCalled()

    fireEvent.click(checkBtn)
    expect(await screen.findByText(en.tailscaleNotInstalledBody)).toBeTruthy()
    expect(screen.getAllByText(en.tailscaleNotInstalledBadge).length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getByRole('button', { name: en.tailscaleCheckAction }))
    expect(await screen.findByText(en.tailscaleSignedOutBody)).toBeTruthy()
    expect(screen.getAllByText(en.tailscaleSignedOutBadge).length).toBeGreaterThanOrEqual(1)

    fireEvent.click(screen.getByRole('button', { name: en.tailscaleCheckAction }))
    expect(await screen.findByText(translate('tailscaleReadyBody', { hostname: 'studio-mac.tail-example.ts.net' }))).toBeTruthy()
    expect(screen.getAllByText(en.tailscaleReadyBadge).length).toBeGreaterThanOrEqual(1)
    expect(tailscaleStatus).toHaveBeenCalledTimes(3)
  })

  it('surfaces the exact Tailscale HTTPS enablement URL cleanly in Step 2 instead of raw CLI errors', async () => {
    const tailscaleConnect = vi.fn(async () => makeStatus({
      state: 'needs-https-approval',
      approvalUrl: 'https://login.tailscale.com/f/serve?node=abc',
    }))
    render(
      <OtherDevices
        t={translate as never}
        isLoopback={true}
        plan={async () => makePlan()}
        tailscaleStatus={vi.fn()}
        tailscaleConnect={tailscaleConnect}
        tailscaleDisconnect={vi.fn()}
        tailscalePairingLink={vi.fn()}
      />,
    )

    fireEvent.click(await screen.findByRole('button', { name: en.tailscaleConnectAction }))
    expect(await screen.findByText(en.tailscaleApprovalBody)).toBeTruthy()
    const approval = screen.getByRole('link', { name: en.tailscaleApprovalAction }) as HTMLAnchorElement
    expect(approval.href).toBe('https://login.tailscale.com/f/serve?node=abc')
  })

  it('turns on Tailscale in one click, shows QR code + phone helper + New QR code + copyable link, and turns off cleanly', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })

    const tailscaleConnect = vi.fn(async () => makeStatus({ mode: 'mock', state: 'connected', autoConnect: false }))
    const tailscaleDisconnect = vi.fn(async () => makeStatus({ mode: 'mock', state: 'ready', autoConnect: false }))
    let codeIndex = 0
    const tailscalePairingLink = vi.fn(async () => JSON.stringify({
      url: 'https://studio-mac.tail-example.ts.net',
      pairingUrl: `https://studio-mac.tail-example.ts.net/partnerds/tailscale-pair?code=mock-code-${String(++codeIndex)}`,
      expiresAt: Date.now() + 120_000,
    }))

    render(
      <OtherDevices
        t={translate as never}
        isLoopback={true}
        plan={async () => makePlan({ tailscaleMode: 'mock' })}
        tailscaleStatus={vi.fn()}
        tailscaleConnect={tailscaleConnect}
        tailscaleDisconnect={tailscaleDisconnect}
        tailscalePairingLink={tailscalePairingLink}
      />,
    )

    expect(await screen.findByText(en.tailscalePreviewNote)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: en.tailscaleConnectAction }))

    expect(await screen.findByText(en.tailscaleConnectedBadge)).toBeTruthy()
    expect(screen.getByText(en.tailscaleQrHelp)).toBeTruthy()
    expect(screen.getByText(en.tailscaleQrSingleUseNote)).toBeTruthy()
    expect(screen.getByText(en.tailscaleQrTroubleshoot)).toBeTruthy()
    expect(screen.getByText(en.tailscaleQuitNote)).toBeTruthy()
    const qr = await screen.findByRole('img', { name: en.tailscaleQrLabel })
    expect(qr.tagName.toLowerCase()).toBe('svg')
    const firstQrPath = qr.querySelector('path')?.getAttribute('d')
    expect(firstQrPath).toBeTruthy()

    // Clicking New QR code mints a fresh single-use QR code.
    fireEvent.click(screen.getByRole('button', { name: en.tailscaleNewQrAction }))
    expect(tailscalePairingLink).toHaveBeenCalledTimes(2)
    await vi.waitFor(() => {
      expect(screen.getByRole('img', { name: en.tailscaleQrLabel }).querySelector('path')?.getAttribute('d')).not.toBe(firstQrPath)
    })

    fireEvent.click(screen.getByRole('button', { name: en.tailscaleCopyLink }))
    expect(await screen.findByRole('button', { name: en.copied })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith('https://studio-mac.tail-example.ts.net')

    fireEvent.click(screen.getByRole('button', { name: en.tailscaleDisconnect }))
    expect(await screen.findByRole('button', { name: en.tailscaleConnectAction })).toBeTruthy()
    expect(screen.queryByRole('img', { name: en.tailscaleQrLabel })).toBeNull()
  })

  it('shows expired QR guidance once the 2-minute handoff window elapses until New QR code is clicked', async () => {
    const tailscalePairingLink = vi.fn(async () => JSON.stringify({
      url: 'https://studio-mac.tail-example.ts.net',
      pairingUrl: 'https://studio-mac.tail-example.ts.net/partnerds/tailscale-pair?code=expired-code',
      expiresAt: Date.now() - 1_000,
    }))
    render(
      <OtherDevices
        t={translate as never}
        isLoopback={true}
        plan={async () => makePlan({
          tailscaleSession: {
            active: true,
            url: 'https://studio-mac.tail-example.ts.net',
            hostname: 'studio-mac.tail-example.ts.net',
            port: 54321,
          },
        })}
        tailscaleStatus={vi.fn()}
        tailscaleConnect={vi.fn()}
        tailscaleDisconnect={vi.fn()}
        tailscalePairingLink={tailscalePairingLink}
      />,
    )
    expect(await screen.findByText(en.tailscaleQrExpiredNote)).toBeTruthy()
    expect(screen.queryByRole('img', { name: en.tailscaleQrLabel })).toBeNull()
  })

  it('keeps manual commands collapsed by default and lets power users copy exact commands without calling Tailscale', async () => {
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    const tailscaleStatus = vi.fn()

    const { container } = render(
      <OtherDevices
        t={translate as never}
        isLoopback={true}
        plan={async () => makePlan({ tailscaleSession: { active: false, url: null, hostname: null, port: 48210 } })}
        tailscaleStatus={tailscaleStatus}
        tailscaleConnect={vi.fn()}
        tailscaleDisconnect={vi.fn()}
        tailscalePairingLink={vi.fn()}
      />,
    )

    const summary = await screen.findByText(en.tailscaleManualSummary)
    const details = container.querySelector('details') as HTMLDetailsElement
    expect(details.open).toBe(false)

    fireEvent.click(summary)
    expect(await screen.findByText('tailscale serve --bg http://127.0.0.1:48210')).toBeTruthy()
    expect(screen.getByText('tailscale serve reset')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: en.tailscaleManualCopy }))
    expect(await screen.findByRole('button', { name: en.copied })).toBeTruthy()
    expect(writeText).toHaveBeenCalledWith('tailscale serve --bg http://127.0.0.1:48210\ntailscale serve reset')
    expect(tailscaleStatus).not.toHaveBeenCalled()
  })

  it('restores active session state from in-memory plan on reopen without re-probing Tailscale', async () => {
    const tailscaleStatus = vi.fn()
    const tailscalePairingLink = vi.fn(async () => JSON.stringify({
      url: 'https://studio-mac.tail-example.ts.net',
      pairingUrl: 'https://studio-mac.tail-example.ts.net/?token=session-token',
    }))

    render(
      <OtherDevices
        t={translate as never}
        isLoopback={true}
        plan={async () => makePlan({
          tailscaleSession: {
            active: true,
            url: 'https://studio-mac.tail-example.ts.net',
            hostname: 'studio-mac.tail-example.ts.net',
            port: 54321,
          },
        })}
        tailscaleStatus={tailscaleStatus}
        tailscaleConnect={vi.fn()}
        tailscaleDisconnect={vi.fn()}
        tailscalePairingLink={tailscalePairingLink}
      />,
    )

    expect(await screen.findByText(en.tailscaleConnectedBadge)).toBeTruthy()
    expect(await screen.findByRole('img', { name: en.tailscaleQrLabel })).toBeTruthy()
    expect(tailscaleStatus).not.toHaveBeenCalled()
    expect(tailscalePairingLink).toHaveBeenCalledTimes(1)
  })

  it('renders remote read-only view with Turn off disabled when not on loopback', async () => {
    const tailscaleStatus = vi.fn()
    const tailscalePairingLink = vi.fn()
    render(
      <OtherDevices
        t={translate as never}
        isLoopback={false}
        plan={async () => makePlan()}
        tailscaleStatus={tailscaleStatus}
        tailscaleConnect={vi.fn()}
        tailscaleDisconnect={vi.fn()}
        tailscalePairingLink={tailscalePairingLink}
      />,
    )
    expect(await screen.findByText(en.tailscaleRemoteConnectedBadge)).toBeTruthy()
    expect(screen.getByText(en.tailscaleRemoteReadOnly)).toBeTruthy()
    expect(screen.getByRole('button', { name: en.tailscaleDisconnect }).hasAttribute('disabled')).toBe(true)
    expect(tailscaleStatus).not.toHaveBeenCalled()
    expect(tailscalePairingLink).not.toHaveBeenCalled()
    expect(screen.queryByRole('img', { name: en.tailscaleQrLabel })).toBeNull()
  })
})
