import type { Point, Stroke } from './geometry'
import type { Reading } from './spells'
import type { Cast, Frame, Thing } from './world'

/** Everything the drawing layer can ask for. It has no other way out. */
export interface Bridge {
  read(strokes: Stroke[]): Promise<Reading>
  cast(strokes: Stroke[]): Promise<Omit<Cast, 'read'>>
  /** Whether a drawing is waiting to be carried out, so Esc can stop it. */
  pending(is: boolean): void
  /** Whether the mouse is over something that can be clicked. */
  hover(is: boolean): void
  /** Whether a note is being written in. */
  editing(is: boolean): void
  write(id: string, text: string): void
  shift(id: string, by: Point): void
  remove(id: string): void
  stop(): void
  ready(): void
  onDrawing(call: (is: boolean, hotkey: string) => void): void
  onThings(call: (things: Thing[]) => void): void
  onFrame(call: (frame: Frame) => void): void
  onSay(call: (text: string) => void): void
  onCancel(call: () => void): void
  /** The bell of a timer, on the one screen it is on. */
  onRing(call: () => void): void
}

const MOST_STROKES = 400
const MOST_POINTS = 6000

/** Fewer points along the same way. A long scribble is still a scribble. */
const thin = (stroke: Stroke): Stroke =>
  stroke.length <= MOST_POINTS
    ? stroke
    : Array.from({ length: MOST_POINTS }, (_, i) => stroke[Math.round((i * (stroke.length - 1)) / (MOST_POINTS - 1))]!)

/** Drawings come from another process. Only take what really is one. */
export function asStrokes(value: unknown): Stroke[] {
  if (!Array.isArray(value)) return []
  const strokes = value.slice(0, MOST_STROKES).map((stroke: unknown) =>
    Array.isArray(stroke)
      ? stroke.flatMap((p: unknown) => {
          const { x, y } = (p ?? {}) as Partial<Point>
          return Number.isFinite(x) && Number.isFinite(y) ? [{ x: x!, y: y! }] : []
        })
      : []
  )
  return strokes.filter((stroke) => stroke.length > 0).map(thin)
}
