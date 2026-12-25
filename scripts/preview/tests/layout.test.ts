// The preview's layout rules (scripts/preview/layout.ts), on hand-made measurements.
import { assert, test } from 'orca/testing'
import { layoutProblems, type Box, type Measurements } from '../layout'

const box = (over: Partial<Box> = {}): Box => ({
  name: 'div.x',
  left: 10,
  right: 100,
  width: 90,
  height: 20,
  visibility: 'visible',
  overflowX: 'visible',
  overflowY: 'visible',
  scrollWidth: 90,
  clientWidth: 90,
  offsetWidth: 90,
  borderLeft: 0,
  borderRight: 0,
  paddingLeft: 0,
  paddingRight: 0,
  scroller: false,
  inScroller: false,
  ...over,
})

const page = (boxes: Box[], scrollWidth = 400): Measurements => ({
  viewportWidth: 400,
  page: { scrollWidth, clientWidth: 400 },
  boxes,
})

test('a page that fits has no problems', () => {
  assert.deepEqual(layoutProblems(page([box()])), [])
})

test('a page that scrolls sideways is reported, a pixel of rounding is not', () => {
  assert.deepEqual(layoutProblems(page([], 401)), [])
  assert.deepEqual(layoutProblems(page([], 450)), [
    'page: scrolls sideways, 50px wider than the window',
  ])
})

test('an element that scrolls sideways is reported unless it is a scroller by design', () => {
  const wide = { overflowX: 'auto', scrollWidth: 300 }
  assert.deepEqual(layoutProblems(page([box({ name: 'div.card', ...wide })])), [
    'div.card: scrolls sideways, content 210px wider than its box',
  ])
  assert.deepEqual(layoutProblems(page([box({ ...wide, scroller: true })])), [])
  assert.deepEqual(layoutProblems(page([box({ ...wide, inScroller: true })])), [])
})

test('an element past either edge is reported, unless hidden, empty or in a scroller', () => {
  assert.deepEqual(layoutProblems(page([box({ name: 'span.a', left: -20 })])), [
    'span.a: reaches 20px past the left edge',
  ])
  assert.deepEqual(layoutProblems(page([box({ name: 'span.b', right: 460 })])), [
    'span.b: reaches 60px past the right edge',
  ])
  assert.deepEqual(layoutProblems(page([box({ right: 460, visibility: 'hidden' })])), [])
  assert.deepEqual(layoutProblems(page([box({ right: 460, width: 0 })])), [])
  assert.deepEqual(layoutProblems(page([box({ right: 460, inScroller: true })])), [])
})

test('a vertical scroller with uneven insets is reported', () => {
  const body = {
    overflowY: 'auto',
    offsetWidth: 400,
    clientWidth: 390,
    paddingLeft: 20,
    paddingRight: 20,
  }
  assert.deepEqual(layoutProblems(page([box({ name: 'div.d-body', ...body })])), [
    'div.d-body: content 20px from the left edge, 30px from the right',
  ])
})

test('even insets, no gutter or a border-only difference are fine', () => {
  const even = {
    overflowY: 'auto',
    offsetWidth: 400,
    clientWidth: 390,
    paddingLeft: 20,
    paddingRight: 10,
  }
  assert.deepEqual(layoutProblems(page([box(even)])), [])
  const none = {
    overflowY: 'auto',
    offsetWidth: 400,
    clientWidth: 400,
    paddingLeft: 20,
    paddingRight: 0,
  }
  assert.deepEqual(layoutProblems(page([box(none)])), [])
  const bordered = { ...none, offsetWidth: 402, borderLeft: 1, borderRight: 1 }
  assert.deepEqual(layoutProblems(page([box(bordered)])), [])
})

test('a sideways scroller by design is not checked for even insets', () => {
  const both = {
    name: 'main#board',
    overflowX: 'auto',
    overflowY: 'auto',
    offsetWidth: 400,
    clientWidth: 390,
  }
  assert.deepEqual(layoutProblems(page([box(both)])), [
    'main#board: content 0px from the left edge, 10px from the right',
  ])
  assert.deepEqual(layoutProblems(page([box({ ...both, scroller: true })])), [])
})
