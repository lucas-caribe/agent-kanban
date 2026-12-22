// The open image's controls, those of an image viewer. It opens fitted to the window; the wheel, the
// bar's buttons and the + and - keys zoom it, a click or Enter goes to its actual size and back, and
// the mouse drags it around when it is larger than the window. `#image-view` carries the state for the
// styles: `is-zoomed` (larger than fitted), `can-drag` and `is-dragging`.

/** The most an image is enlarged, over its own size. */
export const MAX_SCALE = 8
/** One press of a zoom button or key. */
export const STEP = 1.5
/** How far the pointer moves before a press on the image is a drag and not a click, in pixels. */
const SLACK = 4

type Size = { width: number; height: number }

/** The scale that shows the whole image in `room`, never enlarged. */
export const fitScale = (image: Size, room: Size): number =>
  Math.min(1, room.width / image.width, room.height / image.height)

/** `scale` within what is allowed: from fitted to MAX_SCALE. */
export const clampScale = (scale: number, fit: number): number =>
  Math.min(MAX_SCALE, Math.max(fit, scale))

/** Where a click goes from fitted: the actual size, or twice it when that is hardly larger. */
export const closeUp = (fit: number): number => (fit * STEP <= 1 ? 1 : 2)

/** How much a turn of the wheel zooms: about a fifth per notch, less for a trackpad's small steps. */
export function wheelFactor(deltaY: number, deltaMode: number): number {
  const px = deltaMode === 0 ? deltaY : deltaY * 40
  return Math.exp(-Math.max(-120, Math.min(120, px)) / 600)
}

/** How far to scroll so the part of the image that was at `at` is there again after the image went
 * from `before` to `after` (its start and size along one axis, in the window). */
export function drift(
  at: number,
  before: { start: number; size: number },
  after: { start: number; size: number },
): number {
  const share = before.size ? (at - before.start) / before.size : 0
  return after.start + share * after.size - at
}

/** Whether a press moved `dx`, `dy` is a drag. */
export const isDrag = (dx: number, dy: number): boolean => Math.hypot(dx, dy) >= SLACK

type Point = { x: number; y: number }

export function createZoom(layer: HTMLElement) {
  const find = () => ({
    scroll: layer.querySelector<HTMLElement>('.image-scroll'),
    img: layer.querySelector('img'),
  })
  /** The current scale; null while fitted, so the image follows the window's size. */
  let scale: number | null = null
  let from: { id: number; x: number; y: number; left: number; top: number } | null = null
  let dragged = false

  const endDrag = () => {
    from = null
    layer.classList.remove('is-dragging')
  }

  /** The fitted scale, or null before the image has loaded. */
  function fitted(): number | null {
    const { scroll, img } = find()
    if (!scroll || !img?.naturalWidth) return null
    // The offset size holds the scrollbars, so fitting does not depend on their being there.
    const edge = 2 * parseFloat(getComputedStyle(scroll).paddingLeft)
    return fitScale(
      { width: img.naturalWidth, height: img.naturalHeight },
      { width: scroll.offsetWidth - edge, height: scroll.offsetHeight - edge },
    )
  }

  /** Draws the scale, and the buttons for it. */
  function draw() {
    const { scroll, img } = find()
    const fit = fitted()
    if (!scroll || !img || fit === null) return
    if (scale !== null && scale <= fit * 1.001) scale = null
    layer.classList.toggle('is-zoomed', scale !== null)
    img.style.width = scale === null ? '' : `${img.naturalWidth * scale}px`
    layer.classList.toggle(
      'can-drag',
      scroll.scrollWidth > scroll.clientWidth || scroll.scrollHeight > scroll.clientHeight,
    )
    const level = layer.querySelector('[data-action="zoom-fit"]')
    if (level) level.textContent = `${Math.round((scale ?? fit) * 100)}%`
    const enable = (action: string, on: boolean) => {
      const b = layer.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
      if (!b) return
      // A button that turns off would drop the focus it holds.
      if (!on && b.matches(':focus')) scroll.focus({ preventScroll: true })
      b.disabled = !on
    }
    enable('zoom-out', scale !== null)
    enable('zoom-in', (scale ?? fit) < MAX_SCALE)
  }

  /** Goes to a scale, keeping the part of the image at `at` in place (by default the middle). */
  function to(next: number, at?: Point) {
    const { scroll, img } = find()
    const fit = fitted()
    if (!scroll || !img || fit === null) return
    const view = scroll.getBoundingClientRect()
    const before = img.getBoundingClientRect()
    const x = at?.x ?? view.left + view.width / 2
    const y = at?.y ?? view.top + view.height / 2
    scale = clampScale(next, fit)
    draw()
    const after = img.getBoundingClientRect()
    scroll.scrollBy({
      left: drift(
        x,
        { start: before.left, size: before.width },
        { start: after.left, size: after.width },
      ),
      top: drift(
        y,
        { start: before.top, size: before.height },
        { start: after.top, size: after.height },
      ),
      behavior: 'instant',
    })
  }
  const by = (factor: number, at?: Point) => to((scale ?? fitted() ?? 1) * factor, at)

  layer.addEventListener(
    'wheel',
    (e) => {
      // Over the bar too: the page under the image never scrolls, and Ctrl never zooms Orca.
      e.preventDefault()
      if (!from) by(wheelFactor(e.deltaY, e.deltaMode), { x: e.clientX, y: e.clientY })
    },
    { passive: false },
  )
  layer.addEventListener('pointerdown', (e) => {
    // Esc can close the image in the middle of a drag, whose release then never reaches the layer:
    // a new press, or a move with no button held, ends that drag.
    endDrag()
    dragged = false
    const { scroll, img } = find()
    if (!scroll || e.target !== img || e.button !== 0 || e.pointerType === 'touch') return
    if (!layer.classList.contains('can-drag')) return
    from = {
      id: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      left: scroll.scrollLeft,
      top: scroll.scrollTop,
    }
    // The drag goes on when the pointer leaves the image or the page.
    img?.setPointerCapture(e.pointerId)
  })
  layer.addEventListener('pointermove', (e) => {
    const { scroll } = find()
    if (!from || !scroll || e.pointerId !== from.id) return
    if (!(e.buttons & 1)) return endDrag()
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y]
    if (!dragged && !isDrag(dx, dy)) return
    dragged = true
    layer.classList.add('is-dragging')
    scroll.scrollTo({ left: from.left - dx, top: from.top - dy, behavior: 'instant' })
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    layer.addEventListener(type, endDrag)

  return {
    /** A new image is in the layer: it starts fitted, once it has loaded. */
    reset() {
      scale = null
      endDrag()
      layer.classList.remove('is-zoomed', 'can-drag')
      find().img?.addEventListener('load', draw)
      draw()
    },
    /** The window changed size. */
    resized: draw,
    zoomIn: () => by(STEP),
    zoomOut: () => by(1 / STEP),
    fit: () => to(0),
    /** Fitted to close up, or back to fitted. */
    toggle: (at?: Point) => to(scale === null ? closeUp(fitted() ?? 1) : 0, at),
    /** A click on the image: it toggles, unless it is the end of a drag. */
    click(e: Pick<MouseEvent, 'clientX' | 'clientY'>) {
      if (!dragged) this.toggle({ x: e.clientX, y: e.clientY })
    },
  }
}
