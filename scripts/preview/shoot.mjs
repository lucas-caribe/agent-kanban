// Builds the preview pages and shoots them with one Chromium driven by Playwright core. Each shot's
// path is printed, then its layout problems (scripts/preview/layout.ts) and its contrast problems
// (scripts/preview/contrast.ts), then a summary line. Exits 1 when a page has a problem, 0 otherwise.
// Usage: node --experimental-strip-types --no-warnings --import ./register.mjs shoot.mjs <out-dir> <chromium> [name-filter]
// The shots go to <out-dir>; the pages they are shot from go to <out-dir>/pages.
/* global document, requestAnimationFrame, window -- used in code that runs inside the page */
import { mkdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import {
  collectMarks,
  CONTRAST_BY_DESIGN,
  contrastProblems,
  COVERS,
  FIELDS,
  markProblems,
  MARKS_BY_DESIGN,
  runAxe,
} from './contrast.ts'
import { collect, layoutProblems, SIDEWAYS_SCROLLERS } from './layout.ts'
import { renderPages } from './pages.ts'

const [out, executablePath, filter = ''] = process.argv.slice(2)
const axePath = createRequire(import.meta.url).resolve('axe-core/axe.min.js')
const css = pathToFileURL(fileURLToPath(new URL('../../ui/app.css', import.meta.url))).href
const pages = renderPages(css).filter((p) => p.name.includes(filter))
const dir = join(out, 'pages')
mkdirSync(dir, { recursive: true })
for (const p of pages) writeFileSync(join(dir, `${p.name}.html`), p.html)

/** Pages shot at once. */
const LANES = 8
const browser = await chromium.launch({
  executablePath,
  // Scrollbars stay visible, as in a real window: their gutters are part of the layout.
  ignoreDefaultArgs: ['--hide-scrollbars'],
})
/** Shoots one page and measures it: its file, and the layout and contrast problems found. */
async function shoot(p) {
  const page = await browser.newPage({
    viewport: { width: p.width, height: p.height },
    deviceScaleFactor: 1,
  })
  try {
    await page.goto(pathToFileURL(resolve(dir, `${p.name}.html`)).href, { waitUntil: 'load' })
    if (p.hover) await page.hover(p.hover)
    // Fonts loaded, finite animations and transitions finished, looping ones (the skeleton's
    // pulse) 1500ms in so that they sit at the same phase in every run.
    await page.evaluate(async (scroll) => {
      await document.fonts.ready
      for (const a of document.getAnimations()) {
        // A scroll-driven animation follows the page's scroll: it is left alone.
        if (a.timeline !== document.timeline) continue
        if (a.effect?.getComputedTiming().endTime === Infinity) {
          a.pause()
          a.currentTime = 1500
        } else a.finish()
      }
      // A page that fits only without its scrollbar can be left with one by the loading steps:
      // lay it out once without, so the shot shows the settled state.
      const root = document.documentElement
      root.style.overflow = 'hidden'
      void root.offsetHeight
      root.style.overflow = ''
      // A page shot scrolled: the scroll goes last, so the shot shows the state under it.
      if (scroll) window.scrollTo(0, scroll)
      // Two frames, so the finished state is painted before the shot.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
    }, p.scroll ?? 0)
    const file = join(out, `${p.name}.png`)
    await page.screenshot({ path: file, caret: 'initial' })
    const measured = await page.evaluate(
      collect,
      SIDEWAYS_SCROLLERS.map((s) => s.selector),
    )
    await page.addScriptTag({ path: axePath })
    const axe = await page.evaluate(runAxe, {
      byDesign: CONTRAST_BY_DESIGN.map((s) => s.selector),
      covers: COVERS.map((s) => s.selector),
    })
    const marks = await page.evaluate(collectMarks, {
      fields: FIELDS,
      skip: MARKS_BY_DESIGN.map((s) => s.selector),
    })
    return {
      file,
      layout: layoutProblems(measured),
      contrast: [...contrastProblems(axe), ...markProblems(marks)],
    }
  } finally {
    await page.close()
  }
}

// A few pages at a time; the results are printed in page order.
const results = []
let next = 0
try {
  const lane = async () => {
    while (next < pages.length) {
      const i = next++
      results[i] = await shoot(pages[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(LANES, pages.length) }, lane))
} finally {
  await browser.close()
}
for (const { file, layout, contrast } of results) {
  console.log(file)
  for (const line of [...layout, ...contrast]) console.log(`  ${line}`)
}
const withLayout = results.filter((r) => r.layout.length).length
const withContrast = results.filter((r) => r.contrast.length).length
console.log(
  `${pages.length} shots, ${withLayout} with layout problems, ${withContrast} with contrast problems`,
)
process.exitCode = withLayout || withContrast ? 1 : 0
