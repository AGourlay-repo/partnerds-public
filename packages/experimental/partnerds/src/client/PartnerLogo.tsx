/** Partner avatars that show a saved logo with initials as the fallback, and the logo section of the Edit partnership dialog. */
import { useEffect, useRef, useState } from 'react'
import type { HTMLAttributes } from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import { websiteUrl } from '../domain.ts'
import type { LogoProblem, Partnership } from '../domain.ts'
import type { PartnerdsKey } from './locales.ts'
import type { Translate } from './EditDialogs.tsx'
import type { Injected } from './props.ts'
import css from './workspace.module.css'

/** Up to two initials of a partnership name. */
export function initials(name: string): string {
  return name.trim().split(/\s+/).map(word => word[0]).slice(0, 2).join('').toUpperCase()
}

/** Data URLs of saved logos by `partnerId:sha256`, shared by every avatar so each image crosses the Remote transport once. */
const logoUrls = new Map<string, Promise<string | null>>()

/** Load a partnership's saved logo.
 * @param partner - Partnership whose `logo` record names the image.
 * @param logoImage - Remote read of the saved image.
 * @returns PNG data URL, or null while loading, without a logo, for examples, and when the saved file no longer matches.
 */
export function usePartnerLogo(partner: Partnership, logoImage: Injected['logoImage']): string | null {
  const key = partner.logo && !partner.example ? `${partner.id}:${partner.logo.sha256}` : null
  const [url, setUrl] = useState<{ key: string; url: string | null } | null>(null)
  useEffect(() => {
    if (key === null) return
    let pending = logoUrls.get(key)
    if (!pending) {
      pending = logoImage(partner.id).then((json) => {
        const value = JSON.parse(json) as { base64: string } | null
        return value ? `data:image/png;base64,${value.base64}` : null
      }).catch(() => { logoUrls.delete(key); return null })
      logoUrls.set(key, pending)
    }
    let live = true
    void pending.then((loaded) => { if (live) setUrl({ key, url: loaded }) })
    return () => { live = false }
  }, [key, partner.id, logoImage])
  return url !== null && url.key === key ? url.url : null
}

interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  partner: Partnership
  logoImage: Injected['logoImage']
}

/** Partner avatar: the saved logo when one loads, otherwise the partnership's initials.
 * @param props - Partnership, logo reader, and span attributes such as the avatar class.
 * @returns Avatar span.
 */
export function PartnerAvatar({ partner, logoImage, ...span }: AvatarProps) {
  const url = usePartnerLogo(partner, logoImage)
  return <span {...span} data-logo={url !== null}>{url === null ? initials(partner.name) : <img src={url} alt="" />}</span>
}

/** One redrawn image a website lookup returned. */
interface Candidate { sourceUrl: string; kind: 'logo' | 'icon' | 'app-icon' | 'share'; base64: string; width: number; height: number }

const kindKeys = { logo: 'kindLogo', icon: 'kindIcon', 'app-icon': 'kindAppIcon', share: 'kindShare' } as const satisfies Record<Candidate['kind'], PartnerdsKey>
const choose = (candidate: Candidate): PendingLogo =>
  ({ kind: 'image', base64: candidate.base64, sourceUrl: candidate.sourceUrl, preview: `data:image/png;base64,${candidate.base64}` })

/** The logo change the user has chosen but not yet saved. */
export type PendingLogo =
  | { kind: 'keep' }
  | { kind: 'remove' }
  | { kind: 'image'; base64: string; sourceUrl: string | null; preview: string }

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)

const problemKeys = {
  invalid: 'logoInvalid', 'not-found': 'logoNotFound', private: 'logoPrivate', 'page-missing': 'logoPageMissing', refused: 'logoRefused',
  'site-error': 'logoSiteError', timeout: 'logoTimeout', unreachable: 'logoUnreachable', 'not-page': 'logoNotPage',
  redirects: 'logoRedirects', 'too-large': 'logoTooLarge', unsupported: 'logoUnsupported', 'too-small': 'logoTooSmall',
  unreadable: 'logoUnreadable', disabled: 'logoDisabled',
} as const satisfies Record<LogoProblem, PartnerdsKey>

/** Localized text for a logo failure.
 * @param error - Host failures carry a `logo:<problem>` message; anything else reads as a general failure.
 * @param t - Partnerds translate function.
 * @returns User-facing sentence.
 */
export function logoProblemText(error: unknown, t: Translate): string {
  const code = /\blogo:([a-z-]+)/.exec(messageOf(error))?.[1]
  return t(code !== undefined && code in problemKeys ? problemKeys[code as LogoProblem] : 'logoFailed')
}

const logoTypes = ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']

function readDataUrl(file: File, message: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => { resolve(reader.result as string) } // `readAsDataURL` always produces a string
    reader.onerror = () => { reject(new Error(message)) }
    reader.readAsDataURL(file)
  })
}

interface LogoFieldProps {
  partner: Partnership
  website: string
  onWebsite: (value: string) => void
  pending: PendingLogo
  onReading: (reading: boolean) => void
  onPending: (pending: PendingLogo) => void
  disabled: boolean
  findLogos: Injected['findLogos']
  logoImage: Injected['logoImage']
  t: Translate
}

/** Website field, logo preview, website lookup, file selection, drop, and removal; changes stay pending until the owning form saves.
 * @param props - Current website and pending logo with their setters, and the Remote lookup.
 * @returns Logo section of the Edit partnership dialog.
 */
export function LogoField({
  partner, website, onWebsite, pending, onPending, onReading, disabled, findLogos, logoImage, t,
}: LogoFieldProps) {
  const saved = usePartnerLogo(partner, logoImage)
  const [candidates, setCandidates] = useState<Candidate[] | null>(null)
  const [dragging, setDragging] = useState(false)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const lookup = useRef<AbortController | null>(null)
  useEffect(() => () => { lookup.current?.abort() }, [])
  const working = disabled || searching
  const preview = pending.kind === 'image' ? pending.preview : pending.kind === 'remove' ? null : saved

  const find = async () => {
    let url: string
    try { url = websiteUrl(website) } catch { setError(t('logoInvalid')); return }
    onWebsite(url)
    setError(null)
    setCandidates(null)
    setSearching(true)
    lookup.current?.abort()
    const controller = new AbortController()
    lookup.current = controller
    try {
      const found = JSON.parse(await findLogos(url, controller.signal)) as Candidate[]
      setCandidates(found)
      const [best] = found
      if (best) onPending(choose(best))
      else setError(t('noLogosFound'))
    } catch (caught) {
      if (!controller.signal.aborted) setError(logoProblemText(caught, t))
    } finally { setSearching(false) }
  }
  const upload = async (files: FileList) => {
    if (working) return
    const file = files[0]
    if (!file || files.length !== 1) { setError(t('logoSingleFile')); return }
    if (!logoTypes.includes(file.type)) { setError(t('logoUnsupported')); return }
    onReading(true)
    setError(null)
    try {
      const preview = await readDataUrl(file, t('fileReadError'))
      const image = new Image()
      image.src = preview
      try { await image.decode() } catch { setError(t('logoUnreadable')); return }
      setCandidates(null)
      onPending({ kind: 'image', base64: preview.slice(preview.indexOf(',') + 1), sourceUrl: null, preview })
    } catch (caught) { setError(messageOf(caught)) } finally { onReading(false) }
  }

  return <section className={css.logoField} aria-label={t('logo')} data-dragging={dragging}
    onDragOver={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = working ? 'none' : 'copy'
      setDragging(!working)
    }}
    onDragLeave={(event) => {
      if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragging(false)
    }}
    onDrop={(event) => {
      setDragging(false)
      if (!event.dataTransfer.files.length) return
      event.preventDefault()
      event.stopPropagation()
      void upload(event.dataTransfer.files)
    }}>
    <span className={css.logoPreview} data-logo={preview !== null}>{preview === null ? initials(partner.name) : <img src={preview} alt="" />}</span>
    <div className={css.logoControls}>
      <label>{t('website')}
        <span className={css.logoSearch}>
          <Input value={website} placeholder={t('websitePlaceholder')} inputMode="url" autoComplete="url" disabled={working}
            onChange={(event) => { onWebsite(event.target.value) }}
            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void find() } }} />
          <Button variant="outline" disabled={working || !website.trim()} onClick={() => { void find() }}>{t(searching ? 'findingLogo' : 'findLogo')}</Button>
        </span>
      </label>
      <div className={css.logoLinks}>
        <label className={css.linkButton} data-disabled={working}>{t('uploadLogo')}
          <input type="file" accept={logoTypes.join(',')} disabled={working}
            onChange={(event) => { if (event.target.files?.length) void upload(event.target.files); event.target.value = '' }} />
        </label>
        <span>{t(dragging ? 'logoRelease' : 'logoDrop')}</span>
        {preview !== null && <button type="button" className={css.linkButton} disabled={working}
          onClick={() => { setCandidates(null); onPending(partner.logo ? { kind: 'remove' } : { kind: 'keep' }) }}>{t('removeLogo')}</button>}
      </div>
    </div>
    {candidates !== null && candidates.length > 0 && <fieldset className={css.logoGrid}>
      <legend>{t('chooseLogo')}</legend>
      {saved !== null && <button type="button" className={css.logoOption} aria-pressed={pending.kind === 'keep'} disabled={working}
        onClick={() => { onPending({ kind: 'keep' }) }}>
        <span className={css.logoTile}><img src={saved} alt="" /></span><span>{t('currentLogo')}</span>
      </button>}
      {candidates.map((candidate, index) => <button type="button" key={candidate.sourceUrl} className={css.logoOption}
        aria-pressed={pending.kind === 'image' && pending.sourceUrl === candidate.sourceUrl} disabled={working}
        onClick={() => { onPending(choose(candidate)) }}
        aria-label={t('logoOption', { number: index + 1, kind: t(kindKeys[candidate.kind]) })}>
        <span className={css.logoTile}><img src={`data:image/png;base64,${candidate.base64}`} alt="" /></span>
        <span aria-hidden="true">{t(kindKeys[candidate.kind])}</span>
      </button>)}
    </fieldset>}
    {error !== null && <p role="alert" className={css.fieldError}>{error}</p>}
  </section>
}
