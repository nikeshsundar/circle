import type { Point, Rect, Stroke } from '../../shared/geometry'

export const CHALK = '#fdf6e3'
export const GOLD = '#ffcf5c'

/** A smooth path through points: curves that bend at the middle of each piece. */
export function smooth(points: Stroke): Path2D {
  const path = new Path2D()
  const [first] = points
  if (!first) return path
  path.moveTo(first.x, first.y)
  for (let i = 1; i < points.length - 1; i++) {
    const [p, q] = [points[i]!, points[i + 1]!]
    path.quadraticCurveTo(p.x, p.y, (p.x + q.x) / 2, (p.y + q.y) / 2)
  }
  const last = points[points.length - 1]!
  path.lineTo(last.x, last.y)
  return path
}

/** Light enough for dark windows, with a dark edge for the white ones. */
export function drawChalk(ink: CanvasRenderingContext2D, path: Path2D, colour: string): void {
  ink.lineCap = 'round'
  ink.lineJoin = 'round'
  for (const [width, style] of [[9, 'rgb(20 14 40 / 0.28)'], [5.5, 'rgb(20 14 40 / 0.55)'], [3.4, colour]] as const) {
    ink.lineWidth = width
    ink.strokeStyle = style
    ink.stroke(path)
  }
}

export function drawRope(ink: CanvasRenderingContext2D, points: Point[]): void {
  const path = smooth(points)
  ink.lineCap = 'round'
  ink.lineJoin = 'round'
  for (const [width, style, dash] of [
    [10, 'rgb(20 14 40 / 0.22)', []],
    [7, '#6b4420', []],
    [5, '#c58b48', []],
    [5, '#8f5f2c', [2.5, 6]],
    [1.4, 'rgb(255 236 200 / 0.6)', [5, 7]]
  ] as const) {
    ink.lineWidth = width
    ink.strokeStyle = style
    ink.lineCap = dash.length > 0 ? 'butt' : 'round'
    ink.setLineDash([...dash])
    ink.stroke(path)
  }
  ink.setLineDash([])
  for (const end of [points[0]!, points[points.length - 1]!]) {
    ink.beginPath()
    ink.arc(end.x, end.y, 8, 0, Math.PI * 2)
    ink.fillStyle = '#c58b48'
    ink.fill()
    ink.lineWidth = 2.5
    ink.strokeStyle = '#6b4420'
    ink.stroke()
  }
}

interface Spark {
  x: number
  y: number
  vx: number
  vy: number
  left: number
  size: number
}

/** What flies off a drawing in the moment it becomes real. */
export class Sparks {
  private all: Spark[] = []

  get any(): boolean {
    return this.all.length > 0
  }

  along(strokes: Stroke[]): void {
    const points = strokes.flat()
    const every = Math.max(1, Math.floor(points.length / 90))
    for (let i = 0; i < points.length; i += every) {
      const angle = Math.random() * Math.PI * 2
      const speed = 30 + Math.random() * 130
      const { x, y } = points[i]!
      this.all.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 40, left: 0.4 + Math.random() * 0.5, size: 1.5 + Math.random() * 2.5 })
    }
  }

  draw(ink: CanvasRenderingContext2D, seconds: number): void {
    ink.fillStyle = GOLD
    for (const one of this.all) {
      one.left -= seconds
      one.vy += 260 * seconds
      one.x += one.vx * seconds
      one.y += one.vy * seconds
      ink.globalAlpha = Math.max(0, Math.min(1, one.left * 2.5))
      ink.beginPath()
      ink.arc(one.x, one.y, one.size, 0, Math.PI * 2)
      ink.fill()
    }
    ink.globalAlpha = 1
    this.all = this.all.filter((one) => one.left > 0)
  }
}

/** Only lets what follows show inside these rectangles. */
export function clipTo(ink: CanvasRenderingContext2D, parts: readonly Rect[]): void {
  ink.beginPath()
  for (const { x, y, width, height } of parts) ink.rect(x, y, width, height)
  ink.clip()
}
