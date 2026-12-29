/** Polling that shows portfolio changes made by other programs, such as Partnerds Pal, without a reload. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-gateway/client'
import type { PortfolioModel } from './model.ts'

/** Ask the Host for the stored portfolio revision every `externalRefreshMs` while `ctx` lives.
 * The interval comes from a Host request that does not touch storage, so a storage failure
 * (an unplugged drive, a lock timeout, an unreadable file) never stops the timer; the next tick tries again.
 * A Host that could not be asked starts polling after the next `connection/reset`, and a reset also restarts
 * the timer to pick up an interval changed by a Host restart.
 * @param ctx - Client context whose disposal stops the timer.
 * @param model - Portfolio projection that reloads when the Host holds a newer revision.
 */
export function watchExternalChanges(ctx: Context, model: PortfolioModel): void {
  ctx.effect(() => {
    let active = true
    let timer: ReturnType<typeof setInterval> | undefined
    const stop = () => { clearInterval(timer); timer = undefined }
    const start = async (): Promise<void> => {
      const refreshMs = await model.refreshInterval()
      if (active && timer === undefined && refreshMs !== null) timer = setInterval(() => { void model.refresh() }, refreshMs)
    }
    const restart = () => { stop(); void start() }
    const reset = ctx.on('connection/reset', restart)
    void start()
    return () => { active = false; stop(); reset() }
  }, 'partnerds: external change polling')
}
