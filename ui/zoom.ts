// The open image's zoom: an image wider than the page opens fitted to its width, and a click on it,
// Enter or the bar's button switches it to its actual size and back. The state is two classes on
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
