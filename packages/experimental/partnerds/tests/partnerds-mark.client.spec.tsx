// @vitest-environment jsdom
/** The animated Partnerds mark is decorative, keeps the supplied geometry, and never shares ids between instances. */
import { cleanup, render, screen, fireEvent } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { AddPartnership } from '../src/client/AddPartnership.tsx'
import { PartnerdsMarkAnimated } from '../src/client/PartnerdsMarkAnimated.tsx'
import { en } from '../src/client/locales.ts'
import { calendarDate } from '../src/domain.ts'

afterEach(cleanup)

const translate = (key: string) => (en as Readonly<Record<string, string>>)[key] ?? key
const marks = (container: HTMLElement) => [...container.querySelectorAll('svg')]

test('renders a decorative svg with the brand bow tie viewBox, ten nodes, the shield and its highlight', () => {
  const { container } = render(<PartnerdsMarkAnimated className="mark" />)
  const [svg] = marks(container)
  expect(svg?.getAttribute('aria-hidden')).toBe('true')
  expect(svg?.getAttribute('focusable')).toBe('false')
  expect(svg?.getAttribute('viewBox')).toBe('20 25 105 78')
  expect(svg?.getAttribute('class')).toContain('mark')
  expect(svg?.querySelectorAll('circle')).toHaveLength(10)
  expect(svg?.querySelectorAll('path[fill^="url("][d^="M72.65 55.6"]')).toHaveLength(1)
  expect(svg?.querySelectorAll('path[fill="none"][stroke="#fff4c2"]')).toHaveLength(1)
})

test('renders without a class name', () => {
  const { container } = render(<PartnerdsMarkAnimated />)
  expect(marks(container)[0]?.hasAttribute('class')).toBe(false)
})

test('two marks on one page keep their gradient ids apart, and every url(#id) resolves inside its own svg', () => {
  const { container } = render(<><PartnerdsMarkAnimated /><PartnerdsMarkAnimated /></>)
  const [first, second] = marks(container)
  const ids = (svg: SVGElement | undefined) => [...svg?.querySelectorAll('[id]') ?? []].map(element => element.id)
  expect(ids(first)).toHaveLength(5)
  expect(ids(first).filter(id => ids(second).includes(id))).toEqual([])
  for (const svg of [first, second]) {
    const references = [...svg?.querySelectorAll('*') ?? []].flatMap(element => [element.getAttribute('fill'), element.getAttribute('stroke'), element.getAttribute('filter')])
      .flatMap(value => /^url\(#(.+)\)$/.exec(value ?? '')?.[1] ?? [])
    expect(references.length).toBeGreaterThan(0)
    for (const id of references) expect(svg?.querySelector(`[id="${id}"]`)).toBeTruthy()
  }
})

test('the reading step of Add Partnership shows the animated mark and no image', () => {
  render(<AddPartnership open examples={false} today={calendarDate('2026-10-08')} busy={false} t={translate as never}
    readAgreementDraft={() => new Promise<string>(() => {})} extractAgreementDraft={vi.fn()} extractContextDraft={vi.fn()}
    attachReviewed={vi.fn()} create={vi.fn()} onCreated={vi.fn()} onClose={vi.fn()} />)
  fireEvent.change(screen.getByLabelText(en.addNameHelp), { target: { value: 'Tidewater Outfitters' } })
  fireEvent.change(screen.getByLabelText(en.addUpload), { target: { files: [new File(['%PDF'], 'agreement.pdf', { type: 'application/pdf' })] } })
  return screen.findByText(en.readingAgreement).then(() => {
    const dialog = screen.getByRole('dialog')
    expect(dialog.querySelector('svg[aria-hidden="true"][viewBox="20 25 105 78"]')).toBeTruthy()
    expect(dialog.querySelector('img')).toBeNull()
  })
})
