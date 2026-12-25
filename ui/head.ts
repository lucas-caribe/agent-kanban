// The sidebar's stuck head: the list's header, or the open card's head while a card is open. Its
// height is --head-h, the root's scroll padding (ui/list.css). The detail is redrawn, so the card's
// head is a new element each time: `watch` observes the current one.

/** What the head tracker needs from the page. */
export type HeadEnv = {
  /** The list's header; null where nothing sticks (the tab), which turns the tracker off. */
  list: HTMLElement | null
  /** The open card's head now, or null when no card is open. */
  card: () => HTMLElement | null
  /** Sets --head-h, in pixels. */
  setHeight: (px: number) => void
  /** ResizeObserver, or a stand-in. */
  Observer: new (callback: () => void) => {
    observe(el: Element): void
    disconnect(): void
  }
}

export function createHead(env: HeadEnv): { sync: () => void; watch: () => void } {
  const { list } = env
  const sync = () => {
    if (list) env.setHeight((env.card() ?? list).offsetHeight)
  }
  const sizes = new env.Observer(sync)
  /** Observes the list's header and the open card's current head, then reads the height. */
  const watch = () => {
    if (!list) return
    sizes.disconnect()
    sizes.observe(list)
    const card = env.card()
    if (card) sizes.observe(card)
    sync()
  }
  return { sync, watch }
}
