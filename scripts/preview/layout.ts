// The preview's layout check. `collect` runs inside a page and gathers plain measurements;
// `layoutProblems` turns them into one text line per problem. Neither depends on the other's
// internals, so the rules are tested on hand-made data (layout.test.ts).

/** Elements that scroll sideways on purpose; neither they nor what they hold are checked for
 * sideways overflow. Their insets are not checked against a vertical scrollbar either: Chromium stops
 * a sideways scroll short of an empty reserved gutter (`scrollbar-gutter: stable`), so an element
 * that scrolls both ways cannot take its scrollbar out of its padding. */
export const SIDEWAYS_SCROLLERS: readonly { selector: string; why: string }[] = [
  { selector: '.board', why: 'the kanban tab’s columns scroll sideways (ui/scrollcue.ts)' },
  { selector: '.tabs', why: 'the project tab strip scrolls sideways, with its scrollbar hidden' },
  { selector: '.md pre', why: 'a code block keeps its lines and scrolls' },
  {
    selector: '.image-scroll',
    why: 'an image at full size scrolls when it is wider than the window',
  },
  { selector: '.md-table', why: 'a wide table scrolls inside its frame' },
]

/** One element's box and the computed styles the rules read. */
export type Box = {
  /** A short selector: the tag, then the id or the classes. */
  name: string
  left: number
  right: number
  width: number
  height: number
  visibility: string
  overflowX: string
  overflowY: string
  scrollWidth: number
  clientWidth: number
  offsetWidth: number
  borderLeft: number
  borderRight: number
  paddingLeft: number
  paddingRight: number
  /** It matches one of SIDEWAYS_SCROLLERS. */
  scroller: boolean
  /** It is inside one of SIDEWAYS_SCROLLERS. */
  inScroller: boolean
}

export type Measurements = {
  viewportWidth: number
  page: { scrollWidth: number; clientWidth: number }
  boxes: Box[]
}

/** Measures what the rules need. Runs in the page: it must not use anything outside its body. */
export function collect(selectors: readonly string[]): Measurements {
  const num = (s: string) => Number.parseFloat(s) || 0
  const nameOf = (el: Element) => {
    if (el.id) return `${el.localName}#${el.id}`
    const cls = [...el.classList].slice(0, 3)
    return cls.length ? `${el.localName}.${cls.join('.')}` : el.localName
  }
  const any = selectors.join(',')
  const root = document.scrollingElement ?? document.documentElement
  const boxes: Box[] = []
  for (const el of document.body.querySelectorAll('*')) {
    const cs = getComputedStyle(el)
    if (cs.display === 'none') continue
    const r = el.getBoundingClientRect()
    boxes.push({
      name: nameOf(el),
      left: r.left,
      right: r.right,
      width: r.width,
      height: r.height,
      visibility: cs.visibility,
      overflowX: cs.overflowX,
      overflowY: cs.overflowY,
      scrollWidth: el.scrollWidth,
      clientWidth: el.clientWidth,
      offsetWidth: (el as HTMLElement).offsetWidth ?? 0,
      borderLeft: num(cs.borderLeftWidth),
      borderRight: num(cs.borderRightWidth),
      paddingLeft: num(cs.paddingLeft),
      paddingRight: num(cs.paddingRight),
      scroller: el.matches(any),
      inScroller: el.parentElement?.closest(any) != null,
    })
  }
  return {
    viewportWidth: document.documentElement.clientWidth,
    page: { scrollWidth: root.scrollWidth, clientWidth: root.clientWidth },
    boxes,
  }
}

/** Sub-pixel rounding leaves up to this much. */
const SLACK = 1

const px = (n: number) => `${Math.round(n * 10) / 10}px`
const scrolls = (v: string) => v === 'auto' || v === 'scroll'

/** The problems the measurements show, one line each. */
export function layoutProblems(m: Measurements): string[] {
  const out: string[] = []
  const wide = m.page.scrollWidth - m.page.clientWidth
  if (wide > SLACK) out.push(`page: scrolls sideways, ${px(wide)} wider than the window`)
  for (const b of m.boxes) {
    if (
      scrolls(b.overflowX) &&
      b.scrollWidth - b.clientWidth > SLACK &&
      !b.scroller &&
      !b.inScroller
    ) {
      out.push(
        `${b.name}: scrolls sideways, content ${px(b.scrollWidth - b.clientWidth)} wider than its box`,
      )
    }
    const rendered = b.width > 0 && b.height > 0 && b.visibility !== 'hidden'
    if (rendered && !b.scroller && !b.inScroller) {
      if (b.left < -SLACK) out.push(`${b.name}: reaches ${px(-b.left)} past the left edge`)
      if (b.right > m.viewportWidth + SLACK) {
        out.push(`${b.name}: reaches ${px(b.right - m.viewportWidth)} past the right edge`)
      }
    }
    if (scrolls(b.overflowY) && !b.scroller) {
      const gutter = b.offsetWidth - b.clientWidth - b.borderLeft - b.borderRight
      const right = b.paddingRight + gutter
      if (gutter > 0 && Math.abs(b.paddingLeft - right) > SLACK) {
        out.push(
          `${b.name}: content ${px(b.paddingLeft)} from the left edge, ${px(right)} from the right`,
        )
      }
    }
  }
  return out
}
