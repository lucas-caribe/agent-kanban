// Compares this repository's theme.css with the copy of the other plugin that shares it, byte for byte.
// Both repositories hold this same script; each names its own file and the other's in package.json.
// Usage: node theme-drift.mjs <own-file> <other> [<instead-of-other>]
// <other> is an https address or a path. A third argument takes its place: `npm run theme:drift -- <path>`.
// Exit status: 0 the same, 1 they differ, 2 the other side has no copy, 3 a side cannot be read.
import { readFile } from 'node:fs/promises'

const [own, other, instead] = process.argv.slice(2)

function end(status, text) {
  console[status ? 'error' : 'log'](`theme-drift: ${text}`)
  process.exit(status)
}

/** The file's bytes, or null when there is none. */
async function read(from) {
  if (!/^https?:/.test(from))
    return readFile(from).catch((e) => {
      if (e.code === 'ENOENT') return null
      throw e
    })
  const answer = await fetch(from, { signal: AbortSignal.timeout(20_000) })
  if (answer.status === 404) return null
  if (!answer.ok) throw new Error(`${from} answered ${answer.status}`)
  return Buffer.from(await answer.arrayBuffer())
}

if (!own || !other) end(3, 'usage: theme-drift.mjs <own-file> <other> [<instead-of-other>]')
const from = instead ?? other
let mine, theirs
try {
  ;[mine, theirs] = await Promise.all([read(own), read(from)])
} catch (e) {
  end(3, `cannot compare: ${e.cause?.message ?? e.message}`)
}
if (!mine) end(3, `there is no ${own} here`)
if (!theirs) end(2, `the other side has no copy: there is no ${from}`)
if (mine.equals(theirs)) end(0, `the same as ${from}`)

const [a, b] = [mine, theirs].map((x) => x.toString('utf8').split('\n'))
const at = a.findIndex((line, i) => line !== b[i])
const line = at < 0 ? a.length : at
end(
  1,
  `differs from ${from}, first at line ${line + 1}\n  here:  ${a[line] ?? '(the file ends)'}\n  there: ${b[line] ?? '(the file ends)'}`,
)
