// The manifest's images and the generator's frames stay in step, and every frame draws from the
// real CLI's demo board without the old name or a path of this machine.
import { readFileSync } from 'node:fs'
import { test as nodeTest } from 'node:test'
import { assert, test } from 'orca/testing'
import { buildDemo } from '../demo'
import { FRAMES } from '../frames'

const manifest = JSON.parse(
  readFileSync(new URL('../../../orca-plugin.json', import.meta.url), 'utf8'),
)
const listed: string[] = [manifest.cover.path, ...manifest.screenshots.map((s: any) => s.path)]
const named = listed.map((p) => /^images\/([\w-]+)\.webp$/.exec(p)?.[1])

test('every image in the manifest has a frame, and every frame an image', () => {
  assert.ok(
    named.every((n) => n !== undefined),
    `paths: ${listed.join(', ')}`,
  )
  assert.deepEqual([...named].sort(), Object.keys(FRAMES).sort())
})

// The generator runs on Linux: it draws the sh launcher's command.
const skip = process.platform === 'win32' && 'the store images are drawn on Linux'
nodeTest(
  'every frame draws, and shows neither the old name nor a path of this machine',
  { skip },
  () => {
    const demo = buildDemo()
    for (const [name, make] of Object.entries(FRAMES)) {
      const f = make({ demo, cssUrl: 'file:///app.css' })
      assert.equal(f.name, name)
      assert.ok(f.pages.length > 0, `${name} shows no page`)
      for (const text of [f.html, ...f.pages.map((p) => p.html)]) {
        const own = text.replace(/file:\/\/\/[^"')]*/g, '')
        assert.ok(!/docket/i.test(own), `${name} names the old plugin`)
        assert.ok(!/\/home\/|\/tmp\/|\/Users\//.test(own), `${name} holds a local path`)
      }
    }
  },
)
