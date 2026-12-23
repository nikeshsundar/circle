import type { Point, Rect } from './geometry'
import type { DesktopWindow } from './spells'
import type { Desktop } from './world'

/** Windows that are not there: for the tests, and for trying Circe in a browser. */
export class PretendDesktop implements Desktop {
  shown: DesktopWindow[] = []
  /** Everything it was told to do, in order. */
  log: string[] = []
  hidden = new Set<string>()
  filled = new Set<string>()
  stubborn = new Set<string>()

  constructor(public area: Rect = { x: 0, y: 0, width: 1600, height: 900 }) {}

  open(id: string, title: string, app: string, rect: Rect): DesktopWindow {
    const window = { id, title, app, rect }
    this.shown.unshift(window)
    return window
  }

  find = (id: string): DesktopWindow | undefined => this.shown.find((one) => one.id === id)

  toFront(id: string): void {
    this.shown.sort((a, b) => Number(b.id === id) - Number(a.id === id))
  }

  windows = (): DesktopWindow[] => this.shown.filter((one) => !this.hidden.has(one.id)).map((one) => ({ ...one, rect: { ...one.rect } }))
  rectOf = (id: string): Rect | null => (this.hidden.has(id) ? null : (this.find(id)?.rect ?? null))
  exists = (id: string): boolean => this.find(id) !== undefined
  loose = (id: string): boolean => !this.filled.has(id)
  workArea = (): Rect => this.area

  move(id: string, to: Point): void {
    const one = this.find(id)
    if (one) one.rect = { ...one.rect, ...to }
  }

  place(id: string, rect: Rect): void {
    const one = this.find(id)
    if (one) one.rect = { ...rect }
    this.filled.delete(id)
    this.log.push(`place ${id}`)
  }

  fill(id: string): void {
    const one = this.find(id)
    if (one) one.rect = { ...this.area }
    this.filled.add(id)
    this.log.push(`fill ${id}`)
  }

  minimise(id: string): void {
    this.hidden.add(id)
    this.log.push(`minimise ${id}`)
  }

  close(id: string): boolean {
    if (this.stubborn.has(id)) return false
    this.shown = this.shown.filter((one) => one.id !== id)
    this.log.push(`close ${id}`)
    return true
  }
}
