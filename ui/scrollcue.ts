// The scroll cue: a fade and a round button on each end of a scroller that has content hidden past
// it, the button scrolling all the way to that end. The kanban tab's board scrolls sideways; the
// sidebar's page scrolls down.

/** Sub-pixel scroll positions and rounded widths leave up to this much at an end that is reached. */
const SLACK = 1

/** Which ends of a scroller have content hidden past them, from its scroll offset, its visible
 *  size and its content size along the axis. */
export function hiddenSides(
  position: number,
  size: number,
  total: number,
): { start: boolean; end: boolean } {
  return {
    start: position > SLACK,
    end: position + size < total - SLACK,
  }
}

type Axis = {
  /** Scroll offset, visible size and content size along the axis. */
  read: () => { position: number; size: number; total: number }
  scrollTo: (position: number, behavior: ScrollBehavior) => void
}

/** Keeps `frame`'s `more-start` and `more-end` classes in step with what the scroller hides, and
 *  wires the two buttons. `watch` hooks the scroller's own events and the changes of its content
 *  up to `schedule`. */
function attach(
  frame: HTMLElement,
  axis: Axis,
  toStart: HTMLElement,
  toEnd: HTMLElement,
  watch: (schedule: () => void) => void,
): void {
  let queued = 0
  const update = () => {
    queued = 0
    const { position, size, total } = axis.read()
    const { start, end } = hiddenSides(position, size, total)
    frame.classList.toggle('more-start', start)
    frame.classList.toggle('more-end', end)
  }
  const schedule = () => {
    if (!queued) queued = requestAnimationFrame(update)
  }
  watch(schedule)
  window.addEventListener('resize', schedule)

  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')
  const go = (to: 'start' | 'end') => () =>
    axis.scrollTo(to === 'start' ? 0 : axis.read().total, reduced?.matches ? 'auto' : 'smooth')
  toStart.addEventListener('click', go('start'))
  toEnd.addEventListener('click', go('end'))
}

/** The tab's sideways cue over `board`. The board's children are replaced on every redraw, so each
 *  new one is observed. */
export function attachHScroll(
  frame: HTMLElement,
  board: HTMLElement,
  toStart: HTMLElement,
  toEnd: HTMLElement,
): void {
  const axis: Axis = {
    read: () => ({
      position: board.scrollLeft,
      size: board.clientWidth,
      total: board.scrollWidth,
    }),
    scrollTo: (left, behavior) => board.scrollTo({ left, behavior }),
  }
  attach(frame, axis, toStart, toEnd, (schedule) => {
    const resized = new ResizeObserver(schedule)
    const observe = () => {
      resized.disconnect()
      resized.observe(board)
      for (const child of board.children) resized.observe(child)
      schedule()
    }
    new MutationObserver(observe).observe(board, { childList: true })
    board.addEventListener('scroll', schedule, { passive: true })
    observe()
  })
}

/** The sidebar's vertical cue: the page is the scroller, and `frame` (the list's section) grows and
 *  shrinks with everything in it, a redraw, a search filter, a fold or a tab included. */
export function attachVScroll(frame: HTMLElement, toTop: HTMLElement, toBottom: HTMLElement): void {
  const root = document.documentElement
  const axis: Axis = {
    read: () => ({ position: window.scrollY, size: window.innerHeight, total: root.scrollHeight }),
    scrollTo: (top, behavior) => window.scrollTo({ top, behavior }),
  }
  attach(frame, axis, toTop, toBottom, (schedule) => {
    new ResizeObserver(schedule).observe(frame)
    window.addEventListener('scroll', schedule, { passive: true })
    schedule()
  })
}
