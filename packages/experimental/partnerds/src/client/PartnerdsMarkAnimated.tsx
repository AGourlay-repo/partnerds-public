/**
 * Inline Partnerds mark for the Add Partnership reading screen. Geometry and colours are those of the bow tie in
 * `Brand Assets/partnerds-bow-tie.svg` (`partnerdsMark` in `brand-assets.ts`); the loop (about 2.8s) lives in
 * `workspace.module.css` and is switched off under reduced motion.
 */
import { useId } from 'react'
import css from './workspace.module.css'

/** Lines of one half, drawn from the outer nodes inward (`pathLength="1"` lets CSS draw each with one dash). */
const OUTER_LEFT = ['M28.2 33.1V95', 'M28.2 33.1L51.8 50.6', 'M51.8 50.6L28.2 63.4', 'M28.2 63.4L51.8 76.9', 'M51.8 76.9L28.2 95', 'M51.8 50.6V76.9']
const OUTER_RIGHT = ['M117 33.1V95', 'M117 33.1L93.5 50.6', 'M93.5 50.6L117 63.4', 'M117 63.4L93.5 76.9', 'M93.5 76.9L117 95', 'M93.5 50.6V76.9']
/** Lines from the inner nodes into the shield. */
const INNER_LEFT = ['M51.8 50.6L67 61.7', 'M51.8 76.9L67 66.9']
const INNER_RIGHT = ['M93.5 50.6L78.3 61.7', 'M93.5 76.9L78.3 66.9']

type Node = { cx: number; cy: number; r: number; row: 'top' | 'middle' | 'bottom' }
/** Nodes by the order in which they light up: corners, then the two side hubs, then the pair beside the shield. */
const OUTER_NODES: Node[] = [
  { cx: 28.2, cy: 33.1, r: 5.65, row: 'top' }, { cx: 117, cy: 33.1, r: 5.65, row: 'top' },
  { cx: 28.2, cy: 95, r: 5.65, row: 'bottom' }, { cx: 117, cy: 95, r: 5.65, row: 'bottom' },
]
const MIDDLE_NODES: Node[] = [{ cx: 28.2, cy: 63.4, r: 5.65, row: 'middle' }, { cx: 117, cy: 63.4, r: 5.65, row: 'middle' }]
const INNER_NODES: Node[] = [
  { cx: 51.8, cy: 50.6, r: 4.9, row: 'top' }, { cx: 93.5, cy: 50.6, r: 4.9, row: 'top' },
  { cx: 51.8, cy: 76.9, r: 4.9, row: 'middle' }, { cx: 93.5, cy: 76.9, r: 4.9, row: 'middle' },
]
/** Node stroke colour per row, as in the brand file. */
const ROW_STROKE = { top: '#429af4', middle: '#1b7afa', bottom: '#1a61f4' } as const

const lines = (paths: readonly string[], className: string | undefined) =>
  paths.map(d => <path key={d} d={d} pathLength={1} className={className} />)

/**
 * Decorative animated Partnerds mark (`aria-hidden`; the live stage list announces progress).
 * @param props.className Optional class for sizing the svg.
 * @returns An svg whose gradient ids are unique to this instance.
 */
export function PartnerdsMarkAnimated({ className }: { className?: string | undefined }) {
  const id = useId().replace(/[^a-zA-Z0-9]/g, '')
  const nodes = (list: Node[], className: string | undefined) =>
    list.map(n => <circle key={`${n.cx}-${n.cy}`} cx={n.cx} cy={n.cy} r={n.r} fill={`url(#${id}${n.row})`} stroke={ROW_STROKE[n.row]} className={className} />)
  return <svg className={className} viewBox="20 25 105 78" aria-hidden="true" focusable="false" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id={`${id}links`} x1="0" x2="0" y1="33" y2="95" gradientUnits="userSpaceOnUse">
        <stop stopColor="#25b1ff" />
        <stop offset=".52" stopColor="#008dff" />
        <stop offset="1" stopColor="#005deb" />
      </linearGradient>
      <linearGradient id={`${id}top`} x2="0" y2="1">
        <stop stopColor="#81dcff" />
        <stop offset=".26" stopColor="#2c9af9" />
        <stop offset="1" stopColor="#0062f3" />
      </linearGradient>
      <linearGradient id={`${id}middle`} x2="0" y2="1">
        <stop stopColor="#34aaff" />
        <stop offset=".32" stopColor="#0878fa" />
        <stop offset="1" stopColor="#0047ef" />
      </linearGradient>
      <linearGradient id={`${id}bottom`} x2="0" y2="1">
        <stop stopColor="#2299ff" />
        <stop offset=".28" stopColor="#005ff6" />
        <stop offset="1" stopColor="#003ce8" />
      </linearGradient>
      <linearGradient id={`${id}shield`} x1=".18" x2=".79" y1=".08" y2=".96">
        <stop stopColor="#ffe096" />
        <stop offset=".48" stopColor="#f4ca68" />
        <stop offset="1" stopColor="#cb932f" />
      </linearGradient>
    </defs>
    <g fill="none" stroke={`url(#${id}links)`} strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.35">
      <g>{lines(OUTER_LEFT, css.markLineOuter)}{lines(INNER_LEFT, css.markLineInner)}</g>
      <g>{lines(OUTER_RIGHT, css.markLineOuter)}{lines(INNER_RIGHT, css.markLineInner)}</g>
    </g>
    <g strokeWidth=".55">
      {nodes(OUTER_NODES, css.markNodeOuter)}
      {nodes(MIDDLE_NODES, css.markNodeMiddle)}
      {nodes(INNER_NODES, css.markNodeInner)}
    </g>
    <g className={css.markShieldGlow}>
      <path className={css.markShield} fill={`url(#${id}shield)`} stroke="#ffe99c" strokeLinejoin="round" strokeWidth="1.05"
        d="M72.65 55.6c-2.05 1.35-5.12 2.28-8.02 2.58v5.25c0 4.44 3.41 8.47 8.02 10.76 4.61-2.29 8.02-6.32 8.02-10.76v-5.25c-2.9-.3-5.97-1.23-8.02-2.58Z" />
      <path className={css.markHighlight} fill="none" stroke="#fff4c2" strokeOpacity=".56" strokeWidth=".45"
        d="M72.65 57.1c-1.83 1.05-4.32 1.79-6.58 2.1v4.22c0 3.84 2.82 7.26 6.58 9.32 3.76-2.06 6.58-5.48 6.58-9.32V59.2c-2.26-.31-4.75-1.05-6.58-2.1Z" />
    </g>
  </svg>
}
