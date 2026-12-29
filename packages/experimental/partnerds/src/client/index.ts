/** Partnerds client composition through supported main and sidebar slots. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import contribution from '@deepseek-ai/dsh-experimental-partnerds/remote'
import { z } from 'zod'
import { PortfolioModel } from './model.ts'
import { examplePortfolio } from '../examples.ts'
import { watchExternalChanges } from './external-refresh.ts'
import { createViewStore } from './view.ts'
import { en } from './locales.ts'
import { Sidebar } from './Sidebar.tsx'
import { Main } from './Main.tsx'
import type { Injected } from './props.ts'
import { JobModels } from './JobModels.tsx'
import type { JobModelsProps } from './JobModels.tsx'
import { OtherDevices } from './OtherDevices.tsx'
import type { OtherDevicesProps } from './OtherDevices.tsx'
import { AppUpdates } from './AppUpdates.tsx'
import type { AppUpdatesInjected } from './AppUpdates.tsx'
import { UpdateStore } from './update-store.ts'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings-models/client'

/** Required framework services; the Remote contribution belongs to this plugin. */
export const inject = ['remote']

/** Register the data projection, navigation, and Partnerds page.
 * @param ctx - Client context owning every registration lifetime.
 * @returns Cleanup for the generated Remote namespace.
 */
export async function apply(ctx: Context): Promise<() => Promise<void>> {
  const unmount = await ctx.remote.$mount(contribution)
  const ui = ctx.inject(['slots', 'layout', 'locale', 'remote.partnerds'], registerUi)
  try { await ui } catch (error) {
    await ui.dispose()
    await unmount()
    throw error
  }
  return async () => { await ui.dispose(); await unmount() }
}

function registerUi(ctx: Context): void {
  const model = new PortfolioModel({
    read: async () => {
      const result = await ctx.remote.partnerds.read()
      if (!result.ok) throw result.error
      return result.value
    },
    write: async (revision, json) => {
      const result = await ctx.remote.partnerds.write(revision, json)
      if (!result.ok) throw result.error
      return result.value
    },
    revision: async () => {
      const result = await ctx.remote.partnerds.portfolioRevision()
      if (!result.ok) throw result.error
      return result.value
    },
    interval: async () => {
      const result = await ctx.remote.partnerds.refreshInterval()
      if (!result.ok) throw result.error
      return result.value
    },
  })
  ctx.effect(() => () => { model.dispose() }, 'partnerds: projection lifetime')
  const updates = new UpdateStore(async (force) => {
    const result = await ctx.remote.partnerds.checkUpdate(force)
    if (!result.ok) throw result.error
    return result.value
  })
  ctx.effect(() => () => { updates.dispose() }, 'partnerds: update checker lifetime')
  // This private English-language preview retains English copy in either host locale.
  ctx.effect(() => ctx.locale.register('partnerds', { en }), 'partnerds: dictionaries')
  const store = createViewStore()
  const panel = 'partnerds' as MainPanelId
  const ask: Injected['ask'] = async (request, signal) => {
    const result = await ctx.remote.partnerds.ask(JSON.stringify(request), signal)
    if (!result.ok) throw result.error
    return result.value
  }
  const history: Injected['history'] = async (scope, examples, conversationId, exampleName) => {
    const result = await ctx.remote.partnerds.conversation(scope, examples, conversationId, exampleName)
    if (!result.ok) throw result.error
    return result.value
  }
  const listConversations: Injected['listConversations'] = async (scope, examples, exampleName) => {
    const result = await ctx.remote.partnerds.conversationList(scope, examples, exampleName)
    if (!result.ok) throw result.error
    return result.value
  }
  const createConversation: Injected['createConversation'] = async (scope, examples, exampleName) => {
    const result = await ctx.remote.partnerds.conversationCreate(scope, examples, exampleName)
    if (!result.ok) throw result.error
    return result.value
  }
  const models: Injected['models'] = async () => {
    const result = await ctx.remote.partnerds.models()
    if (!result.ok) throw result.error
    return result.value
  }
  const archiveConversation: Injected['archiveConversation'] = async (scope, examples, id, archived, exampleName) => {
    const result = await ctx.remote.partnerds.conversationArchive(scope, examples, id, archived, exampleName)
    if (!result.ok) throw result.error
  }
  const storageInfo: Injected['storageInfo'] = async () => {
    const result = await ctx.remote.partnerds.storageInfo()
    if (!result.ok) throw result.error
    return result.value
  }
  const plan: Injected['plan'] = async () => {
    const result = await ctx.remote.partnerds.plan()
    if (!result.ok) throw result.error
    return result.value
  }
  const openDataFolder: Injected['openDataFolder'] = async (signal) => {
    const result = await ctx.remote.partnerds.openDataFolder(signal)
    if (!result.ok) throw result.error
  }
  const logoImage: Injected['logoImage'] = async (partner) => {
    const result = await ctx.remote.partnerds.logoImage(partner)
    if (!result.ok) throw result.error
    return result.value
  }
  const injected = (): Injected => ({
    files: async (partner, id) => {
      const result = await ctx.remote.partnerds.agreementFiles(partner, id)
      if (!result.ok) throw result.error
      return result.value
    },
    summarizeMeeting: async (partner, meetingId, modelJson, signal) => {
      const result = await ctx.remote.partnerds.summarizeMeeting(partner, meetingId, modelJson, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    meetingInsights: async (partner, meetingId) => {
      const result = await ctx.remote.partnerds.meetingInsights(partner, meetingId)
      if (!result.ok) throw result.error
      return result.value
    },
    summarizeMeetingNow: async (partner, meetingId, modelJson, again, signal) => {
      const result = await ctx.remote.partnerds.summarizeMeetingNow(partner, meetingId, modelJson, again, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    meetingSuggestions: async (partner) => {
      const result = await ctx.remote.partnerds.meetingSuggestions(partner)
      if (!result.ok) throw result.error
      return result.value
    },
    actionItemContext: async (partner, meetingId, itemId) => {
      const result = await ctx.remote.partnerds.actionItemContext(partner, meetingId, itemId)
      if (!result.ok) throw result.error
      return result.value
    },
    openMeetingTranscript: async (partner, meetingId, signal) => {
      const result = await ctx.remote.partnerds.openMeetingTranscript(partner, meetingId, signal)
      if (!result.ok) throw result.error
    },
    resolveDeliverableSuggestion: async (partner, meetingId, suggestionId, status, deliverableId, itemIdsJson) => {
      const result = await ctx.remote.partnerds.resolveDeliverableSuggestion(
        partner, meetingId, suggestionId, status, deliverableId, itemIdsJson,
      )
      if (!result.ok) throw result.error
      return result.value
    },
    resolveSuggestion: async (partner, meetingId, itemId, status) => {
      const result = await ctx.remote.partnerds.resolveSuggestion(partner, meetingId, itemId, status)
      if (!result.ok) throw result.error
      return result.value
    },
    processAgreement: async (partner, id, review, signal) => {
      const result = await ctx.remote.partnerds.processAgreement(partner, id, review, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    findLogos: async (website, signal) => {
      const result = await ctx.remote.partnerds.findLogos(website, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    saveLogo: async (partner, base64, sourceUrl) => {
      const result = await ctx.remote.partnerds.saveLogo(partner, base64, sourceUrl)
      if (!result.ok) throw result.error
      return result.value
    },
    logoImage,
    attach: async (partner, name, base64) => {
      const result = await ctx.remote.partnerds.attachAgreement(partner, name, base64)
      if (!result.ok) throw result.error
      return result.value
    },
    readAgreementDraft: async (base64, signal) => {
      const result = await ctx.remote.partnerds.readAgreementDraft(base64, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    extractAgreementDraft: async (name, base64, signal) => {
      const result = await ctx.remote.partnerds.extractAgreementDraft(name, base64, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    extractContextDraft: async (name, text, signal) => {
      const result = await ctx.remote.partnerds.extractContextDraft(name, text, signal)
      if (!result.ok) throw result.error
      return result.value
    },
    attachReviewed: async (partner, id, name, base64, extractionJson) => {
      const result = await ctx.remote.partnerds.attachReviewedAgreement(partner, id, name, base64, extractionJson)
      if (!result.ok) throw result.error
      return result.value
    },
    hooks: { portfolio: model.snapshot }, save: doc => model.save(doc),
    updateStore: updates,
    examples: (records) => { model.setExamples(records) },
    resetExamples: () => { model.setExamples(examplePortfolio()) },
    ask, history,
    listConversations, createConversation, archiveConversation, models, storageInfo, plan, openDataFolder,
    reload: () => { void model.load() },
    open: () => { ctx.layout.selectPanel(panel) },
    toggleSidebar: () => { ctx.layout.toggleSidebar() },
    openModelsSettings: () => {
      if (typeof document === 'undefined') return
      // Wait one frame so the welcome modal unmounts and clears `#root.inert` before clicking Settings.
      const trigger = (): void => {
        const settingsButton = document.querySelector<HTMLButtonElement>('aside button[aria-haspopup="dialog"]')
        if (settingsButton === null) return
        settingsButton.click()
        requestAnimationFrame(() => {
          const modelsButton = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] nav button'))
            .find(button => button.textContent.trim() === 'Models')
          modelsButton?.click()
        })
      }
      requestAnimationFrame(trigger)
    },
  })
  const jobModels = (): Omit<JobModelsProps, 't'> => ({
    jobModelChoices: async () => {
      const result = await ctx.remote.partnerds.jobModelChoices()
      if (!result.ok) throw result.error
      return result.value
    },
    setJobModel: async (task, modelJson) => {
      const result = await ctx.remote.partnerds.setJobModel(task, modelJson)
      if (!result.ok) throw result.error
      return result.value
    },
  })
  ctx.slots.inject('settings.models.footer', () => ctx.slots.register({
    name: 'settings.models.footer', id: 'partnerds-job-models', order: 100, locale: 'partnerds', inject: jobModels,
  }, JobModels))
  const otherDevices = (): Omit<OtherDevicesProps, 't'> => ({
    isLoopback: ctx.remote.$host.isLoopback,
    plan,
    tailscaleStatus: async () => {
      const result = await ctx.remote.partnerds.tailscaleStatus()
      if (!result.ok) throw result.error
      return result.value
    },
    tailscaleConnect: async () => {
      const result = await ctx.remote.partnerds.tailscaleConnect()
      if (!result.ok) throw result.error
      return result.value
    },
    tailscaleDisconnect: async () => {
      const result = await ctx.remote.partnerds.tailscaleDisconnect()
      if (!result.ok) throw result.error
      return result.value
    },
    tailscalePairingLink: async () => {
      const result = await ctx.remote.partnerds.tailscalePairingLink()
      if (!result.ok) throw result.error
      return result.value
    },
  })
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section',
    id: 'partnerds-devices',
    order: 15,
    label: () => ctx.locale.bind('partnerds')('otherDevicesNav'),
    locale: 'partnerds',
    inject: otherDevices,
  }, OtherDevices))
  const appUpdates = (): AppUpdatesInjected => ({
    hooks: { update: updates.snapshot },
    checkNow: () => updates.check(true),
    setAutoCheck: (enabled) => { updates.setAutoCheck(enabled) },
  })
  ctx.slots.inject('settings.general.item', () => ctx.slots.register({
    name: 'settings.general.item',
    id: 'partnerds-app-updates',
    order: 90,
    locale: 'partnerds',
    inject: appUpdates,
  }, AppUpdates))
  ctx.slots.inject('main', () => {
    const dispose = ctx.slots.register({ name: 'main', key: panel, locale: 'partnerds', store, inject: injected }, Main)
    ctx.layout.selectPanel(panel)
    return dispose
  })
  ctx.slots.inject('sidebar', () => ctx.slots.register({
    name: 'sidebar', locale: 'partnerds', store, inject: injected,
    children: { 'sidebar.settings': { kind: 'single', scope: 'root' }, 'sidebar.footer.action': { kind: 'list', scope: 'root' } },
  }, Sidebar))
  const planEdition = z.object({
    examplePortfolioOnly: z.boolean().optional(),
    defaultMode: z.enum(['real', 'examples']).optional(),
    updateCheck: z.object({
      enabled: z.boolean(),
      currentVersion: z.string(),
    }).optional(),
  })
  const syncEdition = (): Promise<void> => plan()
    .then((json) => {
      const edition = planEdition.parse(JSON.parse(json))
      if (edition.examplePortfolioOnly === true) model.setExampleOnly(true)
      if (edition.defaultMode) model.setDefaultMode(edition.defaultMode)
      if (edition.updateCheck !== undefined) updates.syncConfig(edition.updateCheck)
    })
    .catch(() => undefined)
  void syncEdition().finally(() => { void model.load() })
  ctx.on('connection/reset', () => { void syncEdition().finally(() => { void model.load() }) })
  watchExternalChanges(ctx, model)
}
