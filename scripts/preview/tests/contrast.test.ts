// The preview's contrast rules (scripts/preview/contrast.ts), on hand-made axe results and marks.
import { assert, test } from 'orca/testing'
import {
  contrastProblems,
  flatten,
  markProblems,
  parseColor,
  ratio,
  type AxeNode,
  type Mark,
} from '../contrast'

const node = (over: Partial<AxeNode> = {}): AxeNode => ({
  target: '.note-at',
  message: '',
  related: [],
  byDesign: false,
  ...over,
})

const failing = node({
  fgColor: '#909090',
  bgColor: '#ffffff',
  contrastRatio: 3.19,
  expectedContrastRatio: '4.5:1',
  fontSize: '8.3pt (11px)',
  fontWeight: 'normal',
})

test('no axe results, no problems', () => {
  assert.deepEqual(contrastProblems({ violations: [], incomplete: [] }), [])
})

test('a violation is reported with its ratio, the ratio it needs, its colours and its font', () => {
  assert.deepEqual(contrastProblems({ violations: [failing], incomplete: [] }), [
    '.note-at: text contrast 3.19:1, needs 4.5:1 (#909090 on #ffffff, 8.3pt (11px) normal)',
  ])
})

test('a violation is reported even where its element is listed as by design', () => {
  const lines = contrastProblems({ violations: [{ ...failing, byDesign: true }], incomplete: [] })
  assert.equal(lines.length, 1)
})

test('text axe could not measure is reported for review, with what it names as the cause', () => {
  const overlapped = node({
    target: 'kbd',
    message: 'Element is overlapped',
    related: ['.ghost'],
    cover: 'div.menu-pop',
  })
  assert.deepEqual(contrastProblems({ violations: [], incomplete: [overlapped] }), [
    'kbd: text contrast needs review: Element is overlapped (.ghost, under div.menu-pop)',
  ])
  assert.deepEqual(
    contrastProblems({ violations: [], incomplete: [node({ message: 'Gradient' })] }),
    ['.note-at: text contrast needs review: Gradient'],
  )
})

test('text left for review that is listed as by design is not reported', () => {
  const settled = node({ message: 'Gradient', byDesign: true })
  assert.deepEqual(contrastProblems({ violations: [], incomplete: [settled] }), [])
})

test('computed colours parse, other forms do not', () => {
  assert.deepEqual(parseColor('rgb(10, 20, 30)'), [10, 20, 30, 1])
  assert.deepEqual(parseColor('rgba(10, 20, 30, 0.5)'), [10, 20, 30, 0.5])
  assert.deepEqual(parseColor('color(srgb 1 0 0.5 / 0.25)'), [255, 0, 127.5, 0.25])
  assert.equal(parseColor('oklab(0.5 0 0)'), null)
})

test('ratios follow WCAG: black on white is 21:1, a colour on itself 1:1', () => {
  assert.equal(ratio([0, 0, 0, 1], [255, 255, 255, 1]), 21)
  assert.equal(ratio([118, 118, 118, 1], [118, 118, 118, 1]), 1)
})

test('backgrounds add up from the nearest opaque one, with their opacity', () => {
  const white = { color: 'rgb(255, 255, 255)', opacity: 1 }
  assert.deepEqual(flatten([{ color: 'rgba(0, 0, 0, 0)', opacity: 1 }, white]), [255, 255, 255, 1])
  assert.deepEqual(
    flatten([{ color: 'rgb(0, 0, 0)', opacity: 0.5 }, white]),
    [127.5, 127.5, 127.5, 1],
  )
  assert.deepEqual(flatten([{ color: 'rgb(0, 0, 0)', opacity: 1 }, white]), [0, 0, 0, 1])
  assert.equal(flatten([{ color: 'oklab(0.5 0 0)', opacity: 0.5 }, white]), null)
})

const white = [{ color: 'rgb(255, 255, 255)', opacity: 1 }]
const mark = (over: Partial<Mark> = {}): Mark => ({
  kind: 'icon',
  name: 'svg.i in button.icon-btn',
  paint: { color: 'rgb(118, 118, 118)', opacity: 1 },
  behind: white,
  ...over,
})

test('a mark at 3:1 or more passes', () => {
  assert.deepEqual(markProblems([mark()]), [])
})

test('a pale mark is reported with its ratio and colours', () => {
  const pale = mark({ paint: { color: 'rgb(170, 170, 170)', opacity: 1 } })
  assert.deepEqual(markProblems([pale]), [
    'svg.i in button.icon-btn: icon contrast 2.32:1, needs 3:1 (#aaaaaa on #ffffff)',
  ])
})

test('a mark’s opacity fades it into its background', () => {
  const faded = mark({ paint: { color: 'rgb(118, 118, 118)', opacity: 0.5 } })
  assert.deepEqual(markProblems([faded]), [
    'svg.i in button.icon-btn: icon contrast 1.93:1, needs 3:1 (#bbbbbb on #ffffff)',
  ])
})

test('a saving card’s border is measured against what lies around the card', () => {
  const border = (color: string) =>
    mark({ kind: 'border', name: 'button.card.is-pending', paint: { color, opacity: 1 } })
  assert.deepEqual(markProblems([border('rgb(133, 133, 133)')]), [])
  assert.deepEqual(markProblems([border('rgb(229, 229, 229)')]), [
    'button.card.is-pending: border contrast 1.25:1, needs 3:1 (#e5e5e5 on #ffffff)',
  ])
})

test('a picked option’s ring is measured against its track, and a missing ring is a problem', () => {
  const picked = (color: string) =>
    mark({
      kind: 'pressed',
      name: 'button.menu-seg-opt in div.menu-seg',
      paint: { color, opacity: 1 },
    })
  assert.deepEqual(markProblems([picked('rgb(118, 118, 118)')]), [])
  assert.deepEqual(markProblems([picked('rgb(229, 229, 229)')]), [
    'button.menu-seg-opt in div.menu-seg: pressed contrast 1.25:1, needs 3:1 (#e5e5e5 on #ffffff)',
  ])
  assert.deepEqual(markProblems([picked('')]), [
    'button.menu-seg-opt in div.menu-seg: pressed contrast, no ring on the picked option',
  ])
})

test('a colour that cannot be parsed is reported as unmeasured', () => {
  const ring = mark({
    kind: 'ring',
    name: 'button.btn',
    paint: { color: 'oklab(0.5 0 0)', opacity: 1 },
  })
  assert.deepEqual(markProblems([ring]), [
    'button.btn: ring contrast unmeasured, colour not parsed (oklab(0.5 0 0))',
  ])
})

test('a placeholder needs 3:1 against its field, not the 4.5:1 of other text', () => {
  const placeholder = (color: string) =>
    mark({ kind: 'placeholder', name: 'textarea#note-draft', paint: { color, opacity: 1 } })
  assert.deepEqual(markProblems([placeholder('rgb(144, 144, 144)')]), [])
  assert.deepEqual(markProblems([placeholder('rgb(170, 170, 170)')]), [
    'textarea#note-draft: placeholder contrast 2.32:1, needs 3:1 (#aaaaaa on #ffffff)',
  ])
})
