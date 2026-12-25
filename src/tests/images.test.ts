// The worker's `kanban.image`: an image in the store in parts, and nothing outside its files folder.
import './testenv'
import { mkdirSync, mkdtempSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { IMAGE_PART, imageType } from '../images'
import * as main from '../worker'

const PNG = Buffer.from('\x89PNG\r\n\x1a\n\0\0\0\rIHDR', 'latin1')

async function setup() {
  const top = mkdtempSync(join(tmpdir(), 'kanban-image-'))
  const store = join(top, 'store')
  const folder = join(store, 'files', 'b', 'web-1')
  mkdirSync(folder, { recursive: true })
  const worker = await mountWorker(
    {
      ...main,
      default: (orca: Parameters<typeof main.default>[0]) =>
        main.default(orca, '/bin/false', store, null),
    },
    { host: mockHost({}) },
  )
  const image = (path: any, part: any = 0): Promise<any> =>
    worker.request('kanban.image', { path, part })
  return { top, store, folder, worker, image }
}

test('an image comes in parts that join to its bytes, each under the 1 MiB answer cap', async () => {
  const { folder, worker, image } = await setup()
  const bytes = Buffer.alloc(IMAGE_PART * 2 + 5, 7)
  PNG.copy(bytes)
  writeFileSync(join(folder, 'a.png'), bytes)
  const got: Buffer[] = []
  for (let part = 0, parts = 1; part < parts; part++) {
    const answer = await image('files/b/web-1/a.png', part)
    assert.ok(JSON.stringify(answer).length < 1024 * 1024)
    assert.equal(answer.type, 'image/png')
    parts = answer.parts
    got.push(Buffer.from(answer.data, 'base64'))
  }
  assert.equal(got.length, 3)
  assert.ok(Buffer.concat(got).equals(bytes))
  await worker.deactivate()
})

test('paths that lead outside the files folder are refused', async () => {
  const { top, store, folder, worker, image } = await setup()
  writeFileSync(join(store, 'b.json'), '{}')
  writeFileSync(join(store, 'loose.png'), PNG)
  mkdirSync(join(store, 'files-2'))
  writeFileSync(join(store, 'files-2', 'a.png'), PNG)
  writeFileSync(join(top, 'out.png'), PNG)
  symlinkSync(join(top, 'out.png'), join(folder, 'link.png'))
  symlinkSync(top, join(folder, 'up'))
  for (const path of [
    'b.json',
    'loose.png',
    'files-2/a.png',
    'files/../loose.png',
    'files/b/web-1/../../../../out.png',
    'files/b/web-1/link.png',
    'files/b/web-1/up/out.png',
    'files',
    '../out.png',
    '',
    'files/\0',
    7,
    null,
  ])
    await assert.rejects(image(path), /not an image in the store/)
  // An absolute path is read as one below the store.
  await assert.rejects(image(join(top, 'out.png')), /missing from the store/)
  await worker.deactivate()
})

test('a files folder that is itself a symlink is refused', async () => {
  const top = mkdtempSync(join(tmpdir(), 'kanban-image-link-'))
  mkdirSync(join(top, 'store'))
  mkdirSync(join(top, 'elsewhere'))
  writeFileSync(join(top, 'elsewhere', 'a.png'), PNG)
  symlinkSync(join(top, 'elsewhere'), join(top, 'store', 'files'))
  const { readImagePart } = await import('../images')
  await assert.rejects(readImagePart(join(top, 'store'), 'files/a.png', 0), /not an image/)
})

test('a missing file, one that is no image, one over 10 MB and a bad part are refused', async () => {
  const { folder, worker, image } = await setup()
  writeFileSync(join(folder, 'a.png'), PNG)
  writeFileSync(join(folder, 'text.png'), 'hello')
  writeFileSync(join(folder, 'big.png'), PNG)
  truncateSync(join(folder, 'big.png'), 10 * 1024 * 1024 + 1)
  await assert.rejects(image('files/b/web-1/gone.png'), /missing from the store/)
  await assert.rejects(image('files/b/web-1/text.png'), /not an image/)
  await assert.rejects(image('files/b/web-1/big.png'), /not an image/)
  await assert.rejects(image('files/b/web-1'), /not an image/)
  for (const part of [1, -1, 0.5, '0', null])
    await assert.rejects(image('files/b/web-1/a.png', part), /Invalid image part/)
  await worker.deactivate()
})

test('the type comes from the first bytes', () => {
  assert.equal(imageType(PNG), 'image/png')
  assert.equal(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xdb])), 'image/jpeg')
  assert.equal(imageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp')
  assert.equal(imageType(Buffer.from('GIF89a')), null)
  assert.equal(imageType(Buffer.from('<svg')), null)
})
