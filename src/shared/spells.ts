import { readNumber } from './digits'
import { boundsOf, contains, diagonal, distance, overlaps, pathLength, pathsMeet, type Point, type Rect, type Stroke } from './geometry'
import { lookAt } from './shapes'
import { knotAt, type Knot } from './tether'

/** A window as Circe needs to know it. In front first, wherever there is a list. */
export interface DesktopWindow {
  id: string
  title: string
  /** The program it belongs to, like "notepad.exe". */
  app: string
  rect: Rect
}

export type Way = 'left' | 'right' | 'up' | 'down' | 'up-left' | 'up-right' | 'down-left' | 'down-right'

/** What a drawing means, given what it was drawn on. */
export type Spell =
  | { kind: 'tie'; a: Knot; b: Knot; length: number }
  | { kind: 'cut'; ropes: string[] }
  | { kind: 'close'; window: string }
  | { kind: 'throw'; window: string; way: Way }
  | { kind: 'timer'; minutes: number; centre: Point; radius: number }
  | { kind: 'read'; rect: Rect }
  | { kind: 'note'; window: string | null; rect: Rect }
  | { kind: 'rub'; things: string[] }
  | { kind: 'ink'; window: string | null }

export interface Reading {
  /** Null for a drawing that was meant as something, but cannot be done. */
  spell: Spell | null
  /** Said on screen before anything happens. */
  says: string
  /** How long to leave between that and doing it. */
  wait: number
}

/** What is on the screen already and can be drawn on. `covers` are the windows in front of it. */
export interface View {
  windows: readonly DesktopWindow[]
  /** Ropes as they hang, and the areas of everything else. */
  ropes: readonly { id: string; path: Stroke; covers: readonly Rect[] }[]
  things: readonly { id: string; rect: Rect; covers: readonly Rect[] }[]
}

/** Time to add an arrowhead, a second digit, the other half of a cross. */
const PAUSE = 800
/** A circle may be waiting for its number, and the hand has to get there. */
const ROOM_FOR_NUMBER = 1500
/** Closing a window is the one thing that cannot be drawn back. */
const LONG_PAUSE = 1500
/** The first half of a cross, or the shaft of an arrow, may well run over a rope. */
const CUT_PAUSE = 700
/** Smaller than this there is no room for words. */
const SMALLEST_NOTE = { width: 150, height: 100 }
/** Slack left in a new rope, or it would pull the moment it was tied. */
const SLACK = 1.12

export const windowAt = (windows: readonly DesktopWindow[], p: Point): DesktopWindow | null =>
  windows.find((one) => contains(one.rect, p)) ?? null

/** What to call a window: the program if its title ends with it, or the title. */
export function shortName(window: Pick<DesktopWindow, 'title' | 'app'>): string {
  const parts = window.title.split(/\s+[-\u2013\u2014]\s+/).map((one) => one.trim()).filter(Boolean)
  const name = parts[parts.length - 1] ?? window.app.replace(/\.exe$/i, '')
  return name.length > 26 ? `${name.slice(0, 25).trimEnd()}…` : name
}

const WAYS: Way[] = ['right', 'down-right', 'down', 'down-left', 'left', 'up-left', 'up', 'up-right']

/** The nearest of eight directions. */
export const wayOf = (from: Point, to: Point): Way =>
  WAYS[(Math.round(Math.atan2(to.y - from.y, to.x - from.x) / (Math.PI / 4)) + 8) % 8]!

const WHERE: Record<Way, string> = {
  left: 'to the left half',
  right: 'to the right half',
  up: 'to fill the screen',
  down: 'out of the way',
  'up-left': 'to the top left',
  'up-right': 'to the top right',
  'down-left': 'to the bottom left',
  'down-right': 'to the bottom right'
}

export function read(strokes: Stroke[], view: View): Reading {
  if (strokes.length === 0) return { spell: null, says: '', wait: 0 }
  const shape = lookAt(strokes)
  // Nobody means something they cannot see.
  const seen = (p: Point, covers: readonly Rect[]): boolean => !covers.some((one) => contains(one, p))
  const can = (spell: Spell, says: string, wait = PAUSE): Reading => ({ spell, says, wait })
  const cannot = (says: string): Reading => ({ spell: null, says, wait: PAUSE })
  const ink = (): Reading => {
    const longest = strokes.reduce((a, b) => (pathLength(b) > pathLength(a) ? b : a))
    const on = windowAt(view.windows, longest[0]!)
    return can({ kind: 'ink', window: on?.id ?? null }, on ? `Chalk on ${shortName(on)}` : 'Chalk')
  }

  switch (shape.kind) {
    case 'line': {
      const a = windowAt(view.windows, shape.from)
      const b = windowAt(view.windows, shape.to)
      const crossed = view.ropes.filter((rope) => pathsMeet(shape.path, rope.path).some((p) => seen(p, rope.covers)))
      // A short slash through a rope cuts it. A long line that happens to pass
      // over one, on its way to another window, is a second rope.
      const reaches = a && b && a.id !== b.id
      if (crossed.length > 0 && !(reaches && pathLength(shape.path) > 380)) {
        return can({ kind: 'cut', ropes: crossed.map((rope) => rope.id) }, crossed.length > 1 ? 'Cut the ropes' : 'Cut the rope', CUT_PAUSE)
      }
      if (!reaches) return ink()
      const length = Math.max(60, distance(shape.from, shape.to) * SLACK)
      return can(
        { kind: 'tie', a: knotAt(a.id, a.rect, shape.from), b: knotAt(b.id, b.rect, shape.to), length },
        `Tie ${shortName(a)} to ${shortName(b)}`
      )
    }

    case 'arrow': {
      const on = windowAt(view.windows, shape.from)
      if (!on) return ink()
      const way = wayOf(shape.from, shape.to)
      return can({ kind: 'throw', window: on.id, way }, `Send ${shortName(on)} ${WHERE[way]}`)
    }

    case 'cross': {
      const on = windowAt(view.windows, shape.centre)
      if (!on) return ink()
      // Two crossed lines the size of a letter are more likely to be one.
      if (shape.size < Math.min(110, diagonal(on.rect) * 0.14)) return ink()
      return can({ kind: 'close', window: on.id }, `Close ${shortName(on)}. Esc keeps it`, LONG_PAUSE)
    }

    case 'circle': {
      const { rect, inside } = shape
      if (inside.length === 0) return can({ kind: 'read', rect }, 'Copy the words in here. Or write a number for a timer', ROOM_FOR_NUMBER)
      const minutes = readNumber(inside)
      if (minutes === null) return cannot('I cannot read that number')
      if (minutes === 0) return cannot('A timer needs at least 1 minute')
      const radius = Math.min(110, Math.max(46, (rect.width + rect.height) / 4))
      const centre = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
      return can({ kind: 'timer', minutes, centre, radius }, `${minutes} minute${minutes === 1 ? '' : 's'}`, PAUSE + 200)
    }

    case 'box': {
      const on = windowAt(view.windows, { x: shape.rect.x + shape.rect.width / 2, y: shape.rect.y + shape.rect.height / 2 })
      return can(
        {
          kind: 'note',
          window: on?.id ?? null,
          rect: {
            ...shape.rect,
            width: Math.max(SMALLEST_NOTE.width, shape.rect.width),
            height: Math.max(SMALLEST_NOTE.height, shape.rect.height)
          }
        },
        on ? `A note on ${shortName(on)}` : 'A note'
      )
    }

    case 'scribble': {
      const under = [
        ...view.ropes.filter((rope) => pathsMeet(shape.path, rope.path).some((p) => seen(p, rope.covers))),
        ...view.things.filter((one) => overlaps(one.rect, shape.rect) && shape.path.some((p) => contains(one.rect, p) && seen(p, one.covers)))
      ].map((one) => one.id)
      return under.length > 0 ? can({ kind: 'rub', things: under }, 'Rub it out', 400) : ink()
    }

    case 'ink':
      return ink()
  }
}

/** The area a set of strokes covers. */
export const inkRect = (strokes: Stroke[]): Rect => boundsOf(strokes.flat())
