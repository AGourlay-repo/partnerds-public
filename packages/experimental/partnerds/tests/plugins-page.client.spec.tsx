// @vitest-environment jsdom
/** The Plugins page gates all plugins behind an active Partnerds subscription. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { PluginsPage } from '../src/client/PluginsPage.tsx'
import { en } from '../src/client/locales.ts'

afterEach(() => {
  cleanup()
  delete (window as { webkit?: unknown }).webkit
})

/** Stand in for the Partnerds Mac app's `partnerdsPal` message handler. */
function installBridge() {
  const postMessage = vi.fn()
  ;(window as { webkit?: unknown }).webkit = { messageHandlers: { partnerdsPal: { postMessage } } }
  return postMessage
}

function translate(key: keyof typeof en): string { return en[key] }

it('shows Pal with an Open button for a Pro installation', async () => {
  render(<PluginsPage t={translate as never} plan={async () => JSON.stringify({ pro: true })} />)
  expect(await screen.findByRole('button', { name: en.openPal })).toBeTruthy()
  expect(screen.getByRole('heading', { name: en.palPlugin })).toBeTruthy()
  expect(screen.getByText(en.pro)).toBeTruthy()
  expect(screen.queryByText(en.palLocked)).toBeNull()
  expect(screen.queryByText(en.pluginSubscriptionBannerTitle)).toBeNull()
})

it('locks all plugins behind a subscription requirement without Pro', async () => {
  const postMessage = installBridge()
  render(<PluginsPage t={translate as never} plan={async () => JSON.stringify({ pro: false, subscriptionRequired: true })} />)
  expect(await screen.findByText(en.pluginSubscriptionBannerTitle)).toBeTruthy()
  expect(screen.getByText(en.palLocked)).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.openPal })).toBeNull()
  const lockedButton = screen.getByRole('button', { name: en.requiresSubscription })
  expect(lockedButton.hasAttribute('disabled')).toBe(true)
  fireEvent.click(lockedButton)
  expect(postMessage).not.toHaveBeenCalled()
  expect(screen.getAllByText(en.pluginSubscriptionLocked)).toHaveLength(4)
})

it('keeps Pal locked when the Host cannot be asked or answers something unreadable', async () => {
  const { unmount } = render(<PluginsPage t={translate as never} plan={async () => { throw new Error('offline') }} />)
  expect(await screen.findByText(en.palLocked)).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.openPal })).toBeNull()
  unmount()
  render(<PluginsPage t={translate as never} plan={async () => JSON.stringify({ pro: 'yes' })} />)
  expect(await screen.findByText(en.palLocked)).toBeTruthy()
  expect(screen.queryByRole('button', { name: en.openPal })).toBeNull()
})

it('still lists all planned plugins as discoverable and subscription-required', () => {
  render(<PluginsPage t={translate as never} plan={() => new Promise(() => undefined)} />)
  for (const key of ['brief', 'agreementPlugin', 'meetingPlugin', 'connectors'] as const) expect(screen.getByRole('heading', { name: en[key] })).toBeTruthy()
  expect(screen.getAllByText(en.subscriptionRequired).length).toBeGreaterThanOrEqual(5)
})

it('asks the Mac app to open Pal', async () => {
  const postMessage = installBridge()
  render(<PluginsPage t={translate as never} plan={async () => JSON.stringify({ pro: true })} />)
  fireEvent.click(await screen.findByRole('button', { name: en.openPal }))
  expect(postMessage).toHaveBeenCalledWith({ action: 'open' })
  expect(screen.queryByText(en.palDesktopOnly)).toBeNull()
})

it('shows why Pal did not open', async () => {
  installBridge()
  render(<PluginsPage t={translate as never} plan={async () => JSON.stringify({ pro: true })} />)
  await screen.findByRole('button', { name: en.openPal })
  act(() => { window.dispatchEvent(new CustomEvent('partnerds-native', { detail: { kind: 'palOpened', ok: false, text: 'Pal is missing.' } })) })
  expect(screen.getByRole('alert').textContent).toBe('Pal is missing.')
  act(() => { window.dispatchEvent(new CustomEvent('partnerds-native', { detail: { kind: 'palOpened', ok: true, text: '' } })) })
  expect(screen.queryByRole('alert')).toBeNull()
})

it('disables Open Pal in a plain browser', async () => {
  render(<PluginsPage t={translate as never} plan={async () => JSON.stringify({ pro: true })} />)
  expect((await screen.findByRole('button', { name: en.openPal })).hasAttribute('disabled')).toBe(true)
  expect(screen.getByText(en.palDesktopOnly)).toBeTruthy()
})
