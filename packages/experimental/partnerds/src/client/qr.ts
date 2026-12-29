/** Self-contained ISO/IEC 18004 Byte-mode QR Code (Error Correction Level M) encoder and SVG path builder.
 * Runs 100% locally in the browser with zero external network requests. */

/** Per-version Level M specification (versions 1 through 14, up to 362 UTF-8 bytes). */
interface VersionSpec {
  readonly version: number
  readonly totalCodewords: number
  readonly ecCodewordsPerBlock: number
  readonly group1Blocks: number
  readonly group1DataCodewords: number
  readonly group2Blocks: number
  readonly group2DataCodewords: number
  readonly alignmentCenters: readonly number[]
}

type SpecTuple = readonly [number, number, number, number, number, number, number, readonly number[]]

const RAW_LEVEL_M_SPECS: readonly SpecTuple[] = [
  [1, 26, 10, 1, 16, 0, 0, []],
  [2, 44, 16, 1, 28, 0, 0, [6, 18]],
  [3, 70, 26, 1, 44, 0, 0, [6, 22]],
  [4, 100, 18, 2, 32, 0, 0, [6, 26]],
  [5, 134, 24, 2, 43, 0, 0, [6, 30]],
  [6, 172, 16, 4, 27, 0, 0, [6, 34]],
  [7, 196, 18, 4, 31, 0, 0, [6, 22, 38]],
  [8, 242, 22, 2, 38, 2, 39, [6, 24, 42]],
  [9, 292, 22, 3, 36, 2, 37, [6, 26, 46]],
  [10, 346, 26, 4, 43, 1, 44, [6, 28, 50]],
  [11, 404, 30, 1, 50, 4, 51, [6, 30, 54]],
  [12, 466, 22, 6, 36, 2, 37, [6, 32, 58]],
  [13, 532, 22, 8, 37, 1, 38, [6, 34, 62]],
  [14, 581, 24, 4, 40, 5, 41, [6, 26, 46, 66]],
]

const LEVEL_M_SPECS: readonly VersionSpec[] = RAW_LEVEL_M_SPECS.map(
  ([
    version,
    totalCodewords,
    ecCodewordsPerBlock,
    group1Blocks,
    group1DataCodewords,
    group2Blocks,
    group2DataCodewords,
    alignmentCenters,
  ]) => ({
    version,
    totalCodewords,
    ecCodewordsPerBlock,
    group1Blocks,
    group1DataCodewords,
    group2Blocks,
    group2DataCodewords,
    alignmentCenters,
  }),
)

/** Error correction level M indicator bits (00). */
const EC_LEVEL_M_BITS = 0

/** Encoded QR matrix with dark-module lookup. */
export interface QrMatrix {
  /** QR version (1..14). */
  readonly version: number
  /** Width and height in modules (`version * 4 + 17`). */
  readonly size: number
  /** Row-major boolean grid (`size * size`, true = dark module). */
  readonly modules: readonly boolean[]
}

function gfMultiply(a: number, b: number): number {
  let result = 0
  let x = a
  let y = b
  for (let bit = 0; bit < 8; bit++) {
    if ((y & 1) !== 0) result ^= x
    const high = (x & 0x80) !== 0
    x = (x << 1) & 0xff
    if (high) x ^= 0x1d
    y >>>= 1
  }
  return result
}

function reedSolomonGenerator(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  let root = 1
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1)
    for (let j = 0; j < poly.length; j++) {
      const coeff = poly[j] ?? 0
      next[j] = (next[j] ?? 0) ^ coeff
      next[j + 1] = (next[j + 1] ?? 0) ^ gfMultiply(coeff, root)
    }
    poly = next
    root = gfMultiply(root, 2)
  }
  return poly
}

function reedSolomonRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const generator = reedSolomonGenerator(ecCount)
  const remainder = new Uint8Array(ecCount)
  for (const byte of data) {
    const factor = byte ^ (remainder[0] ?? 0)
    remainder.copyWithin(0, 1)
    remainder[ecCount - 1] = 0
    for (let i = 0; i < ecCount; i++) {
      remainder[i] = (remainder[i] ?? 0) ^ gfMultiply(generator[i + 1] ?? 0, factor)
    }
  }
  return remainder
}

function selectSpec(byteLength: number): VersionSpec {
  for (const spec of LEVEL_M_SPECS) {
    const dataCapacity = spec.group1Blocks * spec.group1DataCodewords + spec.group2Blocks * spec.group2DataCodewords
    const countBits = spec.version <= 9 ? 8 : 16
    const headerBits = 4 + countBits
    if (headerBits + byteLength * 8 <= dataCapacity * 8) return spec
  }
  throw new Error('QR payload exceeds supported length.')
}

function buildCodewords(bytes: Uint8Array, spec: VersionSpec): Uint8Array {
  const dataCapacity = spec.group1Blocks * spec.group1DataCodewords + spec.group2Blocks * spec.group2DataCodewords
  const bits: number[] = []
  const pushBits = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1)
  }
  // Byte mode indicator (0100) + character count.
  pushBits(0b0100, 4)
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16)
  for (const byte of bytes) pushBits(byte, 8)
  // Terminator (up to 4 zero bits) and pad to full byte boundary.
  const maxBits = dataCapacity * 8
  const terminator = Math.min(4, maxBits - bits.length)
  for (let i = 0; i < terminator; i++) bits.push(0)
  while (bits.length % 8 !== 0) bits.push(0)
  const dataBytes = new Uint8Array(dataCapacity)
  let byteIndex = 0
  for (let i = 0; i < bits.length; i += 8) {
    let val = 0
    for (let b = 0; b < 8; b++) val = (val << 1) | (bits[i + b] ?? 0)
    dataBytes[byteIndex++] = val
  }
  // Pad remaining capacity with alternating 0xEC, 0x11.
  let padToggle = false
  while (byteIndex < dataCapacity) {
    dataBytes[byteIndex++] = padToggle ? 0x11 : 0xec
    padToggle = !padToggle
  }

  // Split into RS blocks and interleave data + error correction codewords.
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0
  for (let i = 0; i < spec.group1Blocks; i++) {
    const block = dataBytes.subarray(offset, offset + spec.group1DataCodewords)
    offset += spec.group1DataCodewords
    dataBlocks.push(block)
    ecBlocks.push(reedSolomonRemainder(block, spec.ecCodewordsPerBlock))
  }
  for (let i = 0; i < spec.group2Blocks; i++) {
    const block = dataBytes.subarray(offset, offset + spec.group2DataCodewords)
    offset += spec.group2DataCodewords
    dataBlocks.push(block)
    ecBlocks.push(reedSolomonRemainder(block, spec.ecCodewordsPerBlock))
  }

  const out = new Uint8Array(spec.totalCodewords)
  let outIndex = 0
  const maxDataLen = Math.max(spec.group1DataCodewords, spec.group2DataCodewords)
  for (let col = 0; col < maxDataLen; col++) {
    for (const block of dataBlocks) {
      if (col < block.length) out[outIndex++] = block[col] ?? 0
    }
  }
  for (let col = 0; col < spec.ecCodewordsPerBlock; col++) {
    for (const block of ecBlocks) {
      out[outIndex++] = block[col] ?? 0
    }
  }
  return out
}

function formatBits(mask: number): number {
  const data = (EC_LEVEL_M_BITS << 3) | mask
  let rem = data
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ (((rem >>> 9) & 1) * 0x537)
  return ((data << 10) | rem) ^ 0x5412
}

function versionBits(version: number): number {
  let rem = version
  for (let i = 0; i < 12; i++) rem = (rem << 1) ^ (((rem >>> 11) & 1) * 0x1f25)
  return (version << 12) | rem
}

function maskCondition(mask: number, row: number, col: number): boolean {
  switch (mask) {
    case 0: return (row + col) % 2 === 0
    case 1: return row % 2 === 0
    case 2: return col % 3 === 0
    case 3: return (row + col) % 3 === 0
    case 4: return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0
    case 5: return ((row * col) % 2) + ((row * col) % 3) === 0
    case 6: return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0
    default: return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0
  }
}

function penaltyScore(modules: readonly boolean[], size: number): number {
  let score = 0
  // Rule 1: runs of 5+ same-colored modules in rows and columns.
  for (let r = 0; r < size; r++) {
    let runColor = false
    let runLen = 0
    for (let c = 0; c < size; c++) {
      const dark = modules[r * size + c] === true
      if (c === 0 || dark !== runColor) {
        if (runLen >= 5) score += 3 + (runLen - 5)
        runColor = dark
        runLen = 1
      } else {
        runLen++
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5)
  }
  for (let c = 0; c < size; c++) {
    let runColor = false
    let runLen = 0
    for (let r = 0; r < size; r++) {
      const dark = modules[r * size + c] === true
      if (r === 0 || dark !== runColor) {
        if (runLen >= 5) score += 3 + (runLen - 5)
        runColor = dark
        runLen = 1
      } else {
        runLen++
      }
    }
    if (runLen >= 5) score += 3 + (runLen - 5)
  }
  // Rule 2: 2x2 blocks of same color.
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const dark = modules[r * size + c] === true
      if (dark === (modules[r * size + c + 1] === true)
        && dark === (modules[(r + 1) * size + c] === true)
        && dark === (modules[(r + 1) * size + c + 1] === true)) {
        score += 3
      }
    }
  }
  // Rule 3: finder-like 1:1:3:1:1 patterns flanked by 4 light modules.
  const isPattern = (line: boolean[], start: number): boolean => {
    const p1 = [true, false, true, true, true, false, true, false, false, false, false]
    const p2 = [false, false, false, false, true, false, true, true, true, false, true]
    return p1.every((v, i) => line[start + i] === v) || p2.every((v, i) => line[start + i] === v)
  }
  for (let r = 0; r < size; r++) {
    const row: boolean[] = []
    for (let c = 0; c < size; c++) row.push(modules[r * size + c] === true)
    for (let c = 0; c <= size - 11; c++) if (isPattern(row, c)) score += 40
  }
  for (let c = 0; c < size; c++) {
    const col: boolean[] = []
    for (let r = 0; r < size; r++) col.push(modules[r * size + c] === true)
    for (let r = 0; r <= size - 11; r++) if (isPattern(col, r)) score += 40
  }
  // Rule 4: balance of dark modules vs 50%.
  let darkCount = 0
  for (const m of modules) if (m) darkCount++
  const total = size * size
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total)
  score += k * 10
  return score
}

/** Encode a UTF-8 string into an ISO/IEC 18004 Level M QR code matrix.
 * @param text - Non-empty text to encode (typically an https URL).
 * @returns Version, module size, and row-major dark-module array.
 */
export function encodeQrMatrix(text: string): QrMatrix {
  const bytes = new TextEncoder().encode(text)
  const spec = selectSpec(bytes.length)
  const size = spec.version * 4 + 17
  const codewords = buildCodewords(bytes, spec)

  const baseModules = new Array<boolean>(size * size).fill(false)
  const isFunction = new Array<boolean>(size * size).fill(false)
  const setFn = (row: number, col: number, dark: boolean): void => {
    if (row < 0 || row >= size || col < 0 || col >= size) return
    baseModules[row * size + col] = dark
    isFunction[row * size + col] = true
  }

  // Timing patterns.
  for (let i = 0; i < size; i++) {
    setFn(6, i, i % 2 === 0)
    setFn(i, 6, i % 2 === 0)
  }

  // Three 7x7 finder patterns with 1-module light separators.
  const drawFinder = (centerRow: number, centerCol: number): void => {
    for (let dr = -4; dr <= 4; dr++) {
      for (let dc = -4; dc <= 4; dc++) {
        const dist = Math.max(Math.abs(dr), Math.abs(dc))
        setFn(centerRow + dr, centerCol + dc, dist !== 2 && dist !== 4)
      }
    }
  }
  drawFinder(3, 3)
  drawFinder(3, size - 4)
  drawFinder(size - 4, 3)

  // Alignment patterns.
  const centers = spec.alignmentCenters
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      const isCorner = (i === 0 && j === 0)
        || (i === 0 && j === centers.length - 1)
        || (i === centers.length - 1 && j === 0)
      if (isCorner) continue
      const cr = centers[i] ?? 0
      const cc = centers[j] ?? 0
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc))
          setFn(cr + dr, cc + dc, dist !== 1)
        }
      }
    }
  }

  // Reserve format info strips and fixed dark module.
  const drawFormat = (target: boolean[], mask: number, markFunction: boolean): void => {
    const bits = formatBits(mask)
    const put = (r: number, c: number, dark: boolean): void => {
      target[r * size + c] = dark
      if (markFunction) isFunction[r * size + c] = true
    }
    for (let i = 0; i <= 5; i++) put(8, i, ((bits >>> (14 - i)) & 1) !== 0)
    put(8, 7, ((bits >>> 8) & 1) !== 0)
    put(8, 8, ((bits >>> 7) & 1) !== 0)
    put(7, 8, ((bits >>> 6) & 1) !== 0)
    for (let i = 9; i < 15; i++) put(14 - i, 8, ((bits >>> (14 - i)) & 1) !== 0)

    for (let i = 0; i < 8; i++) put(8, size - 1 - i, ((bits >>> i) & 1) !== 0)
    for (let i = 8; i < 15; i++) put(size - 15 + i, 8, ((bits >>> i) & 1) !== 0)
    put(size - 8, 8, true)
  }
  drawFormat(baseModules, 0, true)

  // Version info blocks for versions 7+.
  if (spec.version >= 7) {
    const bits = versionBits(spec.version)
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) !== 0
      const a = size - 11 + (i % 3)
      const b = Math.floor(i / 3)
      setFn(a, b, dark)
      setFn(b, a, dark)
    }
  }

  // Place codeword bits in the standard upward/downward two-column zigzag.
  let bitIdx = 0
  const totalBits = codewords.length * 8
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let vert = 0; vert < size; vert++) {
      const upward = (((right + 1) & 2) === 0)
      const row = upward ? size - 1 - vert : vert
      for (let j = 0; j < 2; j++) {
        const col = right - j
        if (isFunction[row * size + col]) continue
        let dark = false
        if (bitIdx < totalBits) {
          dark = (((codewords[bitIdx >>> 3] ?? 0) >>> (7 - (bitIdx & 7))) & 1) !== 0
          bitIdx++
        }
        baseModules[row * size + col] = dark
      }
    }
  }

  // Evaluate all 8 mask patterns and pick the lowest penalty.
  let bestMask = 0
  let bestPenalty = Number.POSITIVE_INFINITY
  let bestModules = baseModules
  for (let mask = 0; mask < 8; mask++) {
    const candidate = baseModules.slice()
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!isFunction[r * size + c] && maskCondition(mask, r, c)) {
          candidate[r * size + c] = !candidate[r * size + c]
        }
      }
    }
    drawFormat(candidate, mask, false)
    const penalty = penaltyScore(candidate, size)
    if (penalty < bestPenalty) {
      bestPenalty = penalty
      bestMask = mask
      bestModules = candidate
    }
  }
  void bestMask
  return { version: spec.version, size, modules: bestModules }
}

/** Build an SVG path string (`d`) drawing all dark modules with a quiet-zone margin.
 * @param matrix - Encoded QR matrix.
 * @param quietZone - Margin in modules around the QR symbol (standard is 4).
 * @returns SVG path data and total viewBox dimension.
 */
export function qrSvgPath(matrix: QrMatrix, quietZone = 4): { d: string; viewBoxSize: number } {
  const parts: string[] = []
  const { size, modules } = matrix
  for (let r = 0; r < size; r++) {
    let c = 0
    while (c < size) {
      if (!modules[r * size + c]) { c++; continue }
      const start = c
      while (c < size && modules[r * size + c]) c++
      const len = c - start
      parts.push(`M${String(start + quietZone)},${String(r + quietZone)}h${String(len)}v1h-${String(len)}z`)
    }
  }
  return { d: parts.join(''), viewBoxSize: size + quietZone * 2 }
}
