import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  clampScale,
  closeUp,
  createZoom,
  drift,
  fitScale,
  isDrag,
  MAX_SCALE,
  wheelFactor,
} from '../zoom'

test('an image opens whole, and never enlarged', () => {
  const room = { width: 400, height: 800 }
  assert.equal(fitScale({ width: 1600, height: 1000 }, room), 0.25)
  assert.equal(fitScale({ width: 400, height: 1600 }, room), 0.5)
  assert.equal(fitScale({ width: 100, height: 100 }, room), 1)
})

test('the zoom stays between fitted and the most allowed', () => {
  assert.equal(clampScale(0.1, 0.25), 0.25)
  assert.equal(clampScale(2, 0.25), 2)
  assert.equal(clampScale(100, 0.25), MAX_SCALE)
})

test('a click goes to the actual size, or past it for an image that is nearly there', () => {
  assert.equal(closeUp(0.25), 1)
  assert.equal(closeUp(0.9), 2)
  assert.equal(closeUp(1), 2)
})

test('the wheel zooms in upwards and out downwards, the same amount', () => {
  assert.ok(wheelFactor(-120, 0) > 1.15 && wheelFactor(-120, 0) < 1.3)
  assert.ok(Math.abs(wheelFactor(-120, 0) * wheelFactor(120, 0) - 1) < 1e-9)
  assert.equal(wheelFactor(-3, 1), wheelFactor(-120, 0), 'a notch in lines')
  assert.equal(wheelFactor(-5000, 0), wheelFactor(-120, 0), 'one event never jumps')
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

/** A stand-in for `#image-view` holding one loaded image, with what the drag reads. */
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
  const zoom = createZoom(layer as unknown as HTMLElement)
  let toggles = 0
  zoom.toggle = () => void toggles++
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
  /** Whether a click on the image zooms it. */
  const zooms = () => {
    const before = toggles
    zoom.click({ clientX: 0, clientY: 0 })
    return toggles > before
  }
  return { classes, scroll, send, zooms, at: () => [scroll.scrollLeft, scroll.scrollTop] }
}

test('a drag moves the image, and its click does not zoom', () => {
  const s = stage()
  s.classes.add('can-drag')
  s.send('pointerdown', 300, 300)
  s.send('pointermove', 200, 250)
  assert.deepEqual(s.at(), [100, 50])
  assert.ok(s.classes.has('is-dragging'))
  s.send('pointerup', 200, 250, 0)
  assert.ok(!s.classes.has('is-dragging'))
  assert.equal(s.zooms(), false)
  s.send('pointerdown', 200, 250)
  s.send('pointermove', 201, 251)
  assert.equal(s.zooms(), true, 'a press that barely moves is a click')
})

test('an image that fits is not dragged', () => {
  const s = stage()
  s.send('pointerdown', 300, 300)
  s.send('pointermove', 200, 250)
  assert.deepEqual(s.at(), [0, 0])
  assert.equal(s.zooms(), true)
})

test('a drag cut short by Esc does not carry over to the next image', () => {
  for (const next of ['hover', 'press'] as const) {
    const s = stage()
    s.classes.add('can-drag')
    s.send('pointerdown', 300, 300)
    s.send('pointermove', 200, 250)
    // Esc closes the image and the release is lost; the next image opens fitted.
    s.classes.delete('can-drag')
    s.scroll.scrollTo({ left: 0, top: 0 })
    if (next === 'press') s.send('pointerdown', 100, 100)
    s.send('pointermove', 90, 90, next === 'press' ? 1 : 0)
    assert.deepEqual(s.at(), [0, 0], next)
    assert.ok(!s.classes.has('is-dragging'), next)
    if (next === 'press') assert.equal(s.zooms(), true, 'the press still zooms')
  }
})

/** A stand-in layer with a 1000 by 500 image in a 440 by 440 scroller padded 20, and its buttons. */
function viewer() {
  const classes = new Set<string>()
  let focus = ''
  const style = { width: '' }
  const width = () => (style.width ? parseFloat(style.width) : 400)
  const button = (name: string) => ({
    disabled: false,
    textContent: '',
    matches: () => focus === name,
  })
  const buttons: Record<string, ReturnType<typeof button>> = {
    'zoom-in': button('zoom-in'),
    'zoom-out': button('zoom-out'),
    'zoom-fit': button('zoom-fit'),
  }
  const box = (w: number, h: number) => ({ left: 0, top: 0, width: w, height: h })
  const img = {
    naturalWidth: 1000,
    naturalHeight: 500,
    style,
    addEventListener() {},
    getBoundingClientRect: () => box(width(), width() / 2),
  }
  const scroll = {
    offsetWidth: 440,
    offsetHeight: 440,
    clientWidth: 440,
    clientHeight: 440,
    get scrollWidth() {
      return Math.max(440, width() + 40)
    },
    scrollHeight: 440,
    scrollBy() {},
    focus: () => (focus = 'scroll'),
    getBoundingClientRect: () => box(440, 440),
  }
  const layer = {
    addEventListener() {},
    querySelector: (s: string) =>
      s === 'img' ? img : s === '.image-scroll' ? scroll : buttons[/"(.+)"/.exec(s)?.[1] ?? ''],
    classList: {
      remove: (...cs: string[]) => cs.forEach((c) => classes.delete(c)),
      toggle: (c: string, on: boolean) => (on ? classes.add(c) : classes.delete(c)),
    },
  }
  const zoom = createZoom(layer as unknown as HTMLElement)
  return {
    zoom,
    classes,
    style,
    buttons,
    focused: () => focus,
    focusOn: (name: string) => (focus = name),
    level: () => buttons['zoom-fit']!.textContent,
  }
}

test('zooming in and back out ends fitted, following the window again', (t) => {
  const g = globalThis as { getComputedStyle?: unknown }
  const real = g.getComputedStyle
  g.getComputedStyle = () => ({ paddingLeft: '20px' })
  t.after(() => (g.getComputedStyle = real))
  const v = viewer()
  v.zoom.reset()
  assert.equal(v.level(), '40%')
  assert.equal(v.buttons['zoom-out']!.disabled, true)
  assert.equal(v.buttons['zoom-in']!.disabled, false)

  v.zoom.zoomIn()
  assert.equal(v.level(), '60%')
  assert.equal(Math.round(parseFloat(v.style.width)), 600)
  assert.ok(v.classes.has('is-zoomed') && v.classes.has('can-drag'))
  assert.equal(v.buttons['zoom-out']!.disabled, false)

  // The button turns off as it fits the image, and hands its focus to the image.
  v.focusOn('zoom-out')
  v.zoom.zoomOut()
  assert.equal(v.level(), '40%')
  assert.equal(v.style.width, '', 'no fixed width, so it follows the window')
  assert.ok(!v.classes.has('is-zoomed') && !v.classes.has('can-drag'))
  assert.equal(v.buttons['zoom-out']!.disabled, true)
  assert.equal(v.focused(), 'scroll')

  v.zoom.toggle()
  assert.equal(v.level(), '100%')
  v.zoom.toggle()
  assert.equal(v.level(), '40%')

  v.focusOn('zoom-in')
  for (let i = 0; i < 20; i++) v.zoom.zoomIn()
  assert.equal(v.level(), '800%')
  assert.equal(v.buttons['zoom-in']!.disabled, true)
  assert.equal(v.focused(), 'scroll')
  v.zoom.fit()
  assert.equal(v.level(), '40%')
  assert.equal(v.style.width, '')
})
