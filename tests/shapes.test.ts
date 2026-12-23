import { describe, expect, it } from 'vitest'
import digits from './digits.json'
import { Hand, dice } from './hand'
import { readDigit, readNumber, splitDigits } from '../src/shared/digits'
import { boundsOf, type Stroke } from '../src/shared/geometry'
import { lookAt } from '../src/shared/shapes'

const TRIES = 400

/** How often a shaky hand is understood, and what it was taken for otherwise. */
function score(seed: number, wanted: string, draw: (hand: Hand) => Stroke[]): { right: number; wrong: Record<string, number> } {
  const hand = new Hand(dice(seed))
  const wrong: Record<string, number> = {}
  let right = 0
  for (let i = 0; i < TRIES; i++) {
    const got = lookAt(draw(hand)).kind
    if (got === wanted) right++
    else wrong[got] = (wrong[got] ?? 0) + 1
  }
  if (process.env['SHOW']) console.log(wanted, seed, right / TRIES, JSON.stringify(wrong))
  return { right: right / TRIES, wrong }
}

const anywhere = (hand: Hand): { x: number; y: number } => ({ x: hand.between(300, 1200), y: hand.between(200, 700) })
const turned = (hand: Hand, size: number): [{ x: number; y: number }, { x: number; y: number }] => {
  const from = anywhere(hand)
  const angle = hand.between(0, Math.PI * 2)
  return [from, { x: from.x + size * Math.cos(angle), y: from.y + size * Math.sin(angle) }]
}

describe('a shaky drawing is understood', () => {
  it('circles, wide and tall ones too', () => {
    const { right, wrong } = score(1, 'circle', (hand) => {
      const size = hand.between(35, 220)
      return [hand.circle(anywhere(hand), size, size * hand.between(0.55, 1.4))]
    })
    expect(right, JSON.stringify(wrong)).toBeGreaterThan(0.97)
  })

  it('flat circles, the kind that goes round one line of words', () => {
    const { right, wrong } = score(9, 'circle', (hand) => {
      const wide = hand.between(90, 420)
      return [hand.circle(anywhere(hand), wide, Math.max(16, wide * hand.between(0.07, 0.3)))]
    })
    expect(right, JSON.stringify(wrong)).toBeGreaterThan(0.95)
  })

  it('flat circles from end to end, so that no word is left out', () => {
    const hand = new Hand(dice(10))
    const short: number[] = []
    for (let i = 0; i < TRIES; i++) {
      const drawn = hand.circle(anywhere(hand), 260, hand.between(22, 60))
      const shape = lookAt([drawn])
      if (shape.kind === 'circle' && shape.rect.width < boundsOf(drawn).width * 0.93) short.push(shape.rect.width)
    }
    expect(short.length / TRIES).toBeLessThan(0.02)
  })

  it('boxes', () => {
    const { right, wrong } = score(2, 'box', (hand) => {
      const { x, y } = anywhere(hand)
      return [hand.box(x, y, hand.between(80, 420), hand.between(70, 300))]
    })
    expect(right, JSON.stringify(wrong)).toBeGreaterThan(0.97)
  })

  it('crosses', () => {
    const { right, wrong } = score(3, 'cross', (hand) => hand.cross(anywhere(hand), hand.between(70, 400)))
    expect(right, JSON.stringify(wrong)).toBeGreaterThan(0.96)
  })

  it('lines', () => {
    const { right, wrong } = score(4, 'line', (hand) => [hand.line(...turned(hand, hand.between(80, 900)))])
    expect(right, JSON.stringify(wrong)).toBeGreaterThan(0.99)
  })

  it('arrows, whichever way they are put together', () => {
    for (const strokes of [1, 2, 3] as const) {
      const { right, wrong } = score(4 + strokes, 'arrow', (hand) => hand.arrow(...turned(hand, hand.between(90, 420)), strokes))
      expect(right, `${strokes} strokes ${JSON.stringify(wrong)}`).toBeGreaterThan(0.95)
    }
  })

  it('rubbing out', () => {
    const { right, wrong } = score(8, 'scribble', (hand) => {
      const { x, y } = anywhere(hand)
      return [hand.scribble(x, y, hand.between(60, 260), hand.between(20, 120), Math.round(hand.between(6, 11)))]
    })
    expect(right, JSON.stringify(wrong)).toBeGreaterThan(0.97)
  })
})

describe('an arrow', () => {
  it('points the way it was drawn', () => {
    const hand = new Hand(dice(11))
    for (const strokes of [1, 2, 3] as const) {
      const shape = lookAt(hand.arrow({ x: 600, y: 400 }, { x: 300, y: 410 }, strokes))
      expect(shape).toMatchObject({ kind: 'arrow' })
      if (shape.kind === 'arrow') expect(shape.to.x).toBeLessThan(shape.from.x - 200)
    }
  })
})

describe('nothing is made of', () => {
  it('a plus sign: only a leaning cross closes a window', () => {
    const hand = new Hand(dice(12))
    const plus = [hand.line({ x: 400, y: 300 }, { x: 600, y: 305 }), hand.line({ x: 500, y: 200 }, { x: 503, y: 400 })]
    expect(lookAt(plus).kind).toBe('ink')
  })

  it('handwriting', () => {
    // Three digits side by side are writing, whatever loops they have in them.
    const taken = new Set<string>()
    for (let i = 0; i + 2 < digits.length; i += 3) {
      const word = [0, 1, 2].flatMap((n) =>
        digits[i + n]!.strokes.map((s) => s.map(([x, y]) => ({ x: x! * 0.3 + n * 130, y: y! * 0.3 })))
      )
      const { kind } = lookAt(word)
      if (kind === 'cross' || kind === 'box' || kind === 'arrow') taken.add(kind)
    }
    expect([...taken]).toEqual([])
  })

  it('a line gone over twice', () => {
    const hand = new Hand(dice(13))
    const taken = Array.from({ length: 200 }, () => {
      const [from, to] = turned(hand, hand.between(150, 700))
      const beside = { x: from.x + hand.between(-9, 9), y: from.y + hand.between(-9, 9) }
      return lookAt([hand.draw([from, to, beside])]).kind
    })
    expect(taken.filter((kind) => kind === 'circle' || kind === 'box').length).toBeLessThanOrEqual(6)
  })

  it('a dot, or nothing at all', () => {
    expect(lookAt([]).kind).toBe('ink')
    expect(lookAt([[{ x: 5, y: 5 }]]).kind).toBe('ink')
  })
})

describe('numbers', () => {
  const ink = (one: (typeof digits)[number]): Stroke[] => one.strokes.map((s) => s.map(([x, y]) => ({ x: x!, y: y! })))

  it('are read the way they were in training', () => {
    // The same digits, the same network, two languages. They have to agree.
    const apart = digits.filter((one) => readDigit(ink(one)).digit !== one.read)
    expect(apart.length).toBeLessThanOrEqual(1)
  })

  it('are read right for people it has never seen write', () => {
    const right = digits.filter((one) => readDigit(ink(one)).digit === one.digit).length
    expect(right / digits.length).toBeGreaterThan(0.95)
  })

  it('come apart into digits, and go back together', () => {
    const sure = digits.filter((one) => one.read === one.digit && readDigit(ink(one)).sure > 0.9)
    let right = 0
    let tried = 0
    for (let i = 0; i + 1 < sure.length; i += 2) {
      const strokes: Stroke[] = []
      let left = 0
      for (const one of [sure[i]!, sure[i + 1]!]) {
        const box = boundsOf(ink(one).flat())
        strokes.push(...ink(one).map((s) => s.map((p) => ({ x: p.x - box.x + left, y: p.y - box.y }))))
        left += box.width + 25
      }
      tried++
      if (splitDigits(strokes).length === 2 && readNumber(strokes) === sure[i]!.digit * 10 + sure[i + 1]!.digit) right++
    }
    if (process.env['SHOW']) console.log('two digits', right / tried)
    expect(right / tried).toBeGreaterThan(0.95)
  })
})
