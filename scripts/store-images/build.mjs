// Writes the store-image frames and their panel pages into a folder, and a manifest (`name file-url`
// per line). The demo board comes from running the real CLI in a throwaway home.
// Usage: node --experimental-strip-types --no-warnings --import ./scripts/preview/register.mjs scripts/store-images/build.mjs <out-dir> [name-filter]
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildDemo } from './demo.ts'
import { FRAMES } from './frames.ts'

const [out, filter = ''] = process.argv.slice(2)
const cssUrl = pathToFileURL(fileURLToPath(new URL('../../ui/app.css', import.meta.url))).href
const names = Object.keys(FRAMES).filter((n) => n.includes(filter))
mkdirSync(out, { recursive: true })
const demo = buildDemo()
const lines = []
for (const name of names) {
  const f = FRAMES[name]({ demo, cssUrl })
  writeFileSync(join(out, `${name}.html`), f.html)
  for (const p of f.pages) writeFileSync(join(out, p.file), p.html)
  lines.push(`${name} ${pathToFileURL(resolve(out, `${name}.html`)).href}\n`)
}
writeFileSync(join(out, 'frames.txt'), lines.join(''))
console.log(`${names.length} frames in ${out}`)
