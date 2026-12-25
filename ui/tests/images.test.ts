// The pages' image loader: parts joined, one read per image, and nothing kept for a closed card.
import { assert, test } from 'orca/testing'
import { createImages, imagesOf, stepImage } from '../images'

const settle = () => new Promise((r) => setTimeout(r, 0))

/** A loader over `files` (path to parts), recording what it asks for and which URLs are live. */
function setup(files: Record<string, string[]>) {
  const asked: string[] = []
  const live = new Map<string, Blob>()
  let changes = 0
  let broken = ''
  const images = createImages(
    async (path, part) => {
      asked.push(`${path}#${part}`)
      await settle()
      const parts = files[path]
      if (!parts) throw new Error('missing')
      return { type: 'image/png', parts: parts.length, data: btoa(parts[part]) }
    },
    () => changes++,
    {
      url(blob) {
        const url = `blob:${asked.length}`
        live.set(url, blob)
        return url
      },
      revoke: (url) => void live.delete(url),
      decode: async (url) => {
        if (broken && (await live.get(url)!.text()) === broken) throw new Error('cannot decode')
      },
    },
  )
  const done = async () => {
    for (let i = 0; i < 40; i++) await settle()
  }
  return { asked, live, images, done, changes: () => changes, breaks: (t: string) => (broken = t) }
}

test('an image is read part by part, once, and its bytes joined in order', async () => {
  const s = setup({ a: ['one ', '\xfftwo ', 'three'] })
  s.images.show(['a'])
  assert.deepEqual(s.images.get('a'), { state: 'loading' })
  s.images.show(['a'])
  await s.done()
  s.images.show(['a'])
  await s.done()
  assert.deepEqual(s.asked, ['a#0', 'a#1', 'a#2'])
  const state = s.images.get('a')!
  assert.equal(state.state, 'ready')
  const blob = s.live.get(state.state === 'ready' ? state.url : '')!
  assert.equal(blob.type, 'image/png')
  assert.equal(Buffer.from(await blob.arrayBuffer()).toString('latin1'), 'one \xfftwo three')
  assert.equal(s.changes(), 1)
})

test('a missing image and one the browser cannot draw fail alone', async () => {
  const s = setup({ bad: ['junk'], ok: ['fine'] })
  s.breaks('junk')
  s.images.show(['gone', 'bad', 'ok'])
  await s.done()
  assert.deepEqual(
    ['gone', 'bad', 'ok'].map((p) => s.images.get(p)?.state),
    ['failed', 'failed', 'ready'],
  )
  assert.equal(s.live.size, 1)
})

test('images of a closed card are let go, a load under way included', async () => {
  const s = setup({ a: ['a'], b: ['b', 'b', 'b'], c: ['c'] })
  s.images.show(['a', 'b'])
  while (!s.asked.includes('b#0')) await settle()
  s.images.show(['c'])
  await s.done()
  assert.equal(s.images.get('a'), undefined)
  assert.equal(s.images.get('b'), undefined)
  assert.equal(s.images.get('c')?.state, 'ready')
  assert.ok(!s.asked.includes('b#2'))
  s.images.show([])
  assert.equal(s.live.size, 0)
})

test('imagesOf lists the newest note’s images first', () => {
  const at = '2026-12-10 11:18'
  const notes = [
    { at, text: 'one', images: ['1a', '1b'] },
    { at, text: 'two' },
    { at, text: 'three', images: ['3a'] },
  ]
  assert.deepEqual(imagesOf({ notes }), ['3a', '1a', '1b'])
  assert.deepEqual(imagesOf(null), [])
})

test('next and previous go around a note’s images, past those that cannot be shown', () => {
  const all = () => true
  const paths = ['a', 'b', 'c']
  assert.equal(stepImage(paths, 'a', 1, all), 'b')
  assert.equal(stepImage(paths, 'c', 1, all), 'a')
  assert.equal(stepImage(paths, 'a', -1, all), 'c')
  const noB = (p: string) => p !== 'b'
  assert.equal(stepImage(paths, 'a', 1, noB), 'c')
  assert.equal(stepImage(paths, 'c', -1, noB), 'a')
  assert.equal(
    stepImage(paths, 'a', 1, (p) => p === 'a'),
    'a',
  )
  assert.equal(stepImage(['a'], 'a', 1, all), 'a')
  assert.equal(stepImage([], 'a', 1, all), 'a')
})
