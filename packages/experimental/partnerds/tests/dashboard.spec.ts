/** Reviewed layouts retain scoped restore points; version 1 portfolios are rejected. */
import { expect, test } from 'vitest'
import { changeDashboard, dashboardFor } from '../src/dashboard.ts'
import { defaultDashboard, emptyPortfolio, parsePortfolio } from '../src/schema.ts'

test('version 1 portfolios and unknown fields are rejected', () => {
  const legacy = { version: 1, revision: 3, partners: [], view: { group: 'attention', growth: false, health: true } }
  expect(() => parsePortfolio(JSON.stringify(legacy))).toThrow()
  expect(() => parsePortfolio(JSON.stringify({ ...legacy, unexpected: true }))).toThrow()
})

test('apply and restore preserve records and separate partner and portfolio histories', () => {
  const original = emptyPortfolio()
  const changed = changeDashboard(original, null, { ...original.view, growth: false }, 'Hide growth', '2026-09-12T12:00:00Z', 'one')
  expect(original.dashboardVersions).toEqual([])
  expect(changed.dashboardVersions[0]!.view).toEqual(original.view)
  const scoped = changeDashboard(changed, 'partner-one', { ...original.view, touchpointDays: 90 }, 'Touchpoints', '2026-09-12T12:01:00Z', 'two')
  expect(dashboardFor(scoped, null)).toEqual(dashboardFor(changed, null))
  expect(dashboardFor(scoped, 'partner-two').view).toEqual(defaultDashboard())
  const restored = changeDashboard(scoped, null, changed.dashboardVersions[0]!.view, 'Restore', '2026-09-12T12:02:00Z', 'three')
  expect(restored.view).toEqual(original.view)
  expect(restored.partners).toBe(original.partners)
  expect(parsePortfolio(JSON.stringify(restored))).toEqual(restored)
})
