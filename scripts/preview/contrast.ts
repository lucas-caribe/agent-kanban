// The preview's contrast check. Text contrast (WCAG 1.4.3) comes from axe-core's `color-contrast`
// rule, run in the page by `runAxe`; non-text contrast (WCAG 1.4.11: icons, status marks, switches,
// a saving card's border, pressed toggles (the sort and filter panel's, and a segmented control's
// picked option), focus rings) and placeholders, which axe does not check, are measured by
// `collectMarks`. Both run inside a page and return plain data; `contrastProblems` and
// `markProblems` turn it into one text line per problem, so the rules are tested on hand-made data
// (tests/contrast.test.ts).

/** Text that axe cannot measure (it reports it as "needs review") and whose contrast was checked by
 * hand. An element that matches a selector, or sits inside one, is left out of the review lines. */
export const CONTRAST_BY_DESIGN: readonly { selector: string; why: string }[] = [
  {
    selector: '.sep',
    why: 'a middle dot between two key hints, which axe cannot place; it takes --fg-2 like the hint text around it, which axe measures',
  },
  {
    selector:
      '.d-desc:has(.is-folded) > .link-btn, .d-section:has(.is-folded) + .d-section > .d-label',
    why: 'a folded description fades out its overflow with a mask, which axe still places over the Show more button and the next section’s label; desc-section-long-open measures both unfolded',
  },
  {
    selector: '.is-attn',
    why: 'the needs-you stripe is a 3px gradient on the left edge, clear of the text, which sits on the row’s own fill; measured with the stripe removed, it passes',
  },
  {
    selector: '.md pre',
    why: 'a code block keeps its lines and scrolls sideways, so axe finds its longest lines cut at the edge; wrapped, its code passes',
  },
  {
    selector: '.surface-sidebar .list-head .summary-text',
    why: 'the summary sits on the sticky header’s opaque fill, but axe compares what lies under each piece of its text and finds different rows scrolled under the header; the unscrolled states measure it',
  },
  {
    selector: '.display-panel .dp-note',
    why: 'the sort and filter panel’s last line sits over the list under the panel, whose rows axe counts as other elements behind it; its text is --fg-2 on the panel’s --menu fill, as the menus’ note, which passes AA',
  },
  {
    selector: '.menu-pop .menu-note',
    why: 'the open send menu’s last line sits over the dialog’s text field, whose box axe counts as another element behind it; its text is --fg-2 on the menu’s --menu fill, which passes AA when the field is not behind it',
  },
]

/** Elements drawn over other text on purpose. Text they cover is hidden, so axe's review of it is
 * left out; the same text is measured in the states where it is in view. */
export const COVERS: readonly { selector: string; why: string }[] = [
  {
    selector: '.surface-sidebar .list-head',
    why: 'the sidebar’s header, summary, search and tabs stay at the top over the scrolled list',
  },
  {
    selector: '.surface-sidebar .d-head',
    why: 'the open card’s head (bar, find, title, status) stays at the top over the scrolled card',
  },
  {
    selector: '.surface-sidebar .edge-fade',
    why: 'the fades at the list’s top and bottom edges hint at more rows by fading the rows under them',
  },
  {
    selector: '.menu-pop',
    why: 'the send menu drawn open covers the prompt and the buttons under it, which the closed-menu states measure',
  },
  {
    selector: '.display-panel',
    why: 'the sort and filter panel drawn open covers the summary, tabs and cards under it, which the closed-panel states measure',
  },
]

/** Marks whose non-text contrast is not checked, each for its reason. An element is left out when it
 * matches a selector itself. */
export const MARKS_BY_DESIGN: readonly { selector: string; why: string }[] = [
  {
    selector: '.choice .status-icon',
    why: 'the status picker names each status beside its icon, which repeats the name, faded on the statuses not chosen',
  },
  {
    selector: '#detail-view',
    why: 'the card detail takes focus only so the keyboard starts inside it, and draws no ring',
  },
]

/** Field boxes: the element that draws a text field's ring while the field has focus. */
export const FIELDS = '.search, .composer, .dlg-field'

/** One element axe flagged, with what its check measured. */
export type AxeNode = {
  /** axe's selector for the element. */
  target: string
  /** axe's own explanation, used for the elements it could not measure. */
  message: string
  /** The elements axe names as the cause, such as the one that overlaps it. */
  related: string[]
  fgColor?: string
  bgColor?: string
  contrastRatio?: number
  expectedContrastRatio?: string
  fontSize?: string
  fontWeight?: string
  /** The element drawn over part of it, if any. */
  cover?: string
  /** It matches one of CONTRAST_BY_DESIGN or sits inside one, or one of COVERS lies over it. */
  byDesign: boolean
}

export type AxeSummary = { violations: AxeNode[]; incomplete: AxeNode[] }

/** Runs axe's color-contrast rule on the page (axe.min.js already injected). Runs in the page: it
 * must not use anything outside its body. */
export async function runAxe({
  byDesign,
  covers,
}: {
  byDesign: readonly string[]
  covers: readonly string[]
}): Promise<AxeSummary> {
  type Check = {
    message: string
    data?: Record<string, unknown> | null
    relatedNodes?: { target: unknown[] }[]
  }
  type Node = { target: unknown[]; any: Check[] }
  type Run = (
    ctx: Document,
    opts: object,
  ) => Promise<{ violations: { nodes: Node[] }[]; incomplete: { nodes: Node[] }[] }>
  const axe = (window as unknown as { axe: { run: Run } }).axe
  const res = await axe.run(document, {
    runOnly: { type: 'rule', values: ['color-contrast'] },
    // One character (a count, a separator) is text like any other.
    checks: { 'color-contrast': { options: { ignoreLength: true } } },
    resultTypes: ['violations', 'incomplete'],
  })
  const any = byDesign.join(',')
  const coverAny = covers.join(',')
  const nameOf = (el: Element) => {
    if (el.id) return `${el.localName}#${el.id}`
    const cls = [...el.classList].slice(0, 3)
    return cls.length ? `${el.localName}.${cls.join('.')}` : el.localName
  }
  const shown = (c: Element) => {
    const cs = getComputedStyle(c)
    return cs.visibility !== 'hidden' && Number(cs.opacity) > 0
  }
  /** What lies over part of `el`: one of COVERS whose box meets its box (a fade lets the pointer
   * through, so it is found by its box), or else the topmost element at its centre or near a corner
   * that is not `el`, inside it or around it. */
  const coverOf = (el: Element | null) => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (coverAny !== '') {
      for (const c of document.querySelectorAll(coverAny)) {
        if (c.contains(el) || !shown(c)) continue
        const b = c.getBoundingClientRect()
        const meets = b.width > 0 && b.height > 0
        if (meets && b.left < r.right && r.left < b.right && b.top < r.bottom && r.top < b.bottom) {
          return c
        }
      }
    }
    const xs = [r.left + 2, (r.left + r.right) / 2, r.right - 2]
    const ys = [r.top + 2, (r.top + r.bottom) / 2, r.bottom - 2]
    for (const x of xs) {
      for (const y of ys) {
        const top = document.elementFromPoint(x, y)
        if (top && !el.contains(top) && !top.contains(el)) return top
      }
    }
    return null
  }
  const nodes = (rules: { nodes: Node[] }[]): AxeNode[] =>
    rules.flatMap((rule) =>
      rule.nodes.map((n) => {
        const target = n.target.map(String).join(' ')
        const check = n.any[0] ?? { message: '' }
        const d = check.data ?? {}
        const el = document.querySelector(target)
        const cover = coverOf(el)
        return {
          target,
          message: check.message,
          related: (check.relatedNodes ?? []).map((r) => r.target.map(String).join(' ')),
          fgColor: d.fgColor as string | undefined,
          bgColor: d.bgColor as string | undefined,
          contrastRatio: d.contrastRatio as number | undefined,
          expectedContrastRatio: d.expectedContrastRatio as string | undefined,
          fontSize: d.fontSize as string | undefined,
          fontWeight: d.fontWeight as string | undefined,
          cover: cover ? nameOf(cover) : undefined,
          byDesign:
            (any !== '' && el?.closest(any) != null) ||
            (coverAny !== '' && cover?.closest(coverAny) != null),
        }
      }),
    )
  return { violations: nodes(res.violations), incomplete: nodes(res.incomplete) }
}

/** The text contrast problems axe found, one line each: every violation, and every element it
 * could not measure that is not listed in CONTRAST_BY_DESIGN. */
export function contrastProblems(s: AxeSummary): string[] {
  const out: string[] = []
  for (const n of s.violations) {
    const font = [n.fontSize, n.fontWeight].filter(Boolean).join(' ')
    out.push(
      `${n.target}: text contrast ${n.contrastRatio}:1, needs ${n.expectedContrastRatio} (${n.fgColor} on ${n.bgColor}${font ? `, ${font}` : ''})`,
    )
  }
  for (const n of s.incomplete) {
    if (n.byDesign) continue
    const causes = [...n.related, ...(n.cover ? [`under ${n.cover}`] : [])]
    const by = causes.length ? ` (${causes.join(', ')})` : ''
    out.push(`${n.target}: text contrast needs review: ${n.message}${by}`)
  }
  return out
}

/** A colour as the browser computes it, and its alpha after the opacity of it and its ancestors. */
export type Paint = { color: string; opacity: number }

/** One mark: an icon, a status mark, a switch's knob, a saving card's border, a pressed toggle's
 * ring, a focus ring, or a placeholder. */
export type Mark = {
  kind: 'icon' | 'status' | 'switch' | 'border' | 'pressed' | 'ring' | 'placeholder'
  /** A short selector: the tag, then the id or the classes, and the nearest named ancestor. */
  name: string
  /** The icon's stroke, the status colour, the knob, the border, the ring, or the placeholder; its
   * colour is '' for a segmented control's picked option that has no ring. */
  paint: Paint
  /** The backgrounds under the mark, nearest first, up to the page's. */
  behind: Paint[]
}

/** Measures the page's icons, status marks, switches, saving cards' borders, pressed toggles, focus
 * ring and placeholders. Runs in the page: it must not use anything outside its body. */
export function collectMarks({
  fields,
  skip,
}: {
  fields: string
  skip: readonly string[]
}): Mark[] {
  const skipAny = skip.join(',')
  const nameOf = (el: Element) => {
    if (el.id) return `${el.localName}#${el.id}`
    const cls = [...el.classList].slice(0, 3)
    return cls.length ? `${el.localName}.${cls.join('.')}` : el.localName
  }
  /** The element's name, with its nearest named ancestor's. */
  const named = (el: Element, own = nameOf(el)) => {
    const up = el.parentElement?.closest('[id], [class]:not(svg *)')
    return up ? `${own} in ${nameOf(up)}` : own
  }
  const opacity = (el: Element | null) => {
    let o = 1
    for (let e = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity)
    return o
  }
  const behind = (el: Element | null): Paint[] => {
    const out: Paint[] = []
    for (let e = el; e; e = e.parentElement) {
      const bg = getComputedStyle(e).backgroundColor
      out.push({ color: bg, opacity: opacity(e) })
    }
    // The canvas Chromium paints under the page.
    const dark = getComputedStyle(document.documentElement).colorScheme.includes('dark')
    out.push({ color: dark ? 'rgb(18, 18, 18)' : 'rgb(255, 255, 255)', opacity: 1 })
    return out
  }
  const shown = (el: Element) => {
    const r = el.getBoundingClientRect()
    const cs = getComputedStyle(el)
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && opacity(el) > 0
  }
  // Disabled controls are exempt from WCAG's contrast rules.
  const exempt = (el: Element) =>
    el.closest(':disabled, [aria-disabled="true"]') != null ||
    (skipAny !== '' && el.matches(skipAny))
  const marks: Mark[] = []
  for (const el of document.querySelectorAll('svg.i')) {
    if (!shown(el) || exempt(el)) continue
    marks.push({
      kind: 'icon',
      name: named(el),
      paint: { color: getComputedStyle(el).stroke, opacity: opacity(el) },
      behind: behind(el.parentElement),
    })
  }
  // A status icon draws in its colour; a status dot is its background.
  // The sort and filter button's dot, which shows that something is set, is its background too.
  for (const el of document.querySelectorAll('.status-icon, .dot, .display-dot')) {
    if (!shown(el) || exempt(el)) continue
    const cs = getComputedStyle(el)
    const status = (el as HTMLElement).dataset.status
    marks.push({
      kind: 'status',
      name: named(el, status ? `${nameOf(el)}[data-status=${status}]` : nameOf(el)),
      paint: {
        color: el.matches('.dot, .display-dot') ? cs.backgroundColor : cs.color,
        opacity: opacity(el),
      },
      behind: behind(el.parentElement),
    })
  }
  // A switch's knob, whose place shows whether it is on, against its track.
  for (const el of document.querySelectorAll('.switch, .toggle-track')) {
    if (!shown(el) || exempt(el)) continue
    if (el.matches('.toggle-track') && el.parentElement?.querySelector('input:disabled')) continue
    marks.push({
      kind: 'switch',
      name: named(el),
      paint: { color: getComputedStyle(el, '::after').backgroundColor, opacity: opacity(el) },
      behind: behind(el),
    })
  }
  // The dashed border of a card whose move is being saved, the only sign of it. A text field's
  // border is not measured: the field is known by its label, placeholder, icon or button, so its
  // border is decoration under WCAG 1.4.11.
  for (const el of document.querySelectorAll('.card.is-pending')) {
    if (!shown(el) || exempt(el)) continue
    marks.push({
      kind: 'border',
      name: nameOf(el),
      paint: { color: getComputedStyle(el).borderTopColor, opacity: opacity(el) },
      behind: behind(el.parentElement),
    })
  }
  // A pressed toggle of the sort and filter panel, or the picked option of a segmented control,
  // whose ring shows that it is on, against what lies around it. A picked option must have a ring.
  for (const el of document.querySelectorAll(
    '.display-panel [aria-pressed="true"], .menu-seg-opt[aria-pressed="true"]',
  )) {
    if (!shown(el) || exempt(el)) continue
    const inset = /(rgba?\([^)]*\)|color\([^)]*\)) 0px 0px 0px [\d.]+px inset/.exec(
      getComputedStyle(el).boxShadow,
    )
    if (!inset && !el.matches('.menu-seg-opt')) continue
    marks.push({
      kind: 'pressed',
      name: named(el),
      paint: { color: inset?.[1] ?? '', opacity: opacity(el) },
      behind: behind(el.parentElement),
    })
  }
  // A placeholder, which shows while its field is empty, against the field's own background.
  for (const el of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input[placeholder], textarea[placeholder]',
  )) {
    if (!el.placeholder || el.value !== '' || !shown(el) || exempt(el)) continue
    marks.push({
      kind: 'placeholder',
      name: nameOf(el),
      paint: { color: getComputedStyle(el, '::placeholder').color, opacity: opacity(el) },
      behind: behind(el),
    })
  }
  // The focus ring: drawn by the focused element, or by the field box around a focused text field.
  const focused = document.activeElement
  if (focused && focused !== document.body) {
    const owner = focused.matches('input, textarea') ? focused.closest(fields) : focused
    if (owner && shown(owner) && !exempt(owner)) {
      const cs = getComputedStyle(owner)
      // The outermost solid ring of the box shadow, the one that meets the background.
      let ring = ''
      let spread = 0
      const color = String.raw`(rgba?\([^)]*\)|color\([^)]*\))`
      for (const m of cs.boxShadow.matchAll(new RegExp(`${color} 0px 0px 0px ([\\d.]+)px`, 'g'))) {
        if (Number(m[2]) > spread) [ring, spread] = [m[1], Number(m[2])]
      }
      if (!ring && cs.outlineStyle !== 'none' && Number.parseFloat(cs.outlineWidth) > 0) {
        ring = cs.outlineColor
      }
      if (ring) {
        marks.push({
          kind: 'ring',
          name: nameOf(owner),
          paint: { color: ring, opacity: opacity(owner) },
          behind: behind(owner.parentElement),
        })
      }
    }
  }
  return marks
}

type Rgba = [number, number, number, number]

/** Parses a computed colour: `rgb()`, `rgba()` or `color(srgb ...)`. Null for anything else. */
export function parseColor(s: string): Rgba | null {
  const n = (v: string) => Number.parseFloat(v)
  let m = /^rgba?\(([^)]*)\)$/.exec(s.trim())
  if (m) {
    const [r, g, b, a = '1'] = m[1].split(/[\s,/]+/).filter(Boolean)
    return [n(r), n(g), n(b), a.endsWith('%') ? n(a) / 100 : n(a)]
  }
  m = /^color\(srgb ([^)]*)\)$/.exec(s.trim())
  if (m) {
    const [r, g, b, a = '1'] = m[1].split(/[\s/]+/).filter(Boolean)
    return [n(r) * 255, n(g) * 255, n(b) * 255, a.endsWith('%') ? n(a) / 100 : n(a)]
  }
  return null
}

/** `top` painted over the opaque colour `under`. */
const over = (top: Rgba, under: Rgba): Rgba => {
  const a = top[3]
  return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1) as Rgba
}

const withOpacity = (p: Paint): Rgba | null => {
  const c = parseColor(p.color)
  return c && [c[0], c[1], c[2], c[3] * p.opacity]
}

/** The opaque colour the backgrounds add up to, nearest first; null when one cannot be parsed. */
export function flatten(layers: readonly Paint[]): Rgba | null {
  let i = layers.findIndex((p) => withOpacity(p)?.[3] === 1)
  if (i < 0) i = layers.length - 1
  let c = withOpacity(layers[i])
  if (!c) return null
  c = [c[0], c[1], c[2], 1]
  for (let j = i - 1; j >= 0; j--) {
    const top = withOpacity(layers[j])
    if (!top) return null
    c = over(top, c)
  }
  return c
}

const luminance = ([r, g, b]: Rgba) => {
  const lin = (v: number) => {
    const s = v / 255
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

/** The WCAG contrast ratio of two opaque colours. */
export function ratio(a: Rgba, b: Rgba): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

const hex = (c: Rgba) =>
  '#' +
  c
    .slice(0, 3)
    .map((v) => Math.round(v).toString(16).padStart(2, '0'))
    .join('')

/** The ratio every mark needs: WCAG 1.4.11's for non-text, and the floor placeholders keep (the one
 * text left lighter than 4.5:1, so it does not read as typed). */
const MIN_RATIO = 3

const fmt = (r: number) => `${Math.floor(r * 100) / 100}:1`

/** The contrast problems the marks show, one line each. */
export function markProblems(marks: readonly Mark[]): string[] {
  const out: string[] = []
  for (const m of marks) {
    if (m.kind === 'pressed' && !m.paint.color) {
      out.push(`${m.name}: pressed contrast, no ring on the picked option`)
      continue
    }
    const bg = flatten(m.behind)
    const paint = withOpacity(m.paint)
    if (!bg || !paint) {
      out.push(`${m.name}: ${m.kind} contrast unmeasured, colour not parsed (${m.paint.color})`)
      continue
    }
    const fg = over(paint, bg)
    const r = ratio(fg, bg)
    if (r >= MIN_RATIO) continue
    out.push(
      `${m.name}: ${m.kind} contrast ${fmt(r)}, needs ${MIN_RATIO}:1 (${hex(fg)} on ${hex(bg)})`,
    )
  }
  return out
}
