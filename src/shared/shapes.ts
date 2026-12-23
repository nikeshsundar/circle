import {
  areaOf,
  boundsOf,
  contains,
  centreOf,
  corners,
  diagonal,
  distance,
  meet,
  pathLength,
  resample,
  turns,
  type Point,
  type Rect,
  type Stroke
} from './geometry'

/**
 * What a drawing looks like, before anyone asks what it means.
 *
 * Every rule here is a measurement of the ink. Nothing is guessed: a drawing
 * that fits no rule is ink, which stays where it was drawn and does nothing.
 */
export type Shape =
  | { kind: 'line'; from: Point; to: Point; path: Stroke }
  | { kind: 'arrow'; from: Point; to: Point }
  | { kind: 'cross'; centre: Point; size: number }
  /** A round loop, and whatever was drawn inside it. */
  | { kind: 'circle'; rect: Rect; inside: Stroke[] }
  | { kind: 'box'; rect: Rect }
  | { kind: 'scribble'; rect: Rect; path: Stroke }
  | { kind: 'ink' }

const INK: Shape = { kind: 'ink' }
const DEGREES = 180 / Math.PI
/** Too short to have been meant as anything. */
const MIN_LINE = 40
const MIN_LOOP = 44
/** As flat as a loop round one line of small words, and no flatter. */
const MIN_LOOP_HEIGHT = 14

export function lookAt(strokes: Stroke[]): Shape {
  const drawn = strokes.filter((stroke) => stroke.length > 1 && pathLength(stroke) > 4)
  if (drawn.length === 0) return INK
  return loop(drawn) ?? cross(drawn) ?? scribble(drawn) ?? arrow(drawn) ?? line(drawn) ?? INK
}

/** 1 for a ruler, lower for anything that wanders. */
function straightness(stroke: Stroke): number {
  const even = resample(stroke, 24)
  return distance(even[0]!, even[23]!) / Math.max(1, pathLength(even))
}

function line(strokes: Stroke[]): Shape | null {
  const [only] = strokes
  if (strokes.length !== 1 || !only || pathLength(only) < MIN_LINE || straightness(only) < 0.8) return null
  return { kind: 'line', from: only[0]!, to: only[only.length - 1]!, path: only }
}

/** The part of a stroke that goes round and comes back, without its loose ends. */
function closed(stroke: Stroke): Stroke | null {
  const count = 72
  const even = resample(stroke, count)
  const size = diagonal(boundsOf(even))
  if (size < MIN_LOOP) return null
  let best = { cost: Infinity, gap: Infinity, from: 0, to: count - 1 }
  // People start before the loop or run past where it began. Cutting costs
  // something, or a flat loop would be closed across its middle.
  for (let i = 0; i < count * 0.25; i++) {
    for (let j = Math.ceil(count * 0.7); j < count; j++) {
      const gap = distance(even[i]!, even[j]!)
      const cost = gap + (0.6 * size * (i + count - 1 - j)) / count
      if (cost < best.cost) best = { cost, gap, from: i, to: j }
    }
  }
  if (best.gap > size * 0.2) return null
  const round = even.slice(best.from, best.to + 1)
  const box = boundsOf(round)
  const [thin, long] = [Math.min(box.width, box.height), Math.max(box.width, box.height)]
  if (thin < Math.max(MIN_LOOP_HEIGHT, 0.05 * long)) return null
  return areaOf(round) > 0.5 * box.width * box.height ? round : null
}

function loop(strokes: Stroke[]): Shape | null {
  const biggest = strokes.reduce((a, b) => (diagonal(boundsOf(b)) > diagonal(boundsOf(a)) ? b : a))
  const round = closed(biggest)
  if (!round) return null
  // Once round is a loop. Round and round is rubbing something out.
  const wound = Math.abs(turns(resample(biggest, 48)).reduce((sum, turn) => sum + turn, 0))
  // Even a very flat loop turns back only at its two ends.
  if (wound > 2 * Math.PI * 1.6 || turnsBack(biggest) >= 4) return null
  const rect = boundsOf(round)
  const inside = strokes.filter((stroke) => stroke !== biggest)
  if (!inside.every((stroke) => contains(rect, centreOf(boundsOf(stroke))))) return null

  if (isSquare(round, rect)) return inside.length === 0 ? { kind: 'box', rect } : null
  return { kind: 'circle', rect, inside }
}

/**
 * Whether a loop lies closer to the rectangle round it than to the ellipse in it.
 *
 * Measured from the middle of each side's ink and not from its furthest point,
 * so that one corner that shoots past does not move the whole rectangle.
 */
function isSquare(round: Stroke, rect: Rect): boolean {
  const usual = (values: number[]): number => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]!
  const side = (near: (p: Point) => number): Stroke => round.filter((p) => near(p) < 0.2)
  const left = usual(side((p) => (p.x - rect.x) / rect.width).map((p) => p.x))
  const right = usual(side((p) => (rect.x + rect.width - p.x) / rect.width).map((p) => p.x))
  const top = usual(side((p) => (p.y - rect.y) / rect.height).map((p) => p.y))
  const bottom = usual(side((p) => (rect.y + rect.height - p.y) / rect.height).map((p) => p.y))
  const middle = centreOf(rect)
  let [fromBox, fromEllipse] = [0, 0]
  for (const p of round) {
    fromBox += Math.min(
      Math.abs(p.x - left) / rect.width,
      Math.abs(p.x - right) / rect.width,
      Math.abs(p.y - top) / rect.height,
      Math.abs(p.y - bottom) / rect.height
    )
    fromEllipse +=
      Math.abs(Math.hypot((p.x - middle.x) / (rect.width / 2), (p.y - middle.y) / (rect.height / 2)) - 1) / 2
  }
  const fills = areaOf(round) / (rect.width * rect.height)
  return fromBox / round.length + 0.35 * (0.89 - fills) < fromEllipse / round.length
}

function cross(strokes: Stroke[]): Shape | null {
  if (strokes.length !== 2) return null
  const [a, b] = strokes as [Stroke, Stroke]
  const [p, q, r, s] = [a[0]!, a[a.length - 1]!, b[0]!, b[b.length - 1]!]
  const [long, short] = [distance(p, q), distance(r, s)].sort((x, y) => y - x) as [number, number]
  if (short < MIN_LINE || short < long * 0.45) return null
  if (straightness(a) < 0.88 || straightness(b) < 0.88) return null
  const at = meet(p, q, r, s)
  if (!at || Math.min(at.t, at.u) < 0.2 || Math.max(at.t, at.u) > 0.8) return null
  // Leaning, both of them. Upright it is a plus, and a plus closes nothing.
  const leans = [slope(p, q), slope(r, s)]
  if (!leans.every((angle) => angle > 18 && angle < 72)) return null
  const sameWay = Math.sign((q.x - p.x) * (q.y - p.y)) === Math.sign((s.x - r.x) * (s.y - r.y))
  return sameWay ? null : { kind: 'cross', centre: at.at, size: long }
}

/** 0 lying flat, 90 standing up. */
const slope = (a: Point, b: Point): number => Math.atan2(Math.abs(b.y - a.y), Math.abs(b.x - a.x)) * DEGREES

/** How many times a path turns sharply back on itself. */
const turnsBack = (path: Stroke): number =>
  turns(corners(path, diagonal(boundsOf(path)) * 0.05)).filter((turn) => Math.abs(turn) > 1.9).length

/** Back and forth over the same place, or round and round it. */
function scribble(strokes: Stroke[]): Shape | null {
  if (strokes.length !== 1) return null
  const [path] = strokes as [Stroke]
  const rect = boundsOf(path)
  const size = diagonal(rect)
  if (size < 24 || pathLength(path) < size * 2.6) return null
  const wound = Math.abs(turns(resample(path, 90)).reduce((sum, turn) => sum + turn, 0))
  return turnsBack(path) >= 4 || wound > 2 * Math.PI * 2.4 ? { kind: 'scribble', rect, path } : null
}

function arrow(strokes: Stroke[]): Shape | null {
  if (strokes.length > 3) return null
  if (strokes.length === 1) {
    // In one go: along, then back to one side of the tip and across to the other.
    const path = resample(strokes[0]!, 96)
    const from = path[0]!
    let tip = 0
    path.forEach((p, i) => {
      if (distance(from, p) > distance(from, path[tip]!)) tip = i
    })
    // The far end can be a barb. The tip is where the path first turns back.
    const bends = corners(path, pathLength(path) * 0.02)
    const turn = turns(bends).findIndex((one) => Math.abs(one) > 1.7)
    if (turn < 0) return null
    const at = bends[turn + 1]!
    const cut = path.reduce((best, p, i) => (distance(p, at) < distance(path[best]!, at) ? i : best), 0)
    if (cut < 20 || cut > 90 || distance(path[tip]!, at) > distance(from, at) * 0.35) return null
    return headed(path.slice(0, cut + 1), path.slice(cut))
  }
  const shaft = strokes.reduce((a, b) =>
    distance(b[0]!, b[b.length - 1]!) > distance(a[0]!, a[a.length - 1]!) ? b : a
  )
  const head = strokes.filter((stroke) => stroke !== shaft).flat()
  return headed(shaft, head) ?? headed([...shaft].reverse(), head)
}

/** An arrow, if `head` sits on both sides of the end of `shaft` and behind it. */
function headed(shaft: Stroke, head: Stroke): Shape | null {
  const from = shaft[0]!
  const to = shaft[shaft.length - 1]!
  const size = distance(from, to)
  if (size < MIN_LINE || straightness(shaft) < 0.85) return null
  const along = { x: (to.x - from.x) / size, y: (to.y - from.y) / size }
  let [left, right, ahead, near] = [0, 0, -Infinity, Infinity]
  for (const p of head) {
    const off = { x: p.x - to.x, y: p.y - to.y }
    const gap = Math.hypot(off.x, off.y)
    if (gap > size * 0.65) return null
    near = Math.min(near, gap)
    ahead = Math.max(ahead, off.x * along.x + off.y * along.y)
    const side = off.x * -along.y + off.y * along.x
    left = Math.min(left, side)
    right = Math.max(right, side)
  }
  const reach = Math.max(6, size * 0.05)
  if (left > -reach || right < reach || ahead > size * 0.2 || near > Math.max(16, size * 0.2)) return null
  return { kind: 'arrow', from, to }
}
