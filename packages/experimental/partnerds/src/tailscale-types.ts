/** Shared Tailscale status and pairing-link contracts between Host and Client. */
import { z } from 'zod'

/** Supported Tailscale runner modes. */
export const TAILSCALE_MODES = ['system', 'mock'] as const
/** Tailscale runner mode (`system` uses the local Tailscale CLI; `mock` stays offline in memory). */
export type TailscaleMode = typeof TAILSCALE_MODES[number]

/** Plain-state machine reported by the Host to the Other devices settings page. */
export const TAILSCALE_STATES = [
  'not-installed',
  'signed-out',
  'needs-https-approval',
  'ready',
  'connected',
] as const
/** High-level Tailscale connection state. */
export type TailscaleState = typeof TAILSCALE_STATES[number]

/** Official Tailscale download page for macOS and mobile devices. */
export const TAILSCALE_DOWNLOAD_URL = 'https://tailscale.com/download'

/** Direct Tailscale admin DNS settings page where users enable HTTPS certificates once. */
export const TAILSCALE_DNS_SETTINGS_URL = 'https://login.tailscale.com/admin/dns'

/** Exact loopback/proxy path that exchanges a single-use Tailscale QR handoff code for a signed browser session cookie. */
export const TAILSCALE_PAIR_PATH = '/partnerds/tailscale-pair'

/** Settings namespace storing the persisted Tailscale auto-reconnect preference. */
export const TAILSCALE_SETTINGS_NAMESPACE = 'partnerds-tailscale'

/** Validated in-memory Tailscale session snapshot returned by `plan()` without invoking any subprocess. */
export const tailscaleSessionSchema = z.object({
  active: z.boolean(),
  url: z.string().nullable(),
  hostname: z.string().nullable(),
  port: z.number().int().positive().nullable(),
})

/** Zero-subprocess in-memory Tailscale session state for the current running Partnerds process. */
export type TailscaleSessionSnapshot = z.infer<typeof tailscaleSessionSchema>

/** Validated Host response for `tailscaleStatus`, `tailscaleConnect`, and `tailscaleDisconnect`. */
export const tailscaleStatusSchema = z.object({
  mode: z.enum(TAILSCALE_MODES),
  state: z.enum(TAILSCALE_STATES),
  url: z.string().nullable(),
  hostname: z.string().nullable(),
  approvalUrl: z.string().nullable(),
  autoConnect: z.boolean(),
  writable: z.boolean(),
  detail: z.string().nullable(),
  localPort: z.number().int().positive().nullable().optional(),
})

/** Serialized Tailscale status sent from Host to Client. */
export type TailscaleStatus = z.infer<typeof tailscaleStatusSchema>

/** Validated Host response for `tailscalePairingLink`. */
export const tailscalePairingLinkSchema = z.object({
  url: z.string(),
  pairingUrl: z.string(),
  expiresAt: z.number().int().positive().optional(),
})

/** Clean bookmark link plus on-demand authenticated pairing URL for QR scanning. */
export type TailscalePairingLink = z.infer<typeof tailscalePairingLinkSchema>
