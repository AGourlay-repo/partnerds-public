/** React-free projection of the Host portfolio, with isolated example data. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import { z } from 'zod'
import type { PortfolioDocument } from '../schema.ts'
import { emptyPortfolio, parsePortfolio } from '../schema.ts'
import { examplePortfolio } from '../examples.ts'
import type { Partnership } from '../domain.ts'

/** Commands use the generated Remote transport through apply-owned callbacks. */
export interface PortfolioTransport {
  read(): Promise<string>
  write(revision: number, json: string): Promise<string>
  /** Reports the revision stored on the Host, which also rebuilds readable copies for changes made by other programs.
   * Rejects when the Host's storage is unusable.
   * @returns JSON `{ revision }`: the stored revision. */
  revision(): Promise<string>
  /** Reports how often to ask for the revision; answers even when the Host's storage is unusable.
   * @returns JSON `{ refreshMs }`: the Host's configured poll interval in milliseconds. */
  interval(): Promise<string>
}

const revisionReport = z.object({ revision: z.number().int().nonnegative() })
const intervalReport = z.object({ refreshMs: z.number().int().positive() })

/** Observable projection consumed by framework-bound hooks. */
export interface PortfolioSnapshot {
  document: PortfolioDocument
  examples: Partnership[]
  exampleOnly?: boolean
  defaultMode?: 'real' | 'examples'
  loading: boolean
  busy: boolean
  error: string | null
  /** True once a refresh has shown a change made by another program, until the next save or reload. */
  updatedElsewhere: boolean
}

/** Owns business projections; no React context or rendering code. */
export class PortfolioModel {
  /** Stable observable consumed by the renderer's selector hooks. */
  readonly snapshot = createSnapshotStore<PortfolioSnapshot>({
    document: emptyPortfolio(), examples: examplePortfolio(), exampleOnly: false, loading: true, busy: false, error: null, updatedElsewhere: false,
  })
  private disposed = false
  private generation = 0
  private asking = false
  /** Whether a document from the Host has been shown yet. */
  private loaded = false
  /** Text of the error the last failed refresh published, so a later good answer clears only that error. */
  private pollError: string | null = null

  /** @param transport - Authenticated Host operations supplied by plugin composition. */
  constructor(private readonly transport: PortfolioTransport) {}

  /** Ask the Host how often to call {@link refresh}.
   * @returns Milliseconds between refreshes, or null when the Host could not be asked or answered something unusable.
   */
  async refreshInterval(): Promise<number | null> {
    try { return intervalReport.parse(JSON.parse(await this.transport.interval())).refreshMs } catch {
      // Every failure here (a lost connection, an unreadable answer) has one handling: the caller asks again after the next reconnect.
      return null
    }
  }

  /** Refresh after opening or reconnecting; stale reads cannot overwrite writes. */
  async load(): Promise<void> {
    if (this.snapshot.getSnapshot().busy) return
    await this.reload(false)
  }

  /** Reload the document when the Host holds a newer revision than the one shown, as after another program saved the file.
   * Does nothing while a save is in flight or an earlier refresh is still waiting for the Host,
   * and drops the answer when a save or disposal overtakes it.
   * @returns Whether the newer document was shown.
   */
  async refresh(): Promise<boolean> {
    if (this.disposed || this.asking || this.snapshot.getSnapshot().busy) return false
    const generation = this.generation
    this.asking = true
    try {
      const report = revisionReport.parse(JSON.parse(await this.transport.revision()))
      this.clearPollError()
      if (generation !== this.generation || report.revision <= this.snapshot.getSnapshot().document.revision) return false
      return await this.reload(true)
    } catch (error) {
      if (generation === this.generation) {
        this.pollError = String(error)
        this.snapshot.update((s) => { s.error = String(error) })
      }
      return false
    } finally { this.asking = false }
  }

  /** Remove the error an earlier failed refresh published, unless something else has replaced it since. */
  private clearPollError(): void {
    const text = this.pollError
    if (text === null) return
    this.pollError = null
    this.snapshot.update((s) => { if (s.error === text) s.error = null })
  }

  /** Read the document unless a newer read or a save overtakes this one.
   * @param external - Whether the read follows a change made by another program.
   * @returns Whether the document was published.
   */
  private async reload(external: boolean): Promise<boolean> {
    const generation = ++this.generation
    try {
      const document = parsePortfolio(await this.transport.read())
      if (this.disposed || generation !== this.generation) return false
      // Only a change over a document already shown counts as made elsewhere; the first document is just the load.
      const changedElsewhere = external && this.loaded
      this.loaded = true
      this.snapshot.update((s) => { s.document = document; s.loading = false; s.error = null; s.updatedElsewhere = changedElsewhere })
      return true
    } catch (error) {
      if (!this.disposed && generation === this.generation) this.snapshot.update((s) => { s.loading = false; s.error = String(error) })
      return false
    }
  }

  /** Save reviewed records or view preferences; publish only after durable acceptance.
   * @param next - Complete next real document at the currently observed revision.
   * @returns Whether the save succeeded; callers retain drafts on failure.
   */
  async save(next: PortfolioDocument): Promise<boolean> {
    if (this.snapshot.getSnapshot().busy) return false
    ++this.generation
    this.snapshot.update((s) => { s.busy = true; s.error = null })
    try {
      const document = parsePortfolio(await this.transport.write(next.revision, JSON.stringify(next)))
      if (!this.disposed) this.snapshot.update((s) => { s.document = document; s.busy = false; s.updatedElsewhere = false })
      return true
    } catch (error) {
      if (!this.disposed) this.snapshot.update((s) => { s.busy = false; s.error = String(error) })
      return false
    }
  }

  /** Change only the in-memory example portfolio.
   * @param partners - Edited fictional records.
   */
  setExamples(partners: Partnership[]): void { this.snapshot.update((s) => { s.examples = partners }) }

  /** Lock this session to the fictional example portfolio when the Host reports example-only mode.
   * @param value - Whether only the fictional example portfolio is enabled.
   */
  setExampleOnly(value: boolean): void { this.snapshot.update((s) => { s.exampleOnly = value }) }

  /** Set the Host-configured default workspace mode used before the user explicitly switches modes.
   * @param mode - Initial workspace mode (`real` or `examples`).
   */
  setDefaultMode(mode: 'real' | 'examples'): void { this.snapshot.update((s) => { s.defaultMode = mode }) }

  /** Suppress results after the plugin is unloaded. */
  dispose(): void { this.disposed = true; ++this.generation }
}
