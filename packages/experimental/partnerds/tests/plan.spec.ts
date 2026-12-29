/** The Host reports plan, subscription gating, and public-edition safety switches without reading storage. */
import { Context } from '@deepseek-ai/cordis'
import { expect, test } from 'vitest'
import Partnerds from '../src/index.ts'
import { resolvePublicPartnerdsRoot } from '../src/vault-storage.ts'

test('Pro is off unless the configuration turns it on', () => {
  expect(Partnerds.Config({} as never)).toMatchObject({
    pro: false,
    examplePortfolioOnly: false,
    defaultMode: 'real',
    storageScope: 'default',
    allowExternalLogoLookup: true,
    deviceSharingEnabled: true,
    lanSharingEnabled: false,
  })
  expect(Partnerds.Config({ pro: true } as never)).toMatchObject({ pro: true })
})

test.each([false, true])('plan reports pro: %s and subscriptionRequired without reading storage', async (pro) => {
  const ctx = new Context()
  await ctx.plugin(() => {})
  try {
    const service = new Partnerds(ctx, Partnerds.Config({ dataDirectory: 'relative', pro } as never))
    expect(JSON.parse(await service.plan())).toEqual({
      pro,
      subscriptionRequired: !pro,
      examplePortfolioOnly: false,
      defaultMode: 'real',
      allowExternalLogoLookup: true,
      deviceSharingEnabled: true,
      lanSharingEnabled: false,
      tailscaleMode: 'system',
      tailscaleSession: { active: false, url: null, hostname: null, port: null },
      updateCheck: { enabled: false, currentVersion: '0.0.0' },
    })
    expect(JSON.parse(await service.checkUpdate(false))).toMatchObject({ enabled: false, status: 'disabled' })
  } finally { await ctx.fiber.dispose() }
})

test('public-edition safety flags keep example-only, offline logos, and disabled sharing enforced', async () => {
  const ctx = new Context()
  await ctx.plugin(() => {})
  try {
    const service = new Partnerds(ctx, Partnerds.Config({
      dataDirectory: 'relative',
      pro: false,
      examplePortfolioOnly: true,
      allowExternalLogoLookup: false,
      deviceSharingEnabled: false,
    } as never))
    expect(JSON.parse(await service.plan())).toEqual({
      pro: false,
      subscriptionRequired: true,
      examplePortfolioOnly: true,
      defaultMode: 'examples',
      allowExternalLogoLookup: false,
      deviceSharingEnabled: false,
      lanSharingEnabled: false,
      tailscaleMode: 'mock',
      tailscaleSession: { active: false, url: null, hostname: null, port: null },
      updateCheck: { enabled: false, currentVersion: '0.0.0' },
    })
    expect(JSON.parse(await service.read())).toMatchObject({ partners: [] })
    expect(JSON.parse(await service.portfolioRevision())).toEqual({ revision: 0 })
    expect(JSON.parse(await service.storageInfo())).toEqual({ displayPath: '', absolutePath: '', canOpen: false, fileManager: '' })
    await expect(service.write(0, '{}')).rejects.toThrow('example portfolio only')
    await expect(service.openDataFolder(new AbortController().signal)).rejects.toThrow('example-only')
    await expect(service.findLogos('https://partnerds.ing/', new AbortController().signal)).rejects.toThrow('logo:disabled')
    expect(JSON.parse(await service.tailscaleStatus(new AbortController().signal))).toMatchObject({
      mode: 'mock',
      state: 'not-installed',
      autoConnect: false,
      writable: false,
    })
    await expect(service.tailscaleConnect(new AbortController().signal)).rejects.toThrow('Device sharing is turned off')
  } finally { await ctx.fiber.dispose() }
})

test('public storageScope isolates portfolio storage away from Documents/Partnerds and Partnerds Preview', async () => {
  expect(resolvePublicPartnerdsRoot(undefined, '/Users/example', {}, 'darwin'))
    .toBe('/Users/example/Library/Application Support/Partnerds Public/Portfolio')
  expect(resolvePublicPartnerdsRoot(undefined, '/Users/example', { PARTNERDS_PUBLIC_HOME: '/tmp/partnerds-pub' }, 'darwin'))
    .toBe('/tmp/partnerds-pub/Portfolio')
  expect(() => resolvePublicPartnerdsRoot('/Users/example/Documents/Partnerds', '/Users/example', {}, 'darwin'))
    .toThrow(/cannot use everyday/)
  expect(() => resolvePublicPartnerdsRoot('/Users/example/Library/Application Support/Partnerds Preview', '/Users/example', {}, 'darwin'))
    .toThrow(/cannot use everyday/)
  expect(() => resolvePublicPartnerdsRoot('/Volumes/External/Partnerds Data/Portfolio', '/Users/example', {}, 'darwin'))
    .toThrow(/cannot use everyday/)

  const ctx = new Context()
  await ctx.plugin(() => {})
  try {
    const service = new Partnerds(ctx, Partnerds.Config({
      dataDirectory: '/Users/example/Documents/Partnerds',
      storageScope: 'public',
      defaultMode: 'examples',
      examplePortfolioOnly: false,
      pro: false,
      allowExternalLogoLookup: false,
      deviceSharingEnabled: false,
    } as never))
    expect(JSON.parse(await service.plan())).toEqual({
      pro: false,
      subscriptionRequired: true,
      examplePortfolioOnly: false,
      defaultMode: 'examples',
      allowExternalLogoLookup: false,
      deviceSharingEnabled: false,
      lanSharingEnabled: false,
      tailscaleMode: 'mock',
      tailscaleSession: { active: false, url: null, hostname: null, port: null },
      updateCheck: { enabled: false, currentVersion: '0.0.0' },
    })
    await expect(service.read()).rejects.toThrow(/cannot use everyday/)
    await expect(service.storageInfo()).rejects.toThrow(/cannot use everyday/)
  } finally { await ctx.fiber.dispose() }
})
