import { boundsOf, distance, pathLength, visibleParts, type Point, type Rect, type Stroke } from '../../shared/geometry'
import { Rope } from '../../shared/rope'
import { knotPoint } from '../../shared/tether'
import type { Frame, Thing } from '../../shared/world'
import { CHALK, GOLD, Sparks, clipTo, drawChalk, drawRope, smooth } from './chalk'
import { bell, pluck, snip, wakeSound } from './sound'

/**
 * The see-through layer over one screen.
 *
 * Everything arrives in the coordinates of the whole desktop. `corner` is where
 * this screen begins in them.
 */
const circe = window.circe
const query = new URLSearchParams(location.search)
const corner: Point = { x: Number(query.get('x') ?? 0), y: Number(query.get('y') ?? 0) }
const element = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T

const canvas = element<HTMLCanvasElement>('chalk')
const ink = canvas.getContext('2d')!
const slate = element('slate')
const says = element('says')
const help = element('help')
const holder = element('things')

type Of<K extends Thing['kind']> = Extract<Thing, { kind: K }>
type Pinned = Of<'note'> | Of<'timer'>

let things: Thing[] = []
let frame: Frame = { windows: [] }
let places = new Map<string, { rect: Rect; order: number }>()
const ropes = new Map<string, Rope>()
const paths = new Map<string, { lines: Path2D[]; area: Rect }>()
const cards = new Map<string, { root: HTMLElement; thing: Pinned }>()
const sparks = new Sparks()

// ---- Picture ----------------------------------------------------------------

let drawnAt = 0
let queued = false

/** Asks for one more picture. Nothing is drawn while nothing changes. */
function repaint(): void {
  if (queued) return
  queued = true
  requestAnimationFrame(paint)
}

function paint(now: number): void {
  queued = false
  const seconds = Math.min(0.05, (now - drawnAt) / 1000)
  drawnAt = now
  const sharp = window.devicePixelRatio
  const [width, height] = [Math.round(innerWidth * sharp), Math.round(innerHeight * sharp)]
  if (canvas.width !== width || canvas.height !== height) [canvas.width, canvas.height] = [width, height]
  ink.setTransform(1, 0, 0, 1, 0, 0)
  ink.clearRect(0, 0, width, height)
  ink.setTransform(sharp, 0, 0, sharp, -corner.x * sharp, -corner.y * sharp)

  let moving = false
  for (const one of things) {
    if (one.kind === 'ink') paintInk(one)
    if (one.kind === 'rope' && paintRope(one, seconds)) moving = true
  }
  for (const path of drawn) drawChalk(ink, smooth(path), GOLD)
  if (current) drawChalk(ink, smooth(current), GOLD)
  if (sparks.any) sparks.draw(ink, seconds)
  if (moving || sparks.any) repaint()
}

const whole = (): Rect => ({ ...corner, width: innerWidth, height: innerHeight })
const inFrontOf = (order: number): Rect[] => frame.windows.slice(0, order).map((one) => one.rect)

/**
 * Where something stuck to a window is, and the windows in front of it.
 *
 * It may hang over the edge of its own window. Only other windows hide it.
 */
function lies(window: string | null, home: string | null): { from: Point; covers: Rect[] } | null {
  if (window === null) return home === null ? { from: { x: 0, y: 0 }, covers: inFrontOf(Infinity) } : null
  const place = places.get(window)
  return place ? { from: place.rect, covers: inFrontOf(place.order) } : null
}

function paintInk(one: Of<'ink'>): void {
  const where = lies(one.window, one.home)
  if (!where) return
  let mine = paths.get(one.id)
  if (!mine) paths.set(one.id, (mine = { lines: one.strokes.map(smooth), area: boundsOf(one.strokes.flat()) }))
  const [x, y] = [where.from.x + one.at.x, where.from.y + one.at.y]
  const { area } = mine
  ink.save()
  clipTo(ink, visibleParts({ x: x + area.x - 6, y: y + area.y - 6, width: area.width + 12, height: area.height + 12 }, where.covers))
  ink.translate(x, y)
  for (const path of mine.lines) drawChalk(ink, path, CHALK)
  ink.restore()
}

/** Draws a rope, and says whether it is still swinging. */
function paintRope(one: Of<'rope'>, seconds: number): boolean {
  const [a, b] = [places.get(one.a.window), places.get(one.b.window)]
  if (!a || !b) return false
  const [from, to] = [knotPoint(one.a, a.rect), knotPoint(one.b, b.rect)]
  let rope = ropes.get(one.id)
  if (!rope) {
    ropes.set(one.id, (rope = new Rope(from, to, one.length)))
    rope.pluck(-30)
  }
  rope.step(from, to, seconds)
  ink.save()
  // Hidden by whatever lies on top of both windows it holds.
  clipTo(ink, visibleParts(whole(), inFrontOf(Math.min(a.order, b.order))))
  drawRope(ink, rope.points)
  ink.restore()
  return !rope.still
}

// ---- Notes and timers -------------------------------------------------------

const HAND_TREMBLE = 4

function make(html: string): HTMLElement {
  const template = document.createElement('template')
  template.innerHTML = html
  return template.content.firstElementChild as HTMLElement
}

function addCard(thing: Pinned): { root: HTMLElement; thing: Pinned } {
  const root =
    thing.kind === 'note'
      ? make('<div class="note new"><div><textarea spellcheck="false" placeholder="Write here" aria-label="Note"></textarea><button class="off" aria-label="Throw this note away">×</button></div></div>')
      : make('<div class="timer new"><svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="44"/><circle class="left" cx="50" cy="50" r="44" pathLength="100"/><text x="50" y="52"></text></svg><button class="off" aria-label="Stop this timer">×</button></div>')
  root.addEventListener('animationend', () => root.classList.remove('new'))
  const { id } = thing
  root.querySelector('.off')!.addEventListener('click', () => circe.remove(id))
  const paper = root.querySelector('textarea')
  if (paper && thing.kind === 'note') {
    paper.value = thing.text
    paper.addEventListener('pointerdown', () => circe.editing(true))
    paper.addEventListener('input', () => circe.write(id, paper.value))
    paper.addEventListener('blur', () => circe.editing(false))
    paper.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') paper.blur()
    })
    if (thing.text === '' && fresh) {
      circe.editing(true)
      setTimeout(() => paper.focus(), 60)
    }
  }
  root.addEventListener('pointerdown', (event) => {
    if (event.target instanceof HTMLTextAreaElement || event.target instanceof HTMLButtonElement) return
    let [last, far] = [{ x: event.screenX, y: event.screenY }, 0]
    root.setPointerCapture(event.pointerId)
    const drag = new AbortController()
    const move = (to: PointerEvent): void => {
      const by = { x: to.screenX - last.x, y: to.screenY - last.y }
      far += Math.hypot(by.x, by.y)
      last = { x: to.screenX, y: to.screenY }
      circe.shift(id, by)
    }
    const up = (): void => {
      drag.abort()
      const now = cards.get(id)?.thing
      if (far < HAND_TREMBLE && now?.kind === 'timer' && now.rang) circe.remove(id)
    }
    root.addEventListener('pointermove', move, { signal: drag.signal })
    root.addEventListener('pointerup', up, { signal: drag.signal })
    root.addEventListener('pointercancel', () => drag.abort(), { signal: drag.signal })
  })
  holder.append(root)
  const card = { root, thing }
  cards.set(id, card)
  return card
}

function placeCards(): void {
  for (const { root, thing } of cards.values()) {
    if (thing.kind === 'timer') {
      const { centre: c, radius: r } = thing
      root.style.cssText = `left:${c.x - r - corner.x}px;top:${c.y - r - corner.y}px;width:${r * 2}px;height:${r * 2}px`
      continue
    }
    const where = lies(thing.window, thing.home)
    if (!where && !root.hidden && root.contains(document.activeElement)) (document.activeElement as HTMLElement).blur()
    root.hidden = !where
    if (!where) continue
    const [x, y] = [where.from.x + thing.at.x, where.from.y + thing.at.y]
    const seen = visibleParts({ x: x - 24, y: y - 24, width: thing.width + 48, height: thing.height + 48 }, where.covers)
    const shape = seen.map((r) => `M${r.x - x} ${r.y - y}h${r.width}v${r.height}h${-r.width}z`).join('')
    root.style.cssText = `left:${x - corner.x}px;top:${y - corner.y}px;width:${thing.width}px;height:${thing.height}px;clip-path:path('${shape || 'M0 0'}')`
  }
}

function tellTime(): void {
  for (const { root, thing } of cards.values()) {
    if (thing.kind !== 'timer') continue
    const left = Math.max(0, thing.endsAt - Date.now())
    const seconds = Math.ceil(left / 1000)
    root.querySelector('text')!.textContent = thing.rang ? 'Done' : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
    root.querySelector<SVGElement>('.left')!.style.strokeDasharray = `${(left / (thing.minutes * 60_000)) * 100} 200`
    if (thing.rang && !root.classList.contains('rang')) {
      root.classList.add('rang')
    }
  }
}
setInterval(tellTime, 250)

circe.onThings((next) => {
  things = next
  const ids = new Set(next.map((one) => one.id))
  for (const map of [ropes, paths]) for (const id of map.keys()) if (!ids.has(id)) map.delete(id)
  for (const [id, { root }] of cards) {
    if (ids.has(id)) continue
    // A note that goes while it is written in would keep the keyboard for ever.
    if (root.contains(document.activeElement)) circe.editing(false)
    root.remove()
    cards.delete(id)
  }
  for (const one of next) {
    if (one.kind !== 'note' && one.kind !== 'timer') continue
    const card = cards.get(one.id) ?? addCard(one)
    card.thing = one
  }
  fresh = false
  placeCards()
  tellTime()
  repaint()
})

circe.onFrame((next) => {
  frame = next
  places = new Map(next.windows.map((one, order) => [one.id, { rect: one.rect, order }]))
  placeCards()
  if (things.length > 0) repaint()
})

// Clicks go straight through this layer, except where there is something to click.
let over = false
addEventListener('mousemove', (event) => {
  if (!slate.hidden) return
  const now = event.buttons > 0 ? over : document.elementFromPoint(event.clientX, event.clientY)?.closest('.note, .timer') != null
  if (now !== over) circe.hover((over = now))
})

// ---- Drawing ----------------------------------------------------------------

let drawn: Stroke[] = []
let current: Stroke | null = null
let waiting: number | undefined
/** Goes up with every stroke, so an answer about an older drawing is ignored. */
let turn = 0
/** The note that appears next was drawn just now, and wants to be written in. */
let fresh = false

const at = (event: PointerEvent): Point => ({ x: event.clientX + corner.x, y: event.clientY + corner.y })

function say(text: string, near: Point | null, wait = 0): void {
  says.hidden = false
  says.querySelector('span')!.textContent = text
  const { width, height } = says.getBoundingClientRect()
  const spot = near ? { x: near.x - corner.x + 18, y: near.y - corner.y + 18 } : { x: (innerWidth - width) / 2, y: innerHeight - 130 }
  says.style.left = `${Math.max(8, Math.min(innerWidth - width - 8, spot.x))}px`
  says.style.top = `${Math.max(8, Math.min(innerHeight - height - 8, spot.y))}px`
  says.querySelector('i')!.getAnimations().forEach((one) => one.cancel())
  if (wait > 0) says.querySelector('i')!.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], wait)
}

let quiet: number | undefined
function sayBriefly(text: string, near: Point | null): void {
  say(text, near)
  clearTimeout(quiet)
  quiet = window.setTimeout(() => (says.hidden = true), 2600)
}

function forget(): void {
  turn++
  clearTimeout(waiting)
  drawn = []
  current = null
  says.hidden = true
  circe.pending(false)
  repaint()
}

async function finishStroke(): Promise<void> {
  if (!current) return
  drawn.push(current)
  current = null
  // A click is not a drawing.
  if (drawn.every((stroke) => pathLength(stroke) < 4)) return forget()
  const mine = ++turn
  const last = drawn[drawn.length - 1]!
  const near = last[last.length - 1]!
  const reading = await circe.read(drawn).catch(() => null)
  if (mine !== turn) return
  // Left waiting, it would keep Esc from every other program.
  if (!reading) return forget()
  const { says: text, wait, spell } = reading
  clearTimeout(quiet)
  // Half a number cannot be read yet, which is no reason to complain.
  if (spell) say(text, near, wait)
  else says.hidden = true
  waiting = window.setTimeout(() => void carryOut(near), wait)
}

async function carryOut(near: Point): Promise<void> {
  const strokes = drawn
  forget()
  fresh = true
  const { spell, says: text } = await circe.cast(strokes).catch(() => ({ spell: null, says: 'That did not work' }))
  if (spell === 'note') circe.stop()
  else fresh = false
  if (spell === null) return sayBriefly(text, near)
  if (spell !== 'ink') sparks.along(strokes)
  if (spell === 'tie') pluck()
  if (spell === 'cut' || spell === 'close') snip()
  repaint()
}

slate.addEventListener('pointerdown', (event) => {
  if (event.button === 2) return drawn.length > 0 ? forget() : circe.stop()
  if (event.button !== 0) return
  slate.setPointerCapture(event.pointerId)
  clearTimeout(waiting)
  turn++
  help.hidden = true
  says.hidden = true
  current = [at(event)]
  // From the first touch, so that Esc can take back half a line as well.
  circe.pending(true)
})
slate.addEventListener('pointermove', (event) => {
  if (!current) return
  // Every place the mouse has been, and not only one for each picture.
  for (const one of event.getCoalescedEvents?.() ?? [event]) {
    const p = at(one)
    if (distance(p, current[current.length - 1]!) >= 1.5) current.push(p)
  }
  repaint()
})
const lift = (): void => {
  void finishStroke()
  if (!wanted) slate.hidden = true
}
slate.addEventListener('pointerup', lift)
slate.addEventListener('pointercancel', lift)

/** Whether drawing is on. The slate stays a moment longer if a stroke is not done. */
let wanted = false
circe.onDrawing((is, hotkey) => {
  wanted = is
  over = false
  // While drawing, a timer is something to draw on and not something to drag.
  holder.style.pointerEvents = is ? 'none' : ''
  if (is) {
    slate.hidden = false
    help.hidden = drawn.length > 0
    help.querySelector('p')!.textContent = `Draw one of these anywhere. ${hotkey} or Esc stops, and Esc also takes back a drawing.`
  } else {
    help.hidden = true
    if (current) lift()
    slate.hidden = true
  }
})
circe.onCancel(forget)
circe.onRing(bell)
circe.onSay((text) => sayBriefly(text, null))
addEventListener('contextmenu', (event) => event.preventDefault())
addEventListener('resize', repaint)

const window_ = (x: number, y: number, w = 20, h = 15): string => `<rect class="window" x="${x}" y="${y}" width="${w}" height="${h}" rx="2"/>`
const SPELLS: [string, string][] = [
  [`${window_(2, 4)}${window_(34, 18)}<path d="M14 12C22 26 32 28 42 26"/>`, 'Tie two windows'],
  [`${window_(12, 4, 32, 28)}<path d="M21 11 35 25M35 11 21 25"/>`, 'Close a window'],
  [`${window_(4, 6, 24, 24)}<path d="M16 18H50M42 11 50 18 42 25"/>`, 'Throw a window'],
  ['<circle cx="28" cy="19" r="16"/><path d="M33 12H25L24 19C32 16 35 26 24 27"/>', 'Five-minute timer'],
  ['<path class="window" d="M16 15H40M16 22H34"/><ellipse cx="28" cy="19" rx="25" ry="15"/>', 'Copy the words'],
  ['<rect x="12" y="5" width="32" height="27"/>', 'Stick a note'],
  ['<path d="M8 26 20 8 22 28 34 8 36 28 48 10"/>', 'Rub out']
]
help.innerHTML = SPELLS.map(([picture, words]) => `<div><svg viewBox="0 0 56 38">${picture}</svg>${words}</div>`).join('') + '<p></p>'

circe.ready()
setTimeout(wakeSound, 300)
