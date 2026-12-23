import { distance, type Point, type Rect } from './geometry'

/** A place on a window, as a share of its width and height, so it survives a resize. */
export interface Knot {
  window: string
  u: number
  v: number
}

export interface Tie {
  a: Knot
  b: Knot
  length: number
}

export const knotAt = (window: string, rect: Rect, p: Point): Knot => ({
  window,
  u: Math.min(1, Math.max(0, (p.x - rect.x) / rect.width)),
  v: Math.min(1, Math.max(0, (p.y - rect.y) / rect.height))
})

export const knotPoint = (knot: Knot, rect: Rect): Point => ({
  x: rect.x + rect.width * knot.u,
  y: rect.y + rect.height * knot.v
})

/** How much of the slack is taken up each time. Less than all of it, so it tugs. */
const TUG = 0.45
/** Closer than this and the rope is long enough. */
const ENOUGH = 1

/**
 * Where tied windows get pulled to when `leaders` move.
 *
 * Works outwards from the window being dragged, so a row of windows follows
 * one after another like carriages, and nothing ever pulls on the hand.
 */
export function pull(
  ties: readonly Tie[],
  rects: ReadonlyMap<string, Rect>,
  leaders: readonly string[]
): Map<string, Point> {
  const now = new Map(rects)
  const moved = new Map<string, Point>()
  const settled = new Set(leaders)
  const queue = [...leaders]
  while (queue.length > 0) {
    const from = queue.shift()!
    for (const { a, b, length } of ties) {
      const [here, there] = a.window === from ? [a, b] : b.window === from ? [b, a] : []
      if (!here || !there || settled.has(there.window)) continue
      const mine = now.get(here.window)
      const theirs = now.get(there.window)
      if (!mine || !theirs) continue
      settled.add(there.window)
      const held = knotPoint(here, mine)
      const end = knotPoint(there, theirs)
      const gap = distance(held, end)
      if (gap - length > ENOUGH) {
        const by = Math.max(ENOUGH, (gap - length) * TUG) / gap
        const next = { x: theirs.x + (held.x - end.x) * by, y: theirs.y + (held.y - end.y) * by }
        now.set(there.window, { ...theirs, ...next })
        moved.set(there.window, next)
      }
      queue.push(there.window)
    }
  }
  return moved
}
