import { EDGE, LAYERS, SIDE, SOFT } from './digitModel'
import { boundsOf, distanceToSegment, type Stroke } from './geometry'

/**
 * Reads a number drawn by hand.
 *
 * A network small enough to sit in the source, so nothing has to be downloaded
 * and nothing drawn ever leaves the PC.
 */

/** Surer than this, or it is better to say it could not be read. */
const SURE = 0.6

interface Layer {
  inputs: number
  outputs: number
  weights: Float32Array
  bias: Float32Array
}

const unpack = (text: string, scale: number): Float32Array =>
  Float32Array.from(atob(text), (one) => ((one.charCodeAt(0) << 24) >> 24) * scale)

let network: Layer[] | null = null
const layers = (): Layer[] =>
  (network ??= LAYERS.map((one) => ({
    inputs: one.inputs,
    outputs: one.outputs,
    weights: unpack(one.weights, one.scale),
    bias: unpack(one.bias, one.biasScale)
  })))

/** How near each cell of a small grid is to the ink. The training script does the same. */
function picture(strokes: Stroke[]): Float32Array {
  const box = boundsOf(strokes.flat())
  const scale = (SIDE - 2 * EDGE) / Math.max(box.width, box.height, 1e-6)
  const fitted = strokes.map((stroke) =>
    stroke.map((p) => ({
      x: (p.x - box.x - box.width / 2) * scale + SIDE / 2,
      y: (p.y - box.y - box.height / 2) * scale + SIDE / 2
    }))
  )
  return Float32Array.from({ length: SIDE * SIDE }, (_, index) => {
    const cell = { x: (index % SIDE) + 0.5, y: Math.floor(index / SIDE) + 0.5 }
    let near = Infinity
    for (const stroke of fitted) {
      if (stroke.length === 1) near = Math.min(near, distanceToSegment(cell, stroke[0]!, stroke[0]!))
      for (let i = 1; i < stroke.length; i++) {
        near = Math.min(near, distanceToSegment(cell, stroke[i - 1]!, stroke[i]!))
      }
    }
    return Math.exp(-(near * near) / (2 * SOFT * SOFT))
  })
}

/** The digit these strokes make, and how sure that is, from 0 to 1. */
export function readDigit(strokes: Stroke[]): { digit: number; sure: number } {
  let values: Float32Array = picture(strokes)
  layers().forEach((layer, index) => {
    const next = Float32Array.from(layer.bias)
    for (let i = 0; i < layer.inputs; i++) {
      const value = values[i]!
      if (value === 0) continue
      for (let o = 0; o < layer.outputs; o++) next[o]! += value * layer.weights[i * layer.outputs + o]!
    }
    values = index < LAYERS.length - 1 ? next.map((one) => Math.max(0, one)) : next
  })
  const top = Math.max(...values)
  const powers = Array.from(values, (one) => Math.exp(one - top))
  const total = powers.reduce((sum, one) => sum + one, 0)
  return { digit: values.indexOf(top), sure: 1 / total }
}

/**
 * Which strokes belong to which digit.
 *
 * Digits stand side by side. The two strokes of a 4 or a 5 stand over each
 * other, so whatever shares enough of its width is one digit.
 */
export function splitDigits(strokes: Stroke[]): Stroke[][] {
  const groups: { left: number; right: number; strokes: Stroke[] }[] = []
  const wide = strokes
    .map((stroke) => ({ stroke, box: boundsOf(stroke) }))
    .sort((a, b) => a.box.x - b.box.x)
  for (const { stroke, box } of wide) {
    const last = groups[groups.length - 1]
    const right = box.x + box.width
    const shared = last ? Math.min(last.right, right) - box.x : -1
    if (last && shared >= 0.3 * Math.min(last.right - last.left, box.width) && shared >= 0) {
      last.right = Math.max(last.right, right)
      last.strokes.push(stroke)
    } else {
      groups.push({ left: box.x, right, strokes: [stroke] })
    }
  }
  return groups.map((group) => group.strokes)
}

/** The number drawn, or null when it cannot be read for certain. */
export function readNumber(strokes: Stroke[]): number | null {
  const digits = splitDigits(strokes.filter((stroke) => stroke.length > 1))
  if (digits.length === 0 || digits.length > 3) return null
  let value = 0
  for (const one of digits) {
    const { digit, sure } = readDigit(one)
    if (sure < SURE) return null
    value = value * 10 + digit
  }
  return value
}
