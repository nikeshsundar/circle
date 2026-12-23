export interface Point {
  x: number
  y: number
}

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** One movement of the pen, from down to up. */
export type Stroke = Point[]

export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)

export const centreOf = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 })

export const diagonal = (r: Rect): number => Math.hypot(r.width, r.height)

export const contains = (r: Rect, p: Point): boolean =>
  p.x >= r.x && p.y >= r.y && p.x <= r.x + r.width && p.y <= r.y + r.height

export const overlaps = (a: Rect, b: Rect): boolean =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

export function pathLength(stroke: Stroke): number {
  let total = 0
  for (let i = 1; i < stroke.length; i++) total += distance(stroke[i - 1]!, stroke[i]!)
  return total
}

export function boundsOf(points: readonly Point[]): Rect {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const { x, y } of points) {
    left = Math.min(left, x)
    top = Math.min(top, y)
    right = Math.max(right, x)
    bottom = Math.max(bottom, y)
  }
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/** The same path as `count` evenly spaced points, which also irons out a shaky hand. */
export function resample(stroke: Stroke, count: number): Stroke {
  const total = pathLength(stroke)
  if (stroke.length < 2 || total === 0) return Array.from({ length: count }, () => ({ ...stroke[0]! }))
  const step = total / (count - 1)
  const out: Stroke = [{ ...stroke[0]! }]
  let walked = 0
  for (let i = 1; i < stroke.length && out.length < count; i++) {
    const a = stroke[i - 1]!
    const b = stroke[i]!
    const size = distance(a, b)
    while (out.length < count && walked + size >= step * out.length - 1e-9) {
      const t = size === 0 ? 0 : (step * out.length - walked) / size
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })
    }
    walked += size
  }
  while (out.length < count) out.push({ ...stroke[stroke.length - 1]! })
  return out
}

/** The corners of a path: what is left when every wobble under `slack` is ignored. */
export function corners(stroke: Stroke, slack: number): Stroke {
  if (stroke.length < 3) return [...stroke]
  const a = stroke[0]!
  const b = stroke[stroke.length - 1]!
  let worst = 0
  let at = 0
  for (let i = 1; i < stroke.length - 1; i++) {
    const off = distanceToSegment(stroke[i]!, a, b)
    if (off > worst) [worst, at] = [off, i]
  }
  if (worst <= slack) return [a, b]
  return [...corners(stroke.slice(0, at + 1), slack).slice(0, -1), ...corners(stroke.slice(at), slack)]
}

export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const size = dx * dx + dy * dy
  const t = size === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / size))
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

/** Area inside a closed path, whichever way round it was drawn. */
export function areaOf(path: Stroke): number {
  let twice = 0
  path.forEach((a, i) => {
    const b = path[(i + 1) % path.length]!
    twice += a.x * b.y - b.x * a.y
  })
  return Math.abs(twice) / 2
}

/** Where two segments cross, and how far along each of them. */
export function meet(a: Point, b: Point, c: Point, d: Point): { at: Point; t: number; u: number } | null {
  const down = (b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x)
  if (Math.abs(down) < 1e-9) return null
  const t = ((c.x - a.x) * (d.y - c.y) - (c.y - a.y) * (d.x - c.x)) / down
  const u = ((c.x - a.x) * (b.y - a.y) - (c.y - a.y) * (b.x - a.x)) / down
  if (t < 0 || t > 1 || u < 0 || u > 1) return null
  return { at: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, t, u }
}

/** Every place where two paths cross. */
export function pathsMeet(one: Stroke, other: Stroke): Point[] {
  const all: Point[] = []
  for (let i = 1; i < one.length; i++) {
    for (let j = 1; j < other.length; j++) {
      const found = meet(one[i - 1]!, one[i]!, other[j - 1]!, other[j]!)
      if (found) all.push(found.at)
    }
  }
  return all
}

/** The turn at each inner point, in radians: 0 goes straight on, PI turns right back. */
export function turns(path: Stroke): number[] {
  const out: number[] = []
  for (let i = 1; i < path.length - 1; i++) {
    const inward = Math.atan2(path[i]!.y - path[i - 1]!.y, path[i]!.x - path[i - 1]!.x)
    const outward = Math.atan2(path[i + 1]!.y - path[i]!.y, path[i + 1]!.x - path[i]!.x)
    let turn = outward - inward
    if (turn > Math.PI) turn -= 2 * Math.PI
    if (turn < -Math.PI) turn += 2 * Math.PI
    out.push(turn)
  }
  return out
}

/** What can still be seen of `rect` behind `covers`, as rectangles that do not overlap. */
export function visibleParts(rect: Rect, covers: readonly Rect[]): Rect[] {
  let parts = [rect]
  for (const c of covers) {
    parts = parts.flatMap((p) => {
      if (!overlaps(p, c)) return [p]
      const top = Math.max(p.y, c.y)
      const bottom = Math.min(p.y + p.height, c.y + c.height)
      return [
        { x: p.x, y: p.y, width: p.width, height: top - p.y },
        { x: p.x, y: bottom, width: p.width, height: p.y + p.height - bottom },
        { x: p.x, y: top, width: c.x - p.x, height: bottom - top },
        { x: c.x + c.width, y: top, width: p.x + p.width - c.x - c.width, height: bottom - top }
      ].filter((one) => one.width > 0 && one.height > 0)
    })
  }
  return parts
}
