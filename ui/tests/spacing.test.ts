// The spacing, corners and font sizes of ui/'s stylesheets. In every one, each margin, padding, gap
// and inset in px is 0, 2 (a hairline) or a multiple of 4, sign ignored, inside calc() too, and so
// are the theme's --space-* steps. In this plugin's own (all but theme.css) they come from the
// theme's variables: a plain px value has a `/* px: <reason> */` comment above it, which also covers
// the declarations right under it that hold plain px too.
import { readdirSync, readFileSync } from 'node:fs'
import { assert, test } from 'orca/testing'

const SPACING = /^(margin|padding|inset|--space)(-[a-z\d-]+)?$|^((row|column)-)?gap$/
/** What takes the theme's variables: spacing, places, corners and font sizes. */
const THEMED =
  /^(scroll-)?(margin|padding)(-[a-z-]+)?$|^inset(-[a-z-]+)?$|^((row|column)-|grid-(row-|column-)?)?gap$|^(top|right|bottom|left)$|^border(-[a-z]+)*-radius$|^font(-size)?$/
const PX = /(\d*\.?\d+)px/g

const ui = new URL('../', import.meta.url)
const sheets = readdirSync(ui).filter((f) => f.endsWith('.css'))
const read = (file: string) => readFileSync(new URL(file, ui), 'utf8')

/** Each rule's selector and body, comments kept in the body. */
function rules(css: string): { selector: string; body: string }[] {
  // A brace or semicolon in a comment would read as code.
  const safe = css.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[{};]/g, ' '))
  // Innermost blocks only: a rule inside @media starts after the @media's own brace.
  return [...safe.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({
    selector: selector
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .trim()
      .replace(/\s+/g, ' '),
    body,
  }))
}

/** A body's declarations, each with the comments above it. */
function declarations(body: string) {
  return body.split(';').flatMap((part) => {
    const comments = part.match(/\/\*[\s\S]*?\*\//g) ?? []
    const [property, ...rest] = part.replace(/\/\*[\s\S]*?\*\//g, '').split(':')
    const value = rest.join(':').trim().replace(/\s+/g, ' ')
    return value ? [{ property: property.trim(), value, comments }] : []
  })
}

const show = (selector: string, property: string, value: string) =>
  `${selector} { ${property}: ${value} }`

/** Each off-grid declaration as `selector { property: value }`. */
function offGrid(css: string): string[] {
  return rules(css).flatMap(({ selector, body }) =>
    declarations(body)
      .filter(({ property, value }) => {
        if (!SPACING.test(property)) return false
        const numbers = [...value.matchAll(PX)].map((m) => Number(m[1]))
        return numbers.some((n) => n !== 2 && n % 4 !== 0)
      })
      .map(({ property, value }) => show(selector, property, value)),
  )
}

/** The px a declaration sets itself, 0 aside. A font's line height, after the slash, is not one of
 * the theme's sizes. */
const plainPx = (property: string, value: string) =>
  THEMED.test(property) &&
  [...(property === 'font' ? value.replace(/\/\s*\S+/, '') : value).matchAll(PX)].some(
    (m) => Number(m[1]) !== 0,
  )

/** Each plain px font size, spacing or corner with no reason beside it. */
function unexplained(css: string): string[] {
  return rules(css).flatMap(({ selector, body }) => {
    let explained = false
    return declarations(body)
      .filter(({ property, value, comments }) => {
        const plain = plainPx(property, value)
        explained = plain && (explained || comments.some((c) => /^\/\*\s*px:\s*\w/.test(c)))
        return plain && !explained
      })
      .map(({ property, value }) => show(selector, property, value))
  })
}

for (const file of sheets) {
  test(`every margin, padding, gap and inset in ${file} is 0, 2 or a multiple of 4 px`, () => {
    assert.deepEqual(offGrid(read(file)), [])
  })
}

for (const file of sheets.filter((f) => f !== 'theme.css')) {
  test(`font sizes, spacing and corners in ${file} take the theme's variables or give a reason`, () => {
    assert.deepEqual(unexplained(read(file)), [])
  })
}

test('both pages link every stylesheet once, the theme first, in the same order', () => {
  const linked = (page: string) =>
    [...read(page).matchAll(/<link rel="stylesheet" href="\.\/([^"]+)"/g)].map((m) => m[1])
  const sidebar = linked('sidebar.html')
  assert.equal(sidebar[0], 'theme.css')
  assert.deepEqual([...sidebar].sort(), [...sheets].sort())
  assert.deepEqual(linked('kanban.html'), sidebar)
})

test('the grid check names the selector and the declaration, calc() included', () => {
  const css =
    '.a { margin: 4px -8px; gap: 2px }\n@media (x) { .b, .c { padding: calc(100% - 6px) } }'
  assert.deepEqual(offGrid(css), ['.b, .c { padding: calc(100% - 6px) }'])
  assert.deepEqual(offGrid('.d { inset: 0 3px; column-gap: 1.5px; width: 7px }'), [
    '.d { inset: 0 3px }',
    '.d { column-gap: 1.5px }',
  ])
})

test('a plain px size, spacing, place or corner needs a reason, in @media and calc() too', () => {
  for (const d of [
    'font-size: 12px',
    'font: 500 11px/16px var(--mono)',
    'margin: 0 -8px',
    'padding: calc(20px - var(--scrollbar))',
    'row-gap: 4px',
    'top: 8px',
    'scroll-padding-top: 56px',
    'border-radius: 6px',
    'border-top-left-radius: 6px',
  ]) {
    assert.deepEqual(unexplained(`@media (x) { .a { ${d}; } }`), [`.a { ${d} }`])
    assert.deepEqual(unexplained(`.a { /* px: why; so. */ ${d}; }`), [])
    assert.deepEqual(unexplained(`.a { /* Some other note. */ ${d}; }`), [`.a { ${d} }`])
  }
  const fine =
    '.a { width: 7px; padding: 0 var(--space-2); font: var(--text-hint)/16px x; top: calc(var(--h, 0px) + 1em) }'
  assert.deepEqual(unexplained(fine), [])
})

test('a reason covers the px values right under it, and no further', () => {
  const css = '.a { /* px: why. */ top: 9px; left: 3px; color: red; bottom: 9px }\n.b { top: 9px }'
  assert.deepEqual(unexplained(css), ['.a { bottom: 9px }', '.b { top: 9px }'])
})
