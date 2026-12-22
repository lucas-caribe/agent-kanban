import assert from 'node:assert/strict'
import { test } from 'node:test'
import { attachPan, drift, isDrag, shrinks } from './zoom'

test('only an image wider than its room can zoom', () => {
  assert.equal(shrinks(1280, 330), true)
  assert.equal(shrinks(330, 330), false)
  assert.equal(shrinks(200, 330), false)
})

test('the clicked part of the image stays under the pointer', () => {
  // Fitted at 10..340, clicked in the middle; at 1320 wide the middle is 670 in, so scroll 495.
  assert.equal(drift(175, { start: 10, size: 330 }, { start: 10, size: 1320 }), 495)
  // The start of the image stays where it is.
  assert.equal(drift(10, { start: 10, size: 330 }, { start: 10, size: 1320 }), 0)
  assert.equal(drift(50, { start: 0, size: 0 }, { start: 50, size: 100 }), 0)
})

test('a press that barely moves is a click, a longer one a drag', () => {
  assert.equal(isDrag(0, 0), false)
  assert.equal(isDrag(2, -2), false)
  assert.equal(isDrag(0, -4), true)
  assert.equal(isDrag(30, 10), true)
})

/** A stand-in for `#image-view` holding one image, with the events attachPan reads. */
function stage() {
  const listeners = new Map<string, (e: unknown) => void>()
  const classes = new Set<string>()
  const img = { setPointerCapture() {} }
  const scroll = {
    scrollLeft: 0,
    scrollTop: 0,
    scrollTo(to: { left: number; top: number }) {
      this.scrollLeft = to.left
      this.scrollTop = to.top
    },
  }
  const layer = {
    addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
    querySelector: (s: string) => (s === 'img' ? img : s === '.image-scroll' ? scroll : null),
    classList: {
      add: (c: string) => classes.add(c),
      remove: (c: string) => classes.delete(c),
      contains: (c: string) => classes.has(c),
    },
  }
  const endsDrag = attachPan(layer as unknown as HTMLElement)
  const send = (type: string, x: number, y: number, buttons = 1) =>
    listeners.get(type)!({
      target: img,
      pointerId: 1,
      pointerType: 'mouse',
      button: 0,
      buttons,
      clientX: x,
      clientY: y,
    })
  const at = () => [scroll.scrollLeft, scroll.scrollTop]
  const click = (detail = 1) => endsDrag({ detail } as MouseEvent)
  return { classes, scroll, send, at, click }
}

test('a drag scrolls a zoomed image, and its click does nothing', () => {
  const s = stage()
  s.classes.add('is-zoomed')
  s.send('pointerdown', 300, 300)
  s.send('pointermove', 200, 250)
  assert.deepEqual(s.at(), [100, 50])
  assert.ok(s.classes.has('is-dragging'))
  s.send('pointerup', 200, 250, 0)
  assert.ok(!s.classes.has('is-dragging'))
  assert.equal(s.click(), true)
  assert.equal(s.click(0), false, 'a button pressed from the keyboard still works')
  s.send('pointerdown', 200, 250)
  s.send('pointermove', 201, 251)
  assert.equal(s.click(), false, 'a press that barely moves is a click')
})

test('a fitted image is not dragged', () => {
  const s = stage()
  s.send('pointerdown', 300, 300)
  s.send('pointermove', 200, 250)
  assert.deepEqual(s.at(), [0, 0])
  assert.equal(s.click(), false)
})

test('a drag cut short by Esc does not carry over to the next image', () => {
  for (const next of ['hover', 'press'] as const) {
    const s = stage()
    s.classes.add('is-zoomed')
    s.send('pointerdown', 300, 300)
    s.send('pointermove', 200, 250)
    // Esc closes the image and the release is lost; the next image opens fitted.
    s.classes.delete('is-zoomed')
    s.scroll.scrollTo({ left: 0, top: 0 })
    if (next === 'press') s.send('pointerdown', 100, 100)
    s.send('pointermove', 90, 90, next === 'press' ? 1 : 0)
    assert.deepEqual(s.at(), [0, 0], next)
    assert.ok(!s.classes.has('is-dragging'), next)
    if (next === 'press') assert.equal(s.click(), false, 'the press still zooms')
  }
})
