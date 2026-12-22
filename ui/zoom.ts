// The open image's zoom: an image wider than the page opens fitted to its width, and a click on it,
// Enter or the bar's button switches it to its actual size and back. A zoomed image is dragged around
// with the mouse, or scrolled. The state is two classes on
// `#image-view`: `can-zoom` (the fitted image is smaller than its actual size) and `is-zoomed`.

/** Whether fitting to `room` shrinks an image `natural` wide. */
export const shrinks = (natural: number, room: number): boolean => natural > room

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

const parts = (layer: HTMLElement) => ({
  scroll: layer.querySelector<HTMLElement>('.image-scroll'),
  img: layer.querySelector('img'),
  button: layer.querySelector<HTMLElement>('[data-action="zoom-image"]'),
})

function setZoomed(layer: HTMLElement, on: boolean) {
  layer.classList.toggle('is-zoomed', on)
  const { button } = parts(layer)
  const label = on ? 'Fit to width' : 'Zoom to actual size'
  button?.setAttribute('aria-label', label)
  button?.setAttribute('title', `${label} (Enter)`)
}

/** Works out whether the image can zoom, once it has loaded and when the window changes size; one
 * that now fits at its actual size goes back to fitted. */
export function syncZoom(layer: HTMLElement): void {
  const { scroll, img } = parts(layer)
  if (!scroll || !img) return
  const room = scroll.clientWidth - parseFloat(getComputedStyle(scroll).paddingLeft)
  const can = shrinks(img.naturalWidth, room)
  layer.classList.toggle('can-zoom', can)
  if (!can) setZoomed(layer, false)
}

/** Back to fitted, for the next image. */
export function resetZoom(layer: HTMLElement): void {
  layer.classList.remove('can-zoom')
  setZoomed(layer, false)
}

/** Switches between fitted and actual size, keeping the part of the image at `at` in place (the top
 * left of what shows, when the switch came from the keyboard). False when the image cannot zoom. */
export function toggleZoom(layer: HTMLElement, at?: { x: number; y: number }): boolean {
  const { scroll, img } = parts(layer)
  if (!scroll || !img || !layer.classList.contains('can-zoom')) return false
  const view = scroll.getBoundingClientRect()
  const before = img.getBoundingClientRect()
  const x = at?.x ?? Math.max(before.left, view.left)
  const y = at?.y ?? Math.max(before.top, view.top)
  setZoomed(layer, !layer.classList.contains('is-zoomed'))
  const after = img.getBoundingClientRect()
  const along = (r: DOMRect, axis: 'x' | 'y') =>
    axis === 'x' ? { start: r.left, size: r.width } : { start: r.top, size: r.height }
  scroll.scrollBy({
    left: drift(x, along(before, 'x'), along(after, 'x')),
    top: drift(y, along(before, 'y'), along(after, 'y')),
    behavior: 'instant',
  })
  return true
}

/** How far the pointer moves before a press on the image is a drag and not a click, in pixels. */
const SLACK = 4

/** Whether a press moved `dx`, `dy` is a drag. */
export const isDrag = (dx: number, dy: number): boolean => Math.hypot(dx, dy) >= SLACK

/** Lets the mouse drag a zoomed image around; touch scrolls it natively. Answers whether a click is
 * the end of a drag, which must not zoom or close. */
export function attachPan(layer: HTMLElement): (click: MouseEvent) => boolean {
  let from: { id: number; x: number; y: number; left: number; top: number } | null = null
  let dragged = false
  const end = () => {
    from = null
    layer.classList.remove('is-dragging')
  }
  layer.addEventListener('pointerdown', (e) => {
    // Esc can close the image in the middle of a drag, whose release then never reaches the layer:
    // a new press, or a move with no button held, ends that drag.
    end()
    dragged = false
    const { scroll, img } = parts(layer)
    if (!scroll || e.target !== img || e.button !== 0 || e.pointerType === 'touch') return
    if (!layer.classList.contains('is-zoomed')) return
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
    const { scroll } = parts(layer)
    if (!from || !scroll || e.pointerId !== from.id) return
    if (!(e.buttons & 1)) return end()
    const [dx, dy] = [e.clientX - from.x, e.clientY - from.y]
    if (!dragged && !isDrag(dx, dy)) return
    dragged = true
    layer.classList.add('is-dragging')
    scroll.scrollTo({ left: from.left - dx, top: from.top - dy, behavior: 'instant' })
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
    layer.addEventListener(type, end)
  // A press on a button from the keyboard is a click with no detail, and never ends a drag.
  return (click) => dragged && click.detail > 0
}
