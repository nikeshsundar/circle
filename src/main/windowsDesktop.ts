import { screen, type Display } from 'electron'
import type { Point, Rect } from '../shared/geometry'
import type { DesktopWindow } from '../shared/spells'
import type { Desktop } from '../shared/world'
import * as win from './win32'

/** The desktop itself, the taskbar, the Start menu: they look like windows to Windows. */
const FURNITURE = new Set([
  'Progman',
  'WorkerW',
  'Shell_TrayWnd',
  'Shell_SecondaryTrayWnd',
  'Windows.UI.Core.CoreWindow',
  'XamlExplorerHostIslandWindow',
  'TaskListThumbnailWnd',
  'NotifyIconOverflowWindow',
  'TopLevelWindowForOverflowXamlIsland'
])

/**
 * The real windows, measured the way Electron measures: in units that are the
 * same size on every screen. Windows itself counts pixels.
 */
export class WindowsDesktop implements Desktop {
  private programs = new Map<string, string>()
  /** Windows that refuse to be moved, usually because they run as administrator. */
  private fixed = new Set<string>()
  private screens: { display: Display; origin: Point }[] = []

  constructor() {
    const measure = (): void => {
      this.screens = screen.getAllDisplays().map((display) => ({
        display,
        // Not `bounds * scaleFactor`: that is wrong as soon as two screens differ.
        origin: screen.dipToScreenPoint({ x: display.bounds.x, y: display.bounds.y })
      }))
    }
    measure()
    screen.on('display-added', measure)
    screen.on('display-removed', measure)
    screen.on('display-metrics-changed', measure)
  }

  windows(): DesktopWindow[] {
    return win.visibleHandles().flatMap((handle) => {
      const pid = win.pidOf(handle)
      if (pid === process.pid || FURNITURE.has(win.classOf(handle))) return []
      const title = win.titleOf(handle)
      const rect = title && this.rectOf(String(handle))
      if (!rect || rect.width < 40 || rect.height < 30) return []
      return [{ id: String(handle), title, app: this.program(handle, pid), rect }]
    })
  }

  rectOf(id: string): Rect | null {
    const edges = win.edgesOf(Number(id))
    if (!edges) return null
    const { left, top, right, bottom } = edges.seen
    const { display, origin } = this.screenAt((left + right) / 2, (top + bottom) / 2)
    const scale = display.scaleFactor
    return {
      x: display.bounds.x + (left - origin.x) / scale,
      y: display.bounds.y + (top - origin.y) / scale,
      width: (right - left) / scale,
      height: (bottom - top) / scale
    }
  }

  exists = (id: string): boolean => win.exists(Number(id))

  loose(id: string): boolean {
    const handle = Number(id)
    return !this.fixed.has(id) && !win.isMaximised(handle) && !win.isStuck(handle)
  }

  move(id: string, to: Point): void {
    const handle = Number(id)
    const edges = win.edgesOf(handle)
    const rect = this.rectOf(id)
    if (!edges || !rect) return
    const at = this.pixels({ x: to.x + rect.width / 2, y: to.y + rect.height / 2 }, to)
    // Aim the edge that can be seen, not the invisible border round it.
    const [x, y] = [at.x + edges.whole.left - edges.seen.left, at.y + edges.whole.top - edges.seen.top]
    if (!win.moveTo(handle, x, y) && win.exists(handle)) this.fixed.add(id)
  }

  place(id: string, rect: Rect, tries = 12): void {
    const handle = Number(id)
    const edges = win.edgesOf(handle)
    if (!edges) return
    if (!win.isSizable(handle)) return this.move(id, rect)
    if (win.isMaximised(handle)) {
      // It has other borders while it fills the screen, so wait until it does not.
      win.restore(handle)
      if (tries > 0) setTimeout(() => this.place(id, rect, tries - 1), 150)
      return
    }
    const middle = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
    const from = this.pixels(middle, rect)
    const to = this.pixels(middle, { x: rect.x + rect.width, y: rect.y + rect.height })
    const { whole, seen } = edges
    win.placeAt(handle, {
      left: from.x + whole.left - seen.left,
      top: from.y + whole.top - seen.top,
      right: to.x + whole.right - seen.right,
      bottom: to.y + whole.bottom - seen.bottom
    })
  }

  fill = (id: string): void => void win.maximise(Number(id))
  minimise = (id: string): void => void win.minimise(Number(id))
  close = (id: string): boolean => win.askToClose(Number(id))
  workArea = (at: Point): Rect => screen.getDisplayNearestPoint({ x: Math.round(at.x), y: Math.round(at.y) }).workArea

  /** `p` in pixels, by the screen that `middle` is on. */
  private pixels(middle: Point, p: Point): Point {
    const display = screen.getDisplayNearestPoint({ x: Math.round(middle.x), y: Math.round(middle.y) })
    const { origin } = this.screens.find((one) => one.display.id === display.id) ?? this.screens[0]!
    return {
      x: Math.round(origin.x + (p.x - display.bounds.x) * display.scaleFactor),
      y: Math.round(origin.y + (p.y - display.bounds.y) * display.scaleFactor)
    }
  }

  private screenAt(x: number, y: number): { display: Display; origin: Point } {
    const off = ({ display, origin }: { display: Display; origin: Point }): number => {
      const [w, h] = [display.bounds.width * display.scaleFactor, display.bounds.height * display.scaleFactor]
      return Math.max(origin.x - x, x - origin.x - w, 0) + Math.max(origin.y - y, y - origin.y - h, 0)
    }
    return this.screens.reduce((best, one) => (off(one) < off(best) ? one : best))
  }

  private program(handle: number, pid: number): string {
    // Windows hands out the numbers of closed programs again. Not both at once.
    const key = `${handle}:${pid}`
    let name = this.programs.get(key)
    if (name === undefined) {
      if (this.programs.size > 400) this.programs.clear()
      this.programs.set(key, (name = win.programOf(pid)))
    }
    return name
  }
}
