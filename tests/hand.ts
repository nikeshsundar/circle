import { resample, type Point, type Stroke } from '../src/shared/geometry'

/** The same "random" numbers every time, so a failure can be looked at twice. */
export function dice(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export class Hand {
  constructor(private roll: () => number, private shake = 0.012) {}

  between = (low: number, high: number): number => low + this.roll() * (high - low)

  /** A path through these points, the way a person with a mouse would manage it. */
  draw(points: Point[]): Stroke {
    const even = resample(points, 40)
    const xs = points.map((p) => p.x)
    const ys = points.map((p) => p.y)
    const size = Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys))
    // Slow wander, plus the jitter of a sensor.
    const waves = [1, 2, 3].map((n) => ({ n, x: this.between(-1, 1), y: this.between(-1, 1), at: this.between(0, 6) }))
    return even.map((p, i) => {
      const t = i / 39
      let { x, y } = p
      for (const wave of waves) {
        const size_ = (size * this.shake * 1.6 * Math.sin(wave.n * Math.PI * 2 * t + wave.at)) / wave.n
        x += wave.x * size_
        y += wave.y * size_
      }
      return { x: x + this.between(-1, 1), y: y + this.between(-1, 1) }
    })
  }

  line = (from: Point, to: Point): Stroke => {
    const bow = this.between(-0.06, 0.06)
    const middle = { x: (from.x + to.x) / 2 - (to.y - from.y) * bow, y: (from.y + to.y) / 2 + (to.x - from.x) * bow }
    return this.draw([from, middle, to])
  }

  circle(centre: Point, rx: number, ry = rx): Stroke {
    const start = this.between(-2.4, -0.8)
    const sweep = this.between(0.94, 1.12) * Math.PI * 2 * (this.roll() < 0.5 ? 1 : -1)
    const drift = this.between(-0.1, 0.1)
    return this.draw(
      Array.from({ length: 60 }, (_, i) => {
        const t = i / 59
        const grow = 1 + drift * t
        return { x: centre.x + rx * grow * Math.cos(start + sweep * t), y: centre.y + ry * grow * Math.sin(start + sweep * t) }
      })
    )
  }

  box(x: number, y: number, width: number, height: number): Stroke {
    const off = (): number => this.between(-0.04, 0.04) * Math.min(width, height)
    const p = (px: number, py: number): Point => ({ x: px + off(), y: py + off() })
    const start = p(x, y)
    return this.draw([start, p(x + width, y), p(x + width, y + height), p(x, y + height), { x: start.x + off(), y: start.y + off() }])
  }

  cross(centre: Point, size: number): Stroke[] {
    const h = size / 2
    const o = (): number => this.between(-0.12, 0.12) * size
    return [
      this.line({ x: centre.x - h + o(), y: centre.y - h + o() }, { x: centre.x + h + o(), y: centre.y + h + o() }),
      this.line({ x: centre.x + h + o(), y: centre.y - h + o() }, { x: centre.x - h + o(), y: centre.y + h + o() })
    ]
  }

  /** `strokes`: 1 in one go, 2 with the head as a V, 3 with each barb by itself. */
  arrow(from: Point, to: Point, strokes: 1 | 2 | 3): Stroke[] {
    const size = Math.hypot(to.x - from.x, to.y - from.y)
    const way = Math.atan2(to.y - from.y, to.x - from.x)
    const barb = (side: number): Point => {
      const reach = Math.max(18, size * this.between(0.16, 0.32))
      const angle = way + Math.PI + side * this.between(0.4, 0.8)
      return { x: to.x + reach * Math.cos(angle), y: to.y + reach * Math.sin(angle) }
    }
    const [one, two] = [barb(1), barb(-1)]
    if (strokes === 1) return [this.draw([from, to, one, to, two])]
    if (strokes === 2) return [this.line(from, to), this.draw([one, to, two])]
    return [this.line(from, to), this.line(to, one), this.line(to, two)]
  }

  scribble(x: number, y: number, width: number, height: number, passes = 7): Stroke {
    return this.draw(
      Array.from({ length: passes + 1 }, (_, i) => ({
        x: i % 2 ? x + width + this.between(-8, 8) : x + this.between(-8, 8),
        y: y + (height * i) / passes
      }))
    )
  }
}
