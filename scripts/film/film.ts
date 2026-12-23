import digits from '../../tests/digits.json'
import type { Bridge } from '../../src/shared/bridge'
import type { Point, Rect, Stroke } from '../../src/shared/geometry'
import { PretendDesktop } from '../../src/shared/pretend'
import { World, type Frame, type Thing } from '../../src/shared/world'

/**
 * The film in the README.
 *
 * Everything drawn, and everything that comes of it, is Circe itself: the same
 * drawing layer, the same reading of shapes, the same ropes. Made up are the
 * windows underneath, the hand, and where the copied words come from - in the
 * app Windows reads them off the screen.
 *
 * The clock is made up too. A picture is taken only when everything for it is
 * ready, so the film is smooth however slow the computer is.
 */

// ---- A clock that only moves when it is told to -------------------------------

let now = 1_000_000
let count = 0
const timers = new Map<number, { at: number; every: number; call: () => void }>()
let frames: FrameRequestCallback[] = []
const wait = (call: () => void, ms = 0, every = 0): number => {
  timers.set(++count, { at: now + ms, every, call })
  return count
}
const realTimeout = window.setTimeout.bind(window)
Object.assign(window, {
  setTimeout: (call: () => void, ms?: number) => wait(call, ms),
  setInterval: (call: () => void, ms = 0) => wait(call, ms, Math.max(1, ms)),
  clearTimeout: (id: number) => timers.delete(id),
  clearInterval: (id: number) => timers.delete(id),
  requestAnimationFrame: (call: FrameRequestCallback) => frames.push(call)
})
Date.now = () => now
performance.now = () => now
// A made-up hand has no real pointer to hold on to.
Element.prototype.setPointerCapture = () => {}

const began = new WeakMap<Animation, number>()

async function step(ms: number): Promise<void> {
  now += ms
  for (const [id, one] of [...timers]) {
    if (one.at > now || !timers.has(id)) continue
    if (one.every > 0) one.at += one.every
    else timers.delete(id)
    one.call()
  }
  const due = frames
  frames = []
  for (const call of due) call(now)
  // Answers from the app are promises. Let them arrive.
  await new Promise((done) => realTimeout(done, 0))
  for (const one of document.getAnimations()) {
    if (!began.has(one)) began.set(one, now)
    one.pause()
    one.currentTime = now - began.get(one)!
  }
}

// ---- The made-up desktop ------------------------------------------------------

const desktop = new PretendDesktop({ x: 0, y: 0, width: 1000, height: 625 })
const holder = document.getElementById('desktop')!
const windows = new Map<string, HTMLElement>()

function open(id: string, title: string, app: string, rect: Rect, inside: string): void {
  desktop.open(id, title, app, rect)
  const element = document.createElement('section')
  element.className = `window ${id}`
  element.innerHTML = `<header>${title}</header><main>${inside}</main>`
  holder.append(element)
  windows.set(id, element)
}

open(
  'web',
  'Flights to Goa - Browser',
  'browser.exe',
  { x: 560, y: 84, width: 390, height: 300 },
  ['IN 204|06:40|₹3,120', 'SG 118|09:15|₹3,480', 'QP 551|17:30|₹2,990']
    .map((one) => one.split('|'))
    .map(([name, time, price]) => `<div class="fare"><span><b>${time}</b><br><small>${name}</small></span><b>${price}</b></div>`)
    .join('')
)
open(
  'letter',
  'trip.txt - Notepad',
  'notepad.exe',
  { x: 64, y: 118, width: 372, height: 262 },
  '<div>Trip with Priya</div><div><span data-words>Booking number 48213</span></div><div>Hotel by the beach</div><div>Bring the big towels</div>'
)
open('ad', 'You won! - Pop-up', 'popup.exe', { x: 330, y: 292, width: 270, height: 190 }, 'CONGRATULATIONS!<br>You are visitor 1,000,000')

function showWindows(): void {
  for (const [id, element] of windows) {
    const place = desktop.shown.findIndex((one) => one.id === id)
    if (place < 0) {
      element.remove()
      windows.delete(id)
      continue
    }
    const { x, y, width, height } = desktop.shown[place]!.rect
    element.style.cssText = `left:${x}px;top:${y}px;width:${width}px;height:${height}px;z-index:${50 - place}`
  }
}

// ---- What the main process does in the app --------------------------------------

const world = new World(desktop)
let on: { [K in 'things' | 'frame' | 'drawing' | 'say']?: (...args: never[]) => void } = {}
let version = -1

function wordsIn(rect: Rect): string {
  return [...document.querySelectorAll('[data-words]')]
    .filter((one) => {
      const r = one.getBoundingClientRect()
      return r.left > rect.x - 8 && r.right < rect.x + rect.width + 8 && r.top > rect.y - 8 && r.bottom < rect.y + rect.height + 8
    })
    .map((one) => one.textContent)
    .join(' ')
}

const draw = (is: boolean): void => {
  document.getElementById('keys')!.hidden = !is
  ;(on.drawing as (is: boolean, key: string) => void)(is, 'Ctrl+Alt+Z')
}

const bridge: Bridge = {
  read: async (strokes) => world.read(strokes),
  cast: async (strokes) => {
    const { read, ...cast } = world.cast(strokes, now)
    if (read) wait(() => (on.say as (text: string) => void)(`Copied: ${wordsIn(read)}`), 500)
    tick()
    return cast
  },
  pending: () => {},
  hover: () => {},
  editing: () => {},
  write: (id, text) => world.write(id, text),
  shift: (id, by) => world.shift(id, by),
  remove: (id) => world.remove(id),
  stop: () => draw(false),
  ready: () => tick(),
  onDrawing: (call) => (on = { ...on, drawing: call as never }),
  onThings: (call) => (on = { ...on, things: call as never }),
  onFrame: (call) => (on = { ...on, frame: call as never }),
  onSay: (call) => (on = { ...on, say: call as never }),
  onCancel: () => {},
  onRing: () => {}
}
Object.assign(window, { circe: bridge })

function tick(): void {
  world.tick(now)
  showWindows()
  if (version !== world.version) {
    version = world.version
    ;(on.things as (things: Thing[]) => void)(structuredClone(world.all()) as Thing[])
  }
  ;(on.frame as (frame: Frame) => void)(world.frame())
}

// ---- The hand -------------------------------------------------------------------

const hand = document.getElementById('hand')!
let at: Point = { x: 500, y: 590 }
type Beat = () => boolean
const script: Beat[] = []

const place = (p: Point): void => {
  at = p
  hand.style.transform = `translate(${p.x - 4}px, ${p.y - 2}px)`
}

/** Pretends to be the mouse, with the one thing a made-up event is missing. */
function point(type: string, target: EventTarget): void {
  const about = { bubbles: true, clientX: at.x, clientY: at.y, screenX: at.x, screenY: at.y, pointerId: 1, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1 }
  target.dispatchEvent(new PointerEvent(type, { ...about, coalescedEvents: [new PointerEvent(type, about)] }))
}

/** Takes `ms` over something, given how far along it is from 0 to 1. */
function during(ms: number, act: (t: number) => void): void {
  let start = -1
  script.push(() => {
    if (start < 0) start = now
    const t = Math.min(1, (now - start) / ms)
    act(t)
    return t >= 1
  })
}
const once = (act: () => void): void => during(0, act)
const rest = (ms: number): void => during(ms, () => {})
const ease = (t: number): number => t * t * (3 - 2 * t)

function go(to: () => Point, ms = 420): void {
  let from = at
  during(ms, (t) => {
    if (t === 0) from = at
    const end = to()
    place({ x: from.x + (end.x - from.x) * ease(t), y: from.y + (end.y - from.y) * ease(t) })
  })
}

function stroke(path: () => Stroke, ms: number): void {
  let points: Stroke = []
  go(() => (points = path())[0]!, 380)
  const slate = document.getElementById('slate')!
  once(() => point('pointerdown', slate))
  let reached = 0
  during(ms, (t) => {
    const goal = Math.round(ease(t) * (points.length - 1))
    for (; reached < goal; reached++) {
      place(points[reached + 1]!)
      point('pointermove', slate)
    }
  })
  once(() => {
    reached = 0
    point('pointerup', slate)
  })
}

/** Points along a path, with the wobble of a hand. */
function by(...through: Point[]): Stroke {
  const out: Stroke = []
  for (let i = 1; i < through.length; i++) {
    const [a, b] = [through[i - 1]!, through[i]!]
    const steps = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 5)
    for (let s = 0; s < steps; s++) out.push({ x: a.x + ((b.x - a.x) * s) / steps, y: a.y + ((b.y - a.y) * s) / steps })
  }
  out.push(through[through.length - 1]!)
  return out.map((p, i) => ({ x: p.x + Math.sin(i / 7) * 1.6, y: p.y + Math.cos(i / 9) * 1.8 }))
}
const round = (c: Point, rx: number, ry: number): Stroke =>
  Array.from({ length: 70 }, (_, i) => {
    const [angle, r] = [-2.1 + (i / 69) * 6.6, 1 + 0.05 * Math.sin(i / 11)]
    return { x: c.x + rx * r * Math.cos(angle), y: c.y + ry * r * Math.sin(angle) }
  })

/** A five that somebody really wrote. */
function five(c: Point, tall: number): Stroke[] {
  const one = digits.find((d) => d.digit === 5 && d.read === 5)!
  const xs = one.strokes.flat().map((p) => p[0]!)
  const ys = one.strokes.flat().map((p) => p[1]!)
  const [left, top] = [Math.min(...xs), Math.min(...ys)]
  const scale = tall / (Math.max(...ys) - top)
  const wide = (Math.max(...xs) - left) * scale
  return one.strokes.map((s) => s.map(([x, y]) => ({ x: c.x - wide / 2 + (x! - left) * scale, y: c.y - tall / 2 + (y! - top) * scale })))
}

const rectOf = (id: string): Rect => desktop.rectOf(id)!
const inside = (id: string, x: number, y: number): Point => ({ x: rectOf(id).x + x, y: rectOf(id).y + y })

function drag(id: string, dx: number, dy: number, ms: number): void {
  go(() => inside(id, 200, 16))
  let from: Rect
  let grip: Point
  during(ms, (t) => {
    if (t === 0) [from, grip] = [rectOf(id), at]
    desktop.toFront(id)
    desktop.move(id, { x: from.x + dx * ease(t), y: from.y + dy * ease(t) })
    place({ x: grip.x + dx * ease(t), y: grip.y + dy * ease(t) })
  })
}

// ---- The story --------------------------------------------------------------------

const start = (): void => once(() => draw(true))
const stop = (): void => once(() => draw(false))

rest(400)
start()
rest(1200)
// A cross on the advertisement.
stroke(() => by(inside('ad', 66, 62), inside('ad', 206, 164)), 330)
stroke(() => by(inside('ad', 208, 58), inside('ad', 62, 168)), 330)
rest(1750)
// A rope between the other two.
stroke(() => by(inside('letter', 318, 176), inside('web', 48, 176)), 600)
rest(1100)
stop()
drag('letter', -30, 196, 1300)
rest(300)
drag('letter', 26, -190, 1000)
rest(250)
// A timer.
start()
rest(250)
stroke(() => round({ x: 500, y: 520 }, 50, 50), 620)
for (const [i] of five({ x: 0, y: 0 }, 1).entries()) stroke(() => five({ x: 500, y: 520 }, 46)[i]!, i === 0 ? 420 : 200)
rest(1250)
// The booking number.
stroke(() => {
  const r = document.querySelector('[data-words]')!.getBoundingClientRect()
  return round({ x: r.x + r.width / 2, y: r.y + r.height / 2 }, r.width / 2 + 24, 23)
}, 700)
rest(3000)
// A note.
stroke(() => {
  const { x, y } = inside('web', 196, 186)
  return by({ x, y }, { x: x + 176, y: y + 2 }, { x: x + 175, y: y + 104 }, { x: x + 1, y: y + 103 }, { x: x + 1, y: y + 2 })
}, 800)
rest(1000)
const words = 'this one! book before Friday'
during(1100, (t) => {
  const paper = document.querySelector<HTMLTextAreaElement>('.note textarea')!
  const next = words.slice(0, Math.round(words.length * t))
  if (paper.value === next) return
  paper.value = next
  paper.dispatchEvent(new Event('input', { bubbles: true }))
})
rest(400)
// The note goes where its window goes, and so does the letter.
start()
rest(200)
stroke(() => by(inside('web', 120, 62), inside('web', 250, 62)), 380)
stroke(() => by(inside('web', 222, 40), inside('web', 252, 62), inside('web', 220, 86)), 300)
rest(1700)
stop()
rest(900)

const STEP = 1000 / 60
const EVERY = 3

/** Moves on to the next picture. False when the film is over. */
async function next(): Promise<boolean> {
  for (let i = 0; i < EVERY; i++) {
    while (script.length > 0 && script[0]!()) script.shift()
    tick()
    await step(STEP)
  }
  return script.length > 0
}

place(at)
await import('../../src/renderer/src/main')
Object.assign(window, { next, filmReady: true })
