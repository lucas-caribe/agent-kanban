// The stuck head's height (ui/head.ts), with stand-ins for the page.
import { assert, test } from 'orca/testing'
import { createHead } from '../head'

const el = (offsetHeight: number) => ({ offsetHeight }) as HTMLElement

function setup(list: HTMLElement | null) {
  const heights: number[] = []
  const watched = new Set<Element>()
  let card: HTMLElement | null = null
  let callback = () => {}
  class Observer {
    constructor(cb: () => void) {
      callback = cb
    }
    observe(e: Element) {
      watched.add(e)
    }
    disconnect() {
      watched.clear()
    }
  }
  const head = createHead({
    list,
    card: () => card,
    setHeight: (px) => heights.push(px),
    Observer,
  })
  return {
    head,
    heights,
    watched,
    open: (c: HTMLElement | null) => (card = c),
    resize: () => callback(),
  }
}

test('the open card head sets the height, and the list header when no card is open', () => {
  const list = el(120)
  const t = setup(list)
  t.head.watch()
  assert.deepEqual(t.heights, [120])
  const card = el(200)
  t.open(card)
  t.head.watch()
  assert.equal(t.heights.at(-1), 200)
  assert.ok(t.watched.has(card) && t.watched.has(list))
})

test('a redraw observes the new head and not the old one', () => {
  const list = el(120)
  const t = setup(list)
  const first = el(200)
  t.open(first)
  t.head.watch()
  const second = el(240)
  t.open(second)
  t.head.watch()
  assert.ok(t.watched.has(second))
  assert.ok(!t.watched.has(first))
  assert.equal(t.heights.at(-1), 240)
})

test('a resize of the observed head reads the height again', () => {
  const card = el(200)
  const t = setup(el(120))
  t.open(card)
  t.head.watch()
  ;(card as { offsetHeight: number }).offsetHeight = 260
  t.resize()
  assert.equal(t.heights.at(-1), 260)
})

test('closing the card brings the list header height back', () => {
  const t = setup(el(120))
  t.open(el(200))
  t.head.watch()
  t.open(null)
  t.head.watch()
  assert.equal(t.heights.at(-1), 120)
  assert.equal(t.watched.size, 1)
})

test('without a list header (the tab) nothing is observed or set', () => {
  const t = setup(null)
  t.open(el(200))
  t.head.watch()
  t.head.sync()
  assert.deepEqual(t.heights, [])
  assert.equal(t.watched.size, 0)
})
