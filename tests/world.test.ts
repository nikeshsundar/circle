import { beforeEach, describe, expect, it } from 'vitest'
import digits from './digits.json'
import { Hand, dice } from './hand'
import { distance, visibleParts, type Point, type Stroke } from '../src/shared/geometry'
import { PretendDesktop } from '../src/shared/pretend'
import { Rope, hangingRope } from '../src/shared/rope'
import { asStrokes } from '../src/shared/bridge'
import { lastKey, notesFrom, settingsFrom } from '../src/shared/keep'
import { shortName, wayOf } from '../src/shared/spells'
import { knotPoint } from '../src/shared/tether'
import { World, type Note, type Thing } from '../src/shared/world'

let desktop: PretendDesktop
let world: World
let hand: Hand
let now = 0
let rang: number[] = []
let saved: Note[] = []

const only = <K extends Thing['kind']>(kind: K): Extract<Thing, { kind: K }> =>
  world.all().find((one) => one.kind === kind) as Extract<Thing, { kind: K }>
const run = (ms: number, each: () => void = () => {}): void => {
  for (const end = now + ms; now < end; ) {
    now += 16
    each()
    world.tick(now)
  }
}
const number = (value: number, at: Point): Stroke[] => {
  const one = digits.find((d) => d.digit === value && d.read === value)!
  const xs = one.strokes.flat().map((p) => p[0]!)
  const ys = one.strokes.flat().map((p) => p[1]!)
  const [left, top] = [Math.min(...xs), Math.min(...ys)]
  const scale = 50 / Math.max(Math.max(...ys) - top, Math.max(...xs) - left)
  return one.strokes.map((s) => s.map(([x, y]) => ({ x: at.x + (x! - left) * scale - 18, y: at.y + (y! - top) * scale - 25 })))
}

beforeEach(() => {
  now = 0
  rang = []
  saved = []
  hand = new Hand(dice(5))
  desktop = new PretendDesktop()
  desktop.open('b', 'Budget - Excel', 'excel.exe', { x: 800, y: 150, width: 500, height: 400 })
  desktop.open('a', 'letter.txt - Notepad', 'notepad.exe', { x: 100, y: 100, width: 500, height: 400 })
  world = new World(desktop, { rang: (timer) => rang.push(timer.minutes), saved: (notes) => (saved = structuredClone(notes)) })
})

describe('a rope', () => {
  const tie = (): void => {
    expect(world.cast([hand.line({ x: 500, y: 300 }, { x: 900, y: 320 })], now)).toMatchObject({ spell: 'tie', says: 'Tie Notepad to Excel' })
  }
  const gap = (): number => {
    const rope = only('rope')
    return distance(knotPoint(rope.a, desktop.rectOf('a')!), knotPoint(rope.b, desktop.rectOf('b')!))
  }

  it('leaves both windows alone until it is tight', () => {
    tie()
    run(500, () => desktop.move('a', { x: desktop.rectOf('a')!.x - 1, y: 100 }))
    expect(desktop.rectOf('b')).toMatchObject({ x: 800, y: 150 })
  })

  it('pulls one window after the other', () => {
    tie()
    run(1500, () => desktop.move('a', { x: 100, y: desktop.rectOf('a')!.y + 8 }))
    run(400)
    expect(desktop.rectOf('b')!.y).toBeGreaterThan(400)
    expect(gap()).toBeLessThan(only('rope').length + 2)
  })

  it('never pulls on the window in the hand', () => {
    tie()
    const path: Point[] = []
    run(1000, () => {
      const to = { x: 100 - path.length * 6, y: 100 }
      desktop.move('a', to)
      path.push(to)
    })
    run(500)
    expect(desktop.rectOf('a')).toMatchObject(path[path.length - 1]!)
  })

  it('works from the other end as well, once that is the one being dragged', () => {
    tie()
    run(600, () => desktop.move('a', { x: desktop.rectOf('a')!.x - 8, y: 100 }))
    run(600)
    run(900, () => desktop.move('b', { x: desktop.rectOf('b')!.x + 10, y: 150 }))
    run(400)
    const held = desktop.rectOf('b')!.x
    expect(gap()).toBeLessThan(only('rope').length + 2)
    run(400)
    expect(desktop.rectOf('b')!.x).toBe(held)
  })

  it('pulls a whole row along', () => {
    desktop.open('c', 'Song - Player', 'player.exe', { x: 900, y: 600, width: 300, height: 200 })
    tie()
    expect(world.cast([hand.line({ x: 1000, y: 450 }, { x: 1000, y: 680 })], now).spell).toBe('tie')
    run(2500, () => desktop.move('a', { x: 100, y: desktop.rectOf('a')!.y - 6 }))
    expect(desktop.rectOf('b')!.y).toBeLessThan(100)
    expect(desktop.rectOf('c')!.y).toBeLessThan(500)
  })

  it('does not drag a window that fills the screen', () => {
    tie()
    desktop.filled.add('b')
    run(1500, () => desktop.move('a', { x: desktop.rectOf('a')!.x - 8, y: 100 }))
    expect(desktop.rectOf('b')).toMatchObject({ x: 800, y: 150 })
  })

  it('comes apart with one slash', () => {
    tie()
    const cut = [hand.line({ x: 700, y: 270 }, { x: 710, y: 520 })]
    expect(world.read(cut)).toMatchObject({ says: 'Cut the rope' })
    expect(world.all()).toHaveLength(1)
    world.cast(cut, now)
    expect(world.all()).toHaveLength(0)
  })

  it('goes when a window it holds is closed, but not when one is minimised', () => {
    tie()
    desktop.minimise('b')
    run(500)
    expect(world.all()).toHaveLength(1)
    desktop.close('b')
    run(500)
    expect(world.all()).toHaveLength(0)
  })

  it('hangs at its own length, and comes to rest', () => {
    const [a, b] = [{ x: 0, y: 0 }, { x: 300, y: 60 }]
    const length = 420
    const measure = (points: Point[]): number => points.slice(1).reduce((sum, p, i) => sum + distance(p, points[i]!), 0)
    expect(measure(hangingRope(a, b, length))).toBeGreaterThan(length * 0.93)
    expect(measure(hangingRope(a, b, length))).toBeLessThan(length * 1.07)
    const rope = new Rope(a, b, length)
    rope.pluck(40)
    for (let i = 0; i < 1200 && !rope.still; i++) rope.step(a, b, 1 / 60)
    expect(rope.still).toBe(true)
    expect(measure(rope.points)).toBeLessThan(length * 1.05)
    // Where it is drawn is where a slash has to cross it.
    const guess = hangingRope(a, b, length)
    const off = Math.max(...rope.points.map((p) => Math.min(...guess.map((g) => distance(g, p)))))
    expect(off).toBeLessThan(25)
  })
})

describe('a cross', () => {
  it('closes the window under it, after time to think again', () => {
    const cross = hand.cross({ x: 350, y: 300 }, 260)
    const { says, wait } = world.read(cross)
    expect(says).toBe('Close Notepad. Esc keeps it')
    expect(wait).toBeGreaterThanOrEqual(1500)
    expect(desktop.log).toEqual([])
    world.cast(cross, now)
    expect(desktop.log).toEqual(['close a'])
  })

  it('takes the one in front when windows overlap', () => {
    desktop.open('top', 'On top', 'top.exe', { x: 200, y: 200, width: 300, height: 200 })
    world.cast(hand.cross({ x: 350, y: 300 }, 180), now)
    expect(desktop.log).toEqual(['close top'])
  })

  it('is only chalk on the desktop, and as small as a letter', () => {
    expect(world.read(hand.cross({ x: 700, y: 700 }, 200)).spell?.kind).toBe('ink')
    expect(world.read(hand.cross({ x: 350, y: 300 }, 58)).spell?.kind).toBe('ink')
  })

  it('says so when Windows refuses', () => {
    desktop.stubborn.add('a')
    expect(world.cast(hand.cross({ x: 350, y: 300 }, 260), now)).toMatchObject({ spell: null, says: expect.stringContaining('will not let me') })
  })
})

describe('an arrow', () => {
  it('sends a window to that half of the screen', () => {
    expect(world.cast(hand.arrow({ x: 300, y: 300 }, { x: 560, y: 300 }, 2), now).says).toBe('Send Notepad to the right half')
    run(150)
    const midway = desktop.rectOf('a')!
    expect(midway.x).toBeGreaterThan(100)
    expect(midway.x).toBeLessThan(800)
    run(400)
    expect(desktop.rectOf('a')).toEqual({ x: 800, y: 0, width: 800, height: 900 })
  })

  it('knows corners, up and down', () => {
    world.cast(hand.arrow({ x: 300, y: 300 }, { x: 480, y: 480 }, 3), now)
    run(500)
    expect(desktop.rectOf('a')).toEqual({ x: 800, y: 450, width: 800, height: 450 })
    world.cast(hand.arrow({ x: 1000, y: 400 }, { x: 1000, y: 200 }, 2), now)
    expect(desktop.log).toContain('fill b')
    expect(wayOf({ x: 0, y: 0 }, { x: 0, y: 9 })).toBe('down')
    expect(wayOf({ x: 0, y: 0 }, { x: -9, y: 1 })).toBe('left')
  })
})

describe('a circle', () => {
  it('with a number in it is a timer for that long', () => {
    expect(world.cast([hand.circle({ x: 700, y: 700 }, 80), ...number(5, { x: 700, y: 700 })], now)).toEqual({ spell: 'timer', says: '5 minutes' })
    run(200)
    const timer = only('timer')
    now = timer.endsAt - 100
    world.tick(now)
    expect(rang).toEqual([])
    run(300)
    expect(rang).toEqual([5])
    run(300)
    expect(rang).toEqual([5])
  })

  it('with nothing in it is for reading what is there', () => {
    expect(world.cast([hand.circle({ x: 300, y: 300 }, 120, 60)], now)).toMatchObject({ spell: 'read', read: { width: expect.any(Number) } })
    expect(world.all()).toHaveLength(0)
  })

  it('with a zero in it is not a timer', () => {
    expect(world.read([hand.circle({ x: 700, y: 700 }, 80), ...number(0, { x: 700, y: 700 })])).toMatchObject({ spell: null })
  })
})

describe('a note', () => {
  const write = (text: string): Note => {
    expect(world.cast([hand.box(150, 150, 220, 140)], now).says).toBe('A note on Notepad')
    world.write(only('note').id, text)
    return only('note')
  }

  it('stays where it was put on its window', () => {
    const note = write('call Priya')
    const at = { ...note.at }
    desktop.move('a', { x: 400, y: 300 })
    run(100)
    expect(only('note')).toMatchObject({ window: 'a', at })
    expect(world.frame().windows.find((one) => one.id === 'a')!.rect).toMatchObject({ x: 400, y: 300 })
  })

  it('is there again when the same document is opened another day', () => {
    write('call Priya')
    expect(saved).toHaveLength(1)
    const later = new World(desktop)
    desktop.close('a')
    later.remember(saved)
    later.tick(1000)
    expect(later.all()[0]).toMatchObject({ window: null })
    desktop.open('new', '*letter.txt - Notepad', 'notepad.exe', { x: 0, y: 0, width: 400, height: 300 })
    later.tick(2000)
    expect(later.all()[0]).toMatchObject({ window: 'new', text: 'call Priya' })
  })

  it('keeps to its own tab in a browser', () => {
    desktop.open('web', 'Inbox (3) - Google Chrome', 'chrome.exe', { x: 0, y: 0, width: 700, height: 700 })
    world.cast([hand.box(150, 150, 220, 140)], now)
    world.write(only('note').id, 'reply')
    desktop.find('web')!.title = 'News - Google Chrome'
    run(300)
    expect(only('note').window).toBeNull()
    desktop.find('web')!.title = 'Inbox (3) - Google Chrome'
    run(300)
    expect(only('note').window).toBe('web')
  })

  it('follows a document that is saved under another name', () => {
    world.cast([hand.box(850, 200, 220, 140)], now)
    world.write(only('note').id, 'call Priya')
    desktop.find('b')!.title = 'Budget 2027 - Excel'
    run(300)
    expect(only('note')).toMatchObject({ window: 'b', home: 'excel.exe|Budget 2027 - Excel' })
  })

  it('is not rubbed out with everything else while its document is closed', () => {
    write('call Priya')
    const later = new World(desktop)
    desktop.close('a')
    later.remember(saved)
    later.tick(1000)
    later.cast([hand.box(850, 200, 200, 120)], 1000)
    later.clear()
    expect(later.all()).toMatchObject([{ text: 'call Priya' }])
  })

  it('is not saved while it is empty, and is forgotten once rubbed out', () => {
    write('')
    expect(saved).toEqual([])
    world.write(only('note').id, 'x')
    expect(saved).toHaveLength(1)
    expect(world.cast([hand.scribble(160, 170, 180, 90)], now).spell).toBe('rub')
    expect(world.all()).toHaveLength(0)
    expect(saved).toEqual([])
  })
})

describe('chalk', () => {
  it('sticks to the window it was drawn on, and goes with it', () => {
    const wave = Array.from({ length: 40 }, (_, i) => ({ x: 200 + i * 6, y: 300 + 40 * Math.sin(i / 3) }))
    expect(world.cast([wave], now).spell).toBe('ink')
    expect(only('ink')).toMatchObject({ window: 'a' })
    expect(only('ink').strokes[0]![0]).toEqual({ x: 100, y: 200 })
    desktop.close('a')
    run(300)
    expect(world.all()).toHaveLength(0)
  })

  it('costs nothing once it is all gone', () => {
    expect(world.busy()).toBe(false)
    world.cast([hand.box(150, 150, 220, 140)], now)
    expect(world.busy()).toBe(true)
    world.clear()
    expect(world.busy()).toBe(false)
  })
})

describe('what comes from outside', () => {
  it('is only taken when it makes sense', () => {
    expect(settingsFrom('{"hotkey":"Alt+F2"}').hotkey).toBe('Alt+F2')
    for (const bad of ['', '{', 'null', '{"hotkey":5}', '{"hotkey":""}']) expect(settingsFrom(bad).hotkey).toBe('Control+Alt+Z')
    expect(notesFrom('oops')).toEqual([])
    expect(notesFrom('[null, {"text":"x"}, {"text":"y","width":9,"height":9,"at":{"x":1,"y":2}}]')).toMatchObject([{ text: 'y', home: null }])
    expect(asStrokes([[{ x: 1, y: 2 }, { x: 'a', y: 2 }, null], 'no', []])).toEqual([[{ x: 1, y: 2 }]])
    expect(asStrokes('no')).toEqual([])
  })

  it('names the key to watch', () => {
    expect([lastKey('Control+Alt+Z'), lastKey('Alt+F2'), lastKey('Alt+Space'), lastKey('MediaPlayPause')]).toEqual([0x5a, 0x71, 0x20, null])
  })
})

describe('small things', () => {
  it('calls windows what people call them', () => {
    expect(shortName({ title: 'letter.txt - Notepad', app: 'notepad.exe' })).toBe('Notepad')
    expect(shortName({ title: 'Settings', app: 'x.exe' })).toBe('Settings')
    expect(shortName({ title: '', app: 'spotify.exe' })).toBe('spotify')
  })

  it('knows what is left to see of something behind other windows', () => {
    const whole = { x: 0, y: 0, width: 100, height: 100 }
    const area = (covers: Parameters<typeof visibleParts>[1]): number => visibleParts(whole, covers).reduce((sum, r) => sum + r.width * r.height, 0)
    expect(area([])).toBe(10000)
    expect(area([{ x: 50, y: 50, width: 100, height: 100 }])).toBe(7500)
    expect(area([{ x: 50, y: 50, width: 100, height: 100 }, { x: 0, y: 50, width: 60, height: 10 }])).toBe(7000)
    expect(area([{ x: -5, y: -5, width: 200, height: 200 }])).toBe(0)
  })
})
