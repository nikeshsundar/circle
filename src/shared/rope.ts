import { distance, type Point } from './geometry'

/** Pieces a rope is made of. Enough to swing, few enough to be free. */
const PIECES = 26
const GRAVITY = 2600
const DRAG = 0.985
/** Slower than this everywhere and it has stopped swinging. */
const STILL = 0.05

/** Where a rope hangs once it has stopped moving. */
export function hangingRope(a: Point, b: Point, length: number, count = PIECES): Point[] {
  const span = distance(a, b)
  const sag = span >= length ? 0 : Math.sqrt((3 / 8) * length * (length - span)) * (0.82 + 0.18 * (span / length))
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = i / count
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t + 4 * sag * t * (1 - t) }
  })
}

/**
 * A rope that swings.
 *
 * Points that remember where they just were, pulled back to the right distance
 * from each other several times a step. Simple, and it cannot blow up.
 */
export class Rope {
  points: Point[]
  private before: Point[]
  private spare = 0
  still = false

  constructor(a: Point, b: Point, private length: number) {
    this.points = hangingRope(a, b, length)
    this.before = this.points.map((p) => ({ ...p }))
  }

  /** Moves on by `seconds`, with its ends held at `a` and `b`. */
  step(a: Point, b: Point, seconds: number): void {
    const last = this.points.length - 1
    const moved = distance(a, this.points[0]!) + distance(b, this.points[last]!)
    if (moved > 0.01) this.still = false
    if (this.still) return
    // Fixed steps, or it would hang differently on a faster screen.
    this.spare = Math.min(0.05, this.spare + seconds)
    const dt = 1 / 120
    let fastest = 0
    while (this.spare >= dt) {
      this.spare -= dt
      fastest = this.once(a, b, dt)
    }
    if (moved < 0.01 && fastest > 0 && fastest < STILL) this.still = true
  }

  /** A knock, for when it is tied or something brushes past. */
  pluck(force: number): void {
    this.still = false
    const last = this.points.length - 1
    this.points.forEach((p, i) => (p.y += force * Math.sin((Math.PI * i) / last)))
  }

  private once(a: Point, b: Point, dt: number): number {
    const last = this.points.length - 1
    let fastest = 0
    for (let i = 1; i < last; i++) {
      const p = this.points[i]!
      const was = this.before[i]!
      const next = { x: p.x + (p.x - was.x) * DRAG, y: p.y + (p.y - was.y) * DRAG + GRAVITY * dt * dt }
      this.before[i] = { ...p }
      this.points[i] = next
    }
    this.points[0] = { ...a }
    this.points[last] = { ...b }
    const piece = Math.max(this.length, distance(a, b)) / last
    for (let round = 0; round < 30; round++) {
      for (let i = 0; i < last; i++) {
        const p = this.points[i]!
        const q = this.points[i + 1]!
        const gap = distance(p, q) || 0.001
        const off = (gap - piece) / gap
        const [mine, theirs] = i === 0 ? [0, 1] : i + 1 === last ? [1, 0] : [0.5, 0.5]
        p.x += (q.x - p.x) * off * mine
        p.y += (q.y - p.y) * off * mine
        q.x -= (q.x - p.x) * off * theirs
        q.y -= (q.y - p.y) * off * theirs
      }
    }
    for (let i = 1; i < last; i++) fastest = Math.max(fastest, distance(this.points[i]!, this.before[i]!))
    return fastest
  }
}
