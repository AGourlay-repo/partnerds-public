/** Scoped, reversible dashboard configuration; records are never changed here. */
import { defaultDashboard } from './schema.ts'
import type { DashboardVersion, DashboardView, PortfolioDocument } from './schema.ts'

/** Read the current layout and restore points for one scope.
 * @param document - Authoritative portfolio.
 * @param scope - Null for the portfolio, otherwise an existing partnership id.
 * @returns Current configuration and prior accepted versions.
 */
export function dashboardFor(document: PortfolioDocument, scope: string | null): { view: DashboardView; versions: DashboardVersion[] } {
  return scope === null ? { view: document.view, versions: document.dashboardVersions }
    : document.partnerDashboards[scope] ?? { view: defaultDashboard(), versions: [] }
}

/** Accept a layout or restore point while preserving the current view for undo.
 * @param document - Current portfolio.
 * @param scope - Portfolio or partnership receiving the layout.
 * @param next - Reviewed widget configuration.
 * @param label - User-visible description of the accepted change.
 * @param now - ISO timestamp of acceptance.
 * @param id - Unique restore-point identifier.
 * @returns Next document with at most fifty restore points per scope.
 */
export function changeDashboard(document: PortfolioDocument, scope: string | null, next: DashboardView, label: string, now: string, id: string): PortfolioDocument {
  const current = dashboardFor(document, scope)
  if (JSON.stringify(current.view) === JSON.stringify(next)) return document
  const versions = [{ id, name: label.slice(0, 120), createdAt: now, prompt: label.slice(0, 2000), view: { ...current.view } }, ...current.versions].slice(0, 50)
  return scope === null ? { ...document, view: { ...next }, dashboardVersions: versions }
    : { ...document, partnerDashboards: { ...document.partnerDashboards, [scope]: { view: { ...next }, versions } } }
}
