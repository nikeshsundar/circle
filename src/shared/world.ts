import { type Point, type Rect, type Stroke } from './geometry'
import { hangingRope } from './rope'
import { inkRect, read, type DesktopWindow, type Reading, type Spell, type View, type Way } from './spells'
import { knotPoint, pull, type Knot } from './tether'

/** The real windows, or pretend ones: the website and the tests have their own. */
export interface Desktop {
  /** Every window that can be seen, the one in front first. */
  windows(): DesktopWindow[]
  /** Where one is this instant, or null when it is minimised or gone. */
  rectOf(id: string): Rect | null
  exists(id: string): boolean
  /** Whether it can be dragged about: not while it fills the screen. */
  loose(id: string): boolean
  move(id: string, to: Point): void
  place(id: string, rect: Rect): void
  fill(id: string): void
  minimise(id: string): void
  /** Asks it to close. It may still ask its owner about saving first. */
  close(id: string): boolean
  /** The part of the screen windows live in, at this point. */
  workArea(at: Point): Rect
}

/** Something stuck to a window, at a distance from its top left corner. */
interface Stuck {
  /** Null lies on the desktop itself. */
  window: string | null
  /** The window it belongs to, by program and title, for finding it again. */
  home: string | null
  at: Point
}

export type Thing =
  | { kind: 'rope'; id: string; a: Knot; b: Knot; length: number }
  | { kind: 'timer'; id: string; centre: Point; radius: number; minutes: number; endsAt: number; rang: boolean }
  | ({ kind: 'note'; id: string; width: number; height: number; text: string } & Stuck)
  | ({ kind: 'ink'; id: string; strokes: Stroke[] } & Stuck)

export type Note = Extract<Thing, { kind: 'note' }>

/** What the drawing layer needs sixty times a second. */
export interface Frame {
  /** In front first. */
  windows: { id: string; rect: Rect }[]
}

export interface Cast {
  spell: Spell['kind'] | null
  says: string
  /** Set for a circle round some words, which somebody else has to read. */
  read?: Rect
}

/** Programs whose window title is the page showing, not the window. */
const TABBED = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|arc|explorer)\.exe$/i
/** Programs that show one file after another in the same window. */
const EDITOR = /^(?:notepad|notepad\+\+|code|cursor|windsurf|sublime_text)\.exe$/i
const FILE_NAME = /\.[a-z]\w{0,7}(?=\s|$)/i

/** Counters and "not saved yet" marks come and go without it being another page. */
export function homeOf({ app, title }: Pick<DesktopWindow, 'app' | 'title'>): string {
  let plain = title.replace(/^[*●•]\s*/, '')
  // Unread messages, and how many tabs there are. Elsewhere "(2)" is part of a name.
  if (TABBED.test(app)) plain = plain.replace(/\(\d+\+?\)(?=\s|$)/g, '').replace(/ and \d+ more (?:page|tab)s?/i, '')
  return `${app.toLowerCase()}|${plain.replace(/\s+/g, ' ').trim()}`
}

/** Whether another title means another page, and not another name for the same one. */
const turnsPages = (app: string, home: string): boolean => TABBED.test(app) || (EDITOR.test(app) && FILE_NAME.test(home.split('|')[1]!))

const LOOK_AROUND_MS = 200
const FLIGHT_MS = 300
/** How long Windows may take to report a move Circe made itself. */
const ECHO_MS = 250
/** How much of a title bar has to stay on the screen. */
const TITLE_BAR = 120

const differs = (a: Rect, b: Rect): boolean =>
  Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y), Math.abs(a.width - b.width), Math.abs(a.height - b.height)) > 0.5

export class World {
  private things: Thing[] = []
  private known: DesktopWindow[] = []
  private rects = new Map<string, Rect>()
  /** Where each tied window was a moment ago, to notice that it moved. */
  private before = new Map<string, Rect>()
  /** The window each thing was last seen on, also while another tab is in front. */
  private lastOn = new Map<string, string>()
  private said: { drawing: string; reading: Reading } | null = null
  private leaders: string[] = []
  private pulledAt = new Map<string, number>()
  private flights = new Map<string, { from: Rect; to: Rect; began: number }>()
  private lookedAt = -Infinity
  private count = 0
  /** Goes up whenever a thing appears, changes or goes, for whoever draws them. */
  version = 0

  constructor(
    private desktop: Desktop,
    private hears: { rang?: (timer: Extract<Thing, { kind: 'timer' }>) => void; saved?: (notes: Note[]) => void } = {}
  ) {}

  all(): readonly Thing[] {
    return this.things
  }

  /** Whether anything has to be watched. When not, Circe does no work at all. */
  busy(): boolean {
    return this.things.length > 0 || this.flights.size > 0
  }

  // ---- Drawing -------------------------------------------------------------

  /** What a drawing would do. Changes nothing. */
  read(strokes: Stroke[]): Reading {
    this.lookAround()
    const reading = read(strokes, this.view())
    this.said = { drawing: JSON.stringify(strokes), reading }
    return reading
  }

  cast(strokes: Stroke[], now: number): Cast {
    // What was said on screen is what happens. Reading it afresh could close
    // a window that has popped up under the cross since.
    const { spell, says } = this.said?.drawing === JSON.stringify(strokes) ? this.said.reading : this.read(strokes)
    this.said = null
    if (!spell) return { spell: null, says }
    switch (spell.kind) {
      case 'tie':
        this.add({ kind: 'rope', id: this.name(), a: spell.a, b: spell.b, length: spell.length })
        break
      case 'cut':
        this.drop(spell.ropes)
        break
      case 'rub':
        this.drop(spell.things)
        break
      case 'close':
        if (!this.desktop.exists(spell.window)) return { spell: null, says: 'That window has gone already' }
        if (!this.desktop.close(spell.window)) return { spell: null, says: 'Windows will not let me close that one' }
        break
      case 'throw':
        this.throwIt(spell.window, spell.way, now)
        break
      case 'timer':
        this.add({
          kind: 'timer',
          id: this.name(),
          centre: spell.centre,
          radius: spell.radius,
          minutes: spell.minutes,
          endsAt: now + spell.minutes * 60_000,
          rang: false
        })
        break
      case 'read':
        return { spell: 'read', says, read: spell.rect }
      case 'note':
        this.add({ kind: 'note', id: this.name(), width: spell.rect.width, height: spell.rect.height, text: '', ...this.stick(spell.window, spell.rect) })
        break
      case 'ink':
        this.add({ kind: 'ink', id: this.name(), strokes: this.fromCorner(spell.window, strokes), ...this.stick(spell.window, { x: 0, y: 0 }, true) })
    }
    return { spell: spell.kind, says }
  }

  write(id: string, text: string): void {
    const note = this.things.find((one): one is Note => one.id === id && one.kind === 'note')
    if (!note || note.text === text) return
    note.text = text
    this.version++
    this.save()
  }

  /** Moves a note or a timer by hand. */
  shift(id: string, by: Point): void {
    const one = this.things.find((thing) => thing.id === id)
    if (one?.kind === 'timer') one.centre = { x: one.centre.x + by.x, y: one.centre.y + by.y }
    else if (one?.kind === 'note') one.at = { x: one.at.x + by.x, y: one.at.y + by.y }
    else return
    this.version++
    if (one.kind === 'note') this.save()
  }

  remove(id: string): void {
    this.drop([id])
  }

  /** Rubs out everything there is to see. Notes on documents that are not open stay. */
  clear(): void {
    const away = (one: Thing): boolean => one.kind === 'note' && one.home !== null && !this.rects.has(one.window ?? '')
    this.drop(this.things.filter((one) => !away(one)).map((one) => one.id))
  }

  /** Notes from another day. Each one shows itself once its window is back. */
  remember(notes: readonly Note[]): void {
    for (const note of notes) this.things.push({ ...note, id: this.name(), window: null })
    this.lookedAt = -Infinity
    this.version++
  }

  // ---- Time ----------------------------------------------------------------

  /** Keeps everything where it belongs. Called about sixty times a second. */
  tick(now: number): void {
    if (now - this.lookedAt >= LOOK_AROUND_MS) {
      this.lookedAt = now
      this.lookAround()
    }
    this.fly(now)
    this.follow(now)
    for (const one of this.things) {
      if (one.kind !== 'timer' || one.rang || now < one.endsAt) continue
      one.rang = true
      this.version++
      this.hears.rang?.(one)
    }
  }

  frame(): Frame {
    return {
      windows: this.known.flatMap(({ id }) => {
        const rect = this.rects.get(id)
        return rect ? [{ id, rect }] : []
      })
    }
  }

  // ---- Inside --------------------------------------------------------------

  private name(): string {
    return `t${++this.count}`
  }

  private add(thing: Thing): void {
    this.things.push(thing)
    if ((thing.kind === 'note' || thing.kind === 'ink') && thing.window) this.lastOn.set(thing.id, thing.window)
    this.version++
    if (thing.kind === 'note') this.save()
  }

  private drop(ids: string[]): void {
    const gone = this.things.filter((one) => ids.includes(one.id))
    if (gone.length === 0) return
    this.things = this.things.filter((one) => !ids.includes(one.id))
    for (const id of ids) this.lastOn.delete(id)
    this.version++
    if (gone.some((one) => one.kind === 'note')) this.save()
  }

  private save(): void {
    const notes = this.things.filter((one): one is Note => one.kind === 'note' && one.text.trim() !== '')
    this.hears.saved?.(notes)
  }

  private stick(id: string | null, at: Point, relative = false): Stuck {
    const window = this.known.find((one) => one.id === id)
    if (!window) return { window: null, home: null, at: { x: at.x, y: at.y } }
    const corner = relative ? { x: 0, y: 0 } : window.rect
    return { window: window.id, home: homeOf(window), at: { x: at.x - corner.x, y: at.y - corner.y } }
  }

  private fromCorner(id: string | null, strokes: Stroke[]): Stroke[] {
    const corner = this.known.find((one) => one.id === id)?.rect ?? { x: 0, y: 0 }
    const near = (value: number): number => Math.round(value * 10) / 10
    return strokes.map((stroke) => stroke.map((p) => ({ x: near(p.x - corner.x), y: near(p.y - corner.y) })))
  }

  private view(): View {
    const corner = (id: string | null): Point | null =>
      id === null ? { x: 0, y: 0 } : (this.known.find((one) => one.id === id)?.rect ?? null)
    const order = (id: string): number => this.known.findIndex((one) => one.id === id)
    const inFrontOf = (place: number): Rect[] => this.known.slice(0, Math.max(0, place)).map((one) => one.rect)
    return {
      windows: this.known,
      ropes: this.things.flatMap((one) => {
        if (one.kind !== 'rope') return []
        const [a, b] = [this.rects.get(one.a.window), this.rects.get(one.b.window)]
        if (!a || !b) return []
        const path = hangingRope(knotPoint(one.a, a), knotPoint(one.b, b), one.length)
        return [{ id: one.id, path, covers: inFrontOf(Math.min(order(one.a.window), order(one.b.window))) }]
      }),
      things: this.things.flatMap((one) => {
        if (one.kind === 'timer') {
          const { centre: c, radius: r } = one
          return [{ id: one.id, rect: { x: c.x - r, y: c.y - r, width: r * 2, height: r * 2 }, covers: [] }]
        }
        if (one.kind === 'rope' || (one.window === null && one.home !== null)) return []
        const from = corner(one.window)
        if (!from) return []
        const area = one.kind === 'note' ? { x: 0, y: 0, width: one.width, height: one.height } : inkRect(one.strokes)
        const rect = { ...area, x: area.x + one.at.x + from.x, y: area.y + one.at.y + from.y }
        return [{ id: one.id, rect, covers: inFrontOf(one.window === null ? this.known.length : order(one.window)) }]
      })
    }
  }

  /** The slow look: which windows there are, what they are called, who is in front. */
  private lookAround(): void {
    this.known = this.desktop.windows()
    this.rects = new Map(this.known.map((one) => [one.id, one.rect]))
    const gone = (id: string): boolean => !this.rects.has(id) && !this.desktop.exists(id)

    const lost = this.things.filter((one) =>
      one.kind === 'rope'
        ? gone(one.a.window) || gone(one.b.window)
        : one.kind === 'ink' && one.home !== null && gone(one.window ?? this.lastOn.get(one.id) ?? '')
    )
    this.drop(lost.map((one) => one.id))

    for (const one of this.things) {
      if ((one.kind !== 'note' && one.kind !== 'ink') || one.home === null) continue
      const mine = one.window === null ? undefined : this.known.find((window) => window.id === one.window)
      if (mine && homeOf(mine) === one.home) continue
      if (mine && !turnsPages(mine.app, one.home)) {
        // Still the same window, renamed: a document that has been saved.
        one.home = homeOf(mine)
        this.version++
        if (one.kind === 'note') this.save()
        continue
      }
      // Minimised, it only waits. Closed, or on another tab, it looks for where
      // it belongs - and is out of sight until that turns up.
      if (!mine && one.window !== null && !gone(one.window)) continue
      const back = this.known.find((window) => homeOf(window) === one.home)?.id ?? null
      if (back === one.window) continue
      one.window = back
      if (back) this.lastOn.set(one.id, back)
      this.version++
    }
  }

  /** Reads where the windows are now, and pulls along whatever is tied to them. */
  private follow(now: number): void {
    const ropes = this.things.filter((one) => one.kind === 'rope')
    const tied = new Set(ropes.flatMap((one) => [one.a.window, one.b.window]))
    const moved: string[] = []
    // Every window, and not only the ones with something on them: any of them can
    // slide over a note, which then has to disappear behind it.
    for (const id of new Set([...tied, ...this.known.map((one) => one.id)])) {
      const is = this.desktop.rectOf(id)
      if (!is) {
        this.rects.delete(id)
        continue
      }
      this.rects.set(id, is)
      if (!tied.has(id)) continue
      const was = this.before.get(id)
      this.before.set(id, is)
      // Windows reports a move a moment late. What was just pulled seems to jump
      // back and forth, and must not be taken for a window somebody is dragging.
      const echo = now - (this.pulledAt.get(id) ?? -Infinity) < ECHO_MS
      if (was && !echo && differs(was, is)) moved.push(id)
    }
    for (const id of this.before.keys()) if (!tied.has(id)) this.before.delete(id)
    if (ropes.length === 0) return

    if (moved.length > 0) this.leaders = moved
    const loose = new Map([...this.rects].filter(([id]) => this.leaders.includes(id) || (tied.has(id) && this.desktop.loose(id))))
    for (const [id, to] of pull(ropes, loose, this.leaders.filter((id) => this.rects.has(id)))) {
      const rect = this.rects.get(id)!
      const spot = this.reachable(rect, to)
      if (Math.abs(spot.x - rect.x) < 0.5 && Math.abs(spot.y - rect.y) < 0.5) continue
      this.desktop.move(id, spot)
      this.rects.set(id, { ...rect, ...spot })
      this.before.set(id, { ...rect, ...spot })
      this.pulledAt.set(id, now)
    }
  }

  /** As near to `to` as a window can go with its title bar still in reach of a hand. */
  private reachable({ width }: Rect, to: Point): Point {
    const area = this.desktop.workArea({ x: to.x + width / 2, y: to.y })
    const within = (value: number, low: number, high: number): number => Math.round(Math.max(low, Math.min(high, value)))
    return {
      x: within(to.x, area.x + TITLE_BAR - width, area.x + area.width - TITLE_BAR),
      y: within(to.y, area.y, area.y + area.height - TITLE_BAR / 3)
    }
  }

  private throwIt(id: string, way: Way, now: number): void {
    if (way === 'down') return this.desktop.minimise(id)
    if (way === 'up') return this.desktop.fill(id)
    const from = this.rects.get(id)
    if (!from) return
    const area = this.desktop.workArea({ x: from.x + from.width / 2, y: from.y + from.height / 2 })
    const [w, h] = [Math.round(area.width / 2), Math.round(area.height / 2)]
    const to = {
      x: way.includes('right') ? area.x + area.width - w : area.x,
      y: way.startsWith('down') ? area.y + area.height - h : area.y,
      width: w,
      height: way === 'left' || way === 'right' ? area.height : h
    }
    // One that fills the screen has to be let go of first, which cannot be animated.
    if (this.desktop.loose(id)) this.flights.set(id, { from, to, began: now })
    else this.desktop.place(id, to)
  }

  /** A thrown window travels there instead of blinking into place. */
  private fly(now: number): void {
    for (const [id, { from, to, began }] of this.flights) {
      const t = Math.min(1, (now - began) / FLIGHT_MS)
      const eased = 1 - (1 - t) ** 3
      if (t < 1) {
        this.desktop.move(id, { x: Math.round(from.x + (to.x - from.x) * eased), y: Math.round(from.y + (to.y - from.y) * eased) })
      } else {
        this.desktop.place(id, to)
        this.flights.delete(id)
      }
    }
  }
}
