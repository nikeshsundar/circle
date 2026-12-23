import { beforeEach, describe, expect, it } from 'vitest'
import { Hand, dice } from './hand'
import { asStrokes } from '../src/shared/bridge'
import type { Point } from '../src/shared/geometry'
import { settingsFrom } from '../src/shared/keep'
import { PretendDesktop } from '../src/shared/pretend'
import { World, type Thing } from '../src/shared/world'

/** Things that went wrong once, or would have. */

let desktop: PretendDesktop
let world: World
let hand: Hand
let now = 0

const only = <K extends Thing['kind']>(kind: K): Extract<Thing, { kind: K }> =>
  world.all().find((one) => one.kind === kind) as Extract<Thing, { kind: K }>
const run = (ms: number, each: () => void = () => {}, step = 16): void => {
  for (const end = now + ms; now < end; ) {
    now += step
    each()
    world.tick(now)
  }
}
const tie = (): void => void expect(world.cast([hand.line({ x: 500, y: 300 }, { x: 900, y: 320 })], now).spell).toBe('tie')
const note = (text: string): void => {
  expect(world.cast([hand.box(150, 150, 220, 140)], now).spell).toBe('note')
  world.write(only('note').id, text)
}

beforeEach(() => {
  now = 0
  hand = new Hand(dice(5))
  desktop = new PretendDesktop()
  desktop.open('b', 'Budget - Excel', 'excel.exe', { x: 800, y: 150, width: 500, height: 400 })
  desktop.open('a', 'letter.txt - Notepad', 'notepad.exe', { x: 100, y: 100, width: 500, height: 400 })
  world = new World(desktop)
})

describe('what was said is what happens', () => {
  it('even when another window pops up under the cross in the meantime', () => {
    const cross = hand.cross({ x: 350, y: 300 }, 260)
    expect(world.read(cross).says).toContain('Close Notepad')
    desktop.open('popup', 'Unsaved work - Word', 'winword.exe', { x: 200, y: 200, width: 300, height: 250 })
    world.cast(cross, now)
    expect(desktop.log).toEqual(['close a'])
  })

  it('and nothing does when nothing was drawn', () => {
    expect(world.cast([], now).spell).toBeNull()
    expect(world.all()).toHaveLength(0)
  })
})

describe('what is hidden behind a window', () => {
  beforeEach(() => {
    tie()
    note('call Priya')
    desktop.open('film', 'Film - Player', 'player.exe', { x: 0, y: 0, width: 1600, height: 900 })
    run(300)
  })

  it('is not cut by a line drawn on the window in front', () => {
    expect(world.read([hand.line({ x: 700, y: 200 }, { x: 710, y: 560 })]).spell?.kind).toBe('ink')
  })

  it('is not rubbed out by a scribble on the window in front', () => {
    expect(world.read([hand.scribble(160, 170, 180, 90)]).spell?.kind).toBe('ink')
  })
})

describe('a tied window', () => {
  it('is never pulled back after one jump, whenever that comes', () => {
    // Win + arrow moves a window in one go, and it can fall between two looks.
    for (let wait = 0; wait < 14; wait++) {
      desktop.move('a', { x: 100, y: 100 })
      desktop.move('b', { x: 800, y: 150 })
      world.clear()
      tie()
      run(500, () => desktop.move('b', { x: desktop.rectOf('b')!.x + 2, y: 150 }), 50)
      run(400 + wait * 50, () => {}, 50)
      desktop.move('a', { x: 0, y: 480 })
      run(600, () => {}, 50)
      expect(desktop.rectOf('a'), `after ${wait} looks`).toMatchObject({ x: 0, y: 480 })
    }
  })

  it('is not pulled while its owner makes it bigger', () => {
    tie()
    run(400, () => desktop.move('b', { x: desktop.rectOf('b')!.x + 1, y: 150 }))
    run(400)
    run(800, () => (desktop.find('a')!.rect = { ...desktop.find('a')!.rect, height: desktop.find('a')!.rect.height + 12 }))
    expect(desktop.rectOf('a')).toMatchObject({ x: 100, y: 100 })
  })

  it('keeps its title bar where a hand can reach it', () => {
    world.cast([hand.line({ x: 590, y: 110 }, { x: 820, y: 530 })], now)
    run(300, () => desktop.move('a', { x: 100, y: 0 }))
    // Back and forth along the top, which draws the low end of the rope up.
    let steps = 0
    run(8000, () => desktop.move('a', { x: 500 + 700 * Math.sin(steps++ / 40), y: 0 }))
    expect(desktop.rectOf('b')!.y).toBeGreaterThanOrEqual(0)
  })
})

describe('a note belongs to', () => {
  const titled = (title: string, app: string): void => {
    desktop.open('web', title, app, { x: 0, y: 0, width: 700, height: 700 })
    note('reply')
  }

  it('its page, however many messages or tabs there are', () => {
    titled('Inbox (3) - Gmail - Google Chrome', 'chrome.exe')
    desktop.find('web')!.title = 'Inbox (12) - Gmail - Google Chrome'
    run(300)
    expect(only('note').window).toBe('web')
    world.clear()
    desktop.close('web')
    titled('News and 2 more pages - Personal - Microsoft Edge', 'msedge.exe')
    desktop.find('web')!.title = 'News and 3 more pages - Personal - Microsoft Edge'
    run(300)
    expect(only('note').window).toBe('web')
    desktop.find('web')!.title = 'News - Personal - Microsoft Edge'
    run(300)
    expect(only('note').window).toBe('web')
  })

  it('its file, in a Notepad with several tabs', () => {
    note('call Priya')
    desktop.find('a')!.title = 'todo.txt - Notepad'
    run(300)
    expect(only('note')).toMatchObject({ window: null, home: 'notepad.exe|letter.txt - Notepad' })
    desktop.find('a')!.title = '*letter.txt - Notepad'
    run(300)
    expect(only('note').window).toBe('a')
  })

  it('a file that has no name yet, while it is being written', () => {
    desktop.find('a')!.title = 'Untitled - Notepad'
    note('call Priya')
    desktop.find('a')!.title = '*Dear Sir - Notepad'
    run(300)
    expect(only('note').window).toBe('a')
  })
})

describe('leftovers', () => {
  it('chalk on a page goes when its browser is closed on another tab', () => {
    desktop.open('web', 'News - Google Chrome', 'chrome.exe', { x: 0, y: 0, width: 700, height: 700 })
    world.cast([Array.from({ length: 40 }, (_, i) => ({ x: 200 + i * 6, y: 300 + 40 * Math.sin(i / 3) }))], now)
    desktop.find('web')!.title = 'Mail - Google Chrome'
    run(300)
    expect(world.all()).toHaveLength(1)
    desktop.close('web')
    run(300)
    expect(world.busy()).toBe(false)
  })

  it('a small box still makes a note there is room to write on', () => {
    world.cast([hand.box(200, 200, 60, 50)], now)
    expect(only('note').width).toBeGreaterThanOrEqual(140)
    expect(only('note').height).toBeGreaterThanOrEqual(90)
  })
})

describe('a long drawing', () => {
  const long = (points: number): Point[] => Array.from({ length: points }, (_, i) => ({ x: 800 + 700 * Math.sin(i / 200), y: 100 + (i / points) * 700 }))

  it('is thinned out, not thrown away', () => {
    const [stroke] = asStrokes([long(20_000)])
    expect(stroke!.length).toBeGreaterThan(1000)
    expect(stroke!.length).toBeLessThanOrEqual(6000)
    expect(stroke!.at(-1)).toEqual(long(20_000).at(-1))
    expect(asStrokes(Array.from({ length: 90 }, () => [{ x: 1, y: 1 }]))).toHaveLength(90)
  })
})

describe('settings somebody typed themselves', () => {
  it('may be saved by Notepad with its invisible mark in front', () => {
    expect(settingsFrom('\uFEFF{"hotkey":"Alt+F2"}').hotkey).toBe('Alt+F2')
  })

  it('may name any key', () => {
    expect(settingsFrom('{"hotkey":"Alt+`"}').hotkey).toBe('Alt+`')
  })
})

describe('time to finish', () => {
  it('a cross that starts by crossing a rope', () => {
    tie()
    expect(world.read([hand.line({ x: 640, y: 250 }, { x: 760, y: 470 })])).toMatchObject({ says: 'Cut the rope' })
    expect(world.read([hand.line({ x: 640, y: 250 }, { x: 760, y: 470 })]).wait).toBeGreaterThanOrEqual(600)
  })

  it('a line is still a line after a slip of the finger', () => {
    tie()
    const slip = [{ x: 300, y: 700 }, { x: 301, y: 701 }]
    expect(world.read([slip, hand.line({ x: 700, y: 270 }, { x: 710, y: 520 })]).says).toBe('Cut the rope')
  })
})
