// The bundled kanban CLI's images on notes: `note --image` copies a file into the store and records
// it, show names the copy, and delete removes the images the
// card names and nothing else.
import './testenv'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { command, isolatedEnv, PYTHON, rawBoardFile, readBoardFile, WINDOWS } from './testenv'
import { findCli } from '../worker'

const CLI = findCli()
const skip = !existsSync(CLI)

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAX+XDSwAAAABJRU5ErkJggg==',
  'base64',
)
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46])
const WEBP = Buffer.from('RIFF\x1a\0\0\0WEBPVP8L\x0d\0\0\0', 'latin1')

/** A registered board `b` in its own store, with one card web-1, and the CLI run in its folder. */
function setup() {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'kanban-images-')))
  const [store, root] = [join(top, 'store'), join(top, 'b')]
  mkdirSync(root)
  const env = isolatedEnv({ KANBAN_HOME: store })
  const exec = (cmd: string, args: string[], extra = {}) => {
    const r = spawnSync(cmd, args, { cwd: root, env: { ...env, ...extra }, encoding: 'utf8' })
    return { out: r.stdout, err: r.stderr, code: r.status ?? -1 }
  }
  const cli = (args: string[], extra = {}) => exec(...command(CLI, args), extra)
  const run = (...args: string[]) => cli(args)
  assert.equal(run('init').code, 0)
  assert.equal(run('add', 'web', 'One', '--model', 'main').code, 0)
  const file = join(store, 'b.json')
  const put = (name: string, bytes: Buffer | string) => {
    writeFileSync(join(root, name), bytes)
    return join(root, name)
  }
  return {
    top,
    store,
    root,
    file,
    exec,
    cli,
    run,
    put,
    folder: join(store, 'files', 'b', 'web-1'),
    raw: () => rawBoardFile(file),
    card: (id = 'web-1') => readBoardFile(file).cards.find((c: { id: string }) => c.id === id),
    show: (id = 'web-1') => JSON.parse(run('show', id, '--json').out),
  }
}

test('note --image copies each image into the store, and the originals can go', { skip }, () => {
  const b = setup()
  // The content decides the type, whatever the name says.
  const files = [b.put('a.txt', PNG), b.put('b.png', JPEG), b.put('c', WEBP)]
  const r = b.run('note', 'web-1', 'Looks', 'right', '--image', 'a.txt', `--image=${files[1]}`)
  assert.equal(r.err, '')
  assert.equal(r.out, 'web-1: noted\n')
  assert.equal(b.run('note', 'web-1', 'No image').code, 0)
  assert.equal(b.run('note', 'web-1', 'Third', '--image', files[2]).code, 0)
  for (const f of files) unlinkSync(f)

  const notes = b.show().notes
  assert.deepEqual(
    notes.map((n: { text: string; images?: string[] }) => [n.text, n.images?.length]),
    [
      ['Looks right', 2],
      ['No image', undefined],
      ['Third', 1],
    ],
  )
  const paths: string[] = [...notes[0].images, ...notes[2].images]
  assert.deepEqual(
    paths.map((p) => p.replace(/[0-9a-f]{16}/, 'x')),
    ['files/b/web-1/x.png', 'files/b/web-1/x.jpg', 'files/b/web-1/x.webp'],
  )
  assert.deepEqual(
    paths.map((p) => readFileSync(join(b.store, p))),
    [PNG, JPEG, WEBP],
  )
  const text = b.run('show', 'web-1').out
  for (const p of paths) assert.ok(text.includes(`\n  image: ${b.store}${sep}${p}\n`))
})

test('notes stay plain strings, so a CLI without images reads the board', { skip }, () => {
  const b = setup()
  b.put('a.png', PNG)
  b.run('note', 'web-1', 'Seen', '--image', 'a.png')
  const card = b.card()
  assert.match(card.notes[0], /^\d{4}-\d\d-\d\d \d\d:\d\d Seen$/)
  assert.equal(card.images.length, 1)
  assert.equal(card.images[0].note, 0)
  assert.equal(JSON.parse(readFileSync(b.file, 'utf8')).format, 2)
})

test('a refused image writes nothing', { skip }, () => {
  const b = setup()
  b.put('ok.png', PNG)
  b.put('page.png', '<svg xmlns="http://www.w3.org/2000/svg"/>')
  b.put('empty.png', '')
  truncateSync(b.put('big.png', PNG), 10 * 1024 * 1024 + 1)
  mkdirSync(join(b.root, 'dir.png'))
  // Windows has no named pipe that is a file in a folder.
  if (!WINDOWS) spawnSync('mkfifo', [join(b.root, 'pipe.png')])
  const before = b.raw()
  for (const [path, why] of [
    ['page.png', /is not a PNG, JPEG or WebP image/],
    ['empty.png', /is not a PNG, JPEG or WebP image/],
    ['big.png', /is over 10 MB/],
    // Windows opens no folder as a file.
    ['dir.png', WINDOWS ? /cannot read --image dir\.png/ : /is not a file/],
    ...(WINDOWS ? [] : [['pipe.png', /is not a file/] as const]),
    ['gone.png', /cannot read --image gone\.png \(No such file/],
  ] as const) {
    const r = b.run('note', 'web-1', 'Text', '--image', 'ok.png', '--image', path)
    assert.notEqual(r.code, 0, path)
    assert.match(r.err, why)
    assert.match(r.err, /nothing was changed/)
  }
  assert.match(b.run('note', 'web-1', 'Text', '--image').err, /--image needs the path/)
  assert.match(b.run('note', 'web-1', '--image', 'ok.png').err, /note needs a text/)
  assert.match(b.run('note', 'web-9', 'Text', '--image', 'ok.png').err, /no card web-9/)
  assert.equal(b.raw(), before)
  assert.equal(existsSync(join(b.store, 'files')), false)
})

test('an image of exactly 10 MB is taken', { skip }, () => {
  const b = setup()
  truncateSync(b.put('big.png', PNG), 10 * 1024 * 1024)
  assert.equal(b.run('note', 'web-1', 'Text', '--image', 'big.png').code, 0)
})

test('a text that mentions --image is kept: in one argument, or after --', { skip }, () => {
  const b = setup()
  b.put('a.png', PNG)
  b.run('note', 'web-1', 'Use --image a.png here')
  b.run('note', 'web-1', '--', 'Use', '--image', 'a.png')
  b.run('note', 'web-1', '--image', 'a.png', '--', '--image', 'works')
  b.run('move', 'web-1', 'blocked', 'on', '--image', 'a.png')
  assert.deepEqual(
    b.show().notes.map((n: { text: string; images?: string[] }) => [n.text, !!n.images]),
    [
      ['Use --image a.png here', false],
      ['Use --image a.png', false],
      ['--image works', true],
      ['blocked: on --image a.png', false],
    ],
  )
})

test('a board outside the store, and an id that is no folder name, take no image', { skip }, () => {
  const b = setup()
  b.put('a.png', PNG)
  const outside = b.put('b.json', JSON.stringify({ cards: [{ ...b.card(), notes: [] }] }))
  const r = b.cli(['note', 'web-1', 'Text', '--image', 'a.png'], { KANBAN_FILE: outside })
  assert.match(r.err, /--image needs a board in the store/)
  assert.equal(b.run('add', '../x', 'Odd').code, 0)
  assert.match(b.run('note', '../x-1', 'T', '--image', 'a.png').err, /a plain card id/)
  assert.equal(existsSync(join(b.store, 'files')), false)
  // Deleting that outside card leaves the images of the store's card with the same names.
  b.run('note', 'web-1', 'Text', '--image', 'a.png')
  assert.equal(b.cli(['delete', 'web-1'], { KANBAN_FILE: outside }).code, 0)
  assert.equal(b.run('delete', '../x-1').code, 0)
  assert.equal(readdirSync(b.folder).length, 1)
})

test('archiving keeps the images, delete removes the ones the card names', { skip }, () => {
  const b = setup()
  b.put('a.png', PNG)
  b.run('add', 'web', 'Two')
  b.run('note', 'web-1', 'One', '--image', 'a.png')
  b.run('note', 'web-2', 'Two', '--image', 'a.png')
  b.run('move', 'web-1', 'archived')
  assert.equal(readdirSync(b.folder).length, 1)
  assert.equal(b.show().notes[0].images.length, 1)
  const r = b.run('delete', 'web-1')
  assert.equal(r.err, '')
  assert.equal(r.code, 0)
  assert.deepEqual(readdirSync(join(b.store, 'files', 'b')), ['web-2'])
  assert.ok(existsSync(join(b.store, b.show('web-2').notes[0].images[0])))
})

test('a refused delete keeps the images', { skip }, () => {
  const b = setup()
  b.put('a.png', PNG)
  b.run('note', 'web-1', 'One', '--image', 'a.png')
  b.run('add', 'web', 'Two', '--deps', 'web-1')
  assert.notEqual(b.run('delete', 'web-1').code, 0)
  assert.equal(readdirSync(b.folder).length, 1)
})

test('delete and note never follow a symlink out of files', { skip }, () => {
  for (const at of ['files', 'files/b', 'files/b/web-1']) {
    const b = setup()
    b.put('a.png', PNG)
    const outside = join(b.top, 'outside')
    const kept = join(outside, ...['b', 'web-1'].slice(at.split('/').length - 1))
    mkdirSync(kept, { recursive: true })
    writeFileSync(join(kept, 'keep.png'), PNG)
    mkdirSync(dirname(join(b.store, at)), { recursive: true })
    symlinkSync(outside, join(b.store, at))
    const data = JSON.parse(readFileSync(b.file, 'utf8'))
    data.active[0].images = [{ note: 0, path: 'files/b/web-1/keep.png' }]
    writeFileSync(b.file, JSON.stringify(data))
    const before = b.raw()
    const note = b.run('note', 'web-1', 'Text', '--image', 'a.png')
    assert.match(note.err, /could not save the note/, at)
    assert.equal(b.raw(), before, at)
    const r = b.run('delete', 'web-1')
    assert.equal(r.out, 'web-1: deleted\n', at)
    assert.match(r.err, /could not remove/, at)
    assert.deepEqual(readdirSync(kept), ['keep.png'], at)
  }
})

/** Runs drop_unnamed alone, on the board at `file` and one recorded path. */
function drop(b: ReturnType<typeof setup>, file: string, path: string) {
  const code = `
import sys
sys.path.insert(0, ${JSON.stringify(dirname(CLI))})
from kanban_cli.images import drop_unnamed
drop_unnamed(sys.argv[1], [sys.argv[2]])
`
  const r = b.exec(PYTHON, ['-I', '-c', code, file, path])
  assert.equal(r.code, 0, r.err)
  return r
}

/** Rewrites the board through `kanban edit`, as a person would by hand. */
function edit(b: ReturnType<typeof setup>, js: string) {
  const editor = b.put(
    'editor.cjs',
    `const fs = require('fs'), f = process.argv[2], d = JSON.parse(fs.readFileSync(f))
const card = (id) => d.cards.find((c) => c.id === id)
${js}
fs.writeFileSync(f, JSON.stringify(d))`,
  )
  const r = b.cli(['edit'], { EDITOR: `"${process.execPath}" "${editor}"` })
  assert.equal(r.err, '')
  assert.equal(r.code, 0)
}

test('an image another card names now stays: a renamed card, moved notes', { skip }, () => {
  for (const js of [
    "card('web-1').id = 'api-1'",
    "Object.assign(card('web-2'), { notes: card('web-1').notes, images: card('web-1').images })",
    "Object.assign(card('web-2'), { notes: card('web-1').notes, images: card('web-1').images, status: 'done' })",
  ]) {
    const b = setup()
    b.put('a.png', PNG)
    b.run('note', 'web-1', 'One', '--image', 'a.png')
    const [path] = b.show().notes[0].images
    const renamed = js.includes('api-1')
    if (!renamed) b.run('add', 'web', 'Two')
    edit(b, js)
    if (renamed) {
      assert.equal(b.run('add', 'web', 'Again').out, 'web-1\n')
      b.run('note', 'web-1', 'New', '--image', 'a.png')
    }
    assert.equal(b.run('delete', 'web-1').code, 0)
    assert.deepEqual(readdirSync(b.folder), [path.split('/').at(-1)], js)
    // The last card that names it takes it along, whatever folder it is in.
    assert.equal(b.run('delete', renamed ? 'api-1' : 'web-2').err, '')
    assert.equal(existsSync(b.folder), false)
  }
})

const lexical = WINDOWS && 'Windows takes .. out of a path before it follows a link'
test(
  'a board outside the store named through a symlink and .. keeps the store',
  { skip: skip || lexical },
  () => {
    const b = setup()
    b.put('a.png', PNG)
    b.run('note', 'web-1', 'One', '--image', 'a.png')
    const outside = join(b.top, 'outside')
    mkdirSync(join(outside, 'in'), { recursive: true })
    symlinkSync(join(outside, 'in'), join(b.store, 'link'))
    writeFileSync(join(outside, 'b.json'), JSON.stringify({ cards: [b.card()] }))
    // Read once by its plain path, which moves it to two files.
    assert.equal(b.cli(['list'], { KANBAN_FILE: join(outside, 'b.json') }).code, 0)
    const env = { KANBAN_FILE: `${b.store}/link/../b.json` }
    assert.match(b.cli(['note', 'web-1', 'T', '--image', 'a.png'], env).err, /a board in the store/)
    // Some Python versions cannot write a board named this way: whether or not the delete goes
    // through, and once the outside board no longer names the image, the store keeps it.
    b.cli(['delete', 'web-1'], env)
    b.cli(['delete', 'web-1'], { KANBAN_FILE: join(outside, 'b.json') })
    assert.equal(drop(b, env.KANBAN_FILE, b.show().notes[0].images[0]).err, '')
    assert.equal(readdirSync(b.folder).length, 1)
  },
)

test('deleting one of two cards with the same id keeps the other’s images', { skip }, () => {
  const b = setup()
  b.put('a.png', PNG)
  b.run('note', 'web-1', 'One', '--image', 'a.png')
  const data = JSON.parse(readFileSync(b.file, 'utf8'))
  data.active.push({ ...data.active[0], title: 'Twin' })
  writeFileSync(b.file, JSON.stringify(data))
  b.run('note', 'web-1', 'Two', '--image', 'a.png')
  assert.equal(readdirSync(b.folder).length, 2)
  assert.equal(b.run('delete', 'web-1').code, 0)
  const [kept] = b.card().images
  assert.deepEqual(readdirSync(b.folder), [kept.path.split('/').at(-1)])
})

test('a recorded path deletes nothing outside this board’s own folders', { skip }, () => {
  const b = setup()
  const at = (...p: string[]) => {
    const file = join(b.store, ...p)
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, PNG)
    return file
  }
  const kept = [
    at('files', 'other', 'web-1', 'a.png'),
    at('loose.png'),
    at('files', 'b', 'c.png'),
    at('files', 'b', 'web-1', 'deep', 'd.png'),
    at('files', 'b', 'web-1', 'unrecorded.png'),
  ]
  const gone = at('files', 'b', 'web-7', 'e.png')
  const paths = [
    'files/other/web-1/a.png',
    'files/b/../other/web-1/a.png',
    'files/b/../../loose.png',
    'files/../loose.png',
    'files/b/../c.png',
    'files/b/./c.png',
    'files/b//c.png',
    'files/b/web-1/deep/d.png',
    'files/b/web-1/..',
    join(b.store, 'loose.png'),
    'files/b/web-7/e.png',
    '',
    7,
  ]
  const data = JSON.parse(readFileSync(b.file, 'utf8'))
  data.active[0].images = [...paths.map((path) => ({ note: 0, path })), null, 'x']
  writeFileSync(b.file, JSON.stringify(data))
  const r = b.run('delete', 'web-1')
  assert.equal(r.err, '')
  assert.equal(r.code, 0)
  for (const f of kept) assert.ok(existsSync(f), f)
  assert.equal(existsSync(dirname(gone)), false)
})

test('when the saved board cannot be read back, no image is deleted', { skip }, () => {
  const b = setup()
  b.put('a.png', PNG)
  b.run('note', 'web-1', 'One', '--image', 'a.png')
  const [path] = b.show().notes[0].images
  writeFileSync(b.file, '{"active": [')
  assert.match(drop(b, b.file, path).err, /images were left/)
  assert.equal(readdirSync(b.folder).length, 1)
})

test(
  'when the board cannot be written, delete keeps the images and note leaves no copy',
  { skip: skip || process.getuid?.() === 0 || (WINDOWS && 'no folder mode refuses a write') },
  () => {
    const b = setup()
    b.put('a.png', PNG)
    b.run('note', 'web-1', 'One', '--image', 'a.png')
    const [before, held] = [b.raw(), readdirSync(b.folder)]
    chmodSync(b.store, 0o555)
    try {
      assert.notEqual(b.run('delete', 'web-1').code, 0)
      const r = b.run('note', 'web-1', 'Two', '--image', 'a.png')
      assert.match(r.err, /could not save the note with its image/)
    } finally {
      chmodSync(b.store, 0o755)
    }
    assert.equal(b.raw(), before)
    assert.deepEqual(readdirSync(b.folder), held)
  },
)

test('a copy the archive already names stays when the active file’s write fails', { skip }, () => {
  const b = setup()
  b.put('a.png', PNG)
  b.run('close', 'web-1')
  const code = `
import sys
sys.path.insert(0, ${JSON.stringify(dirname(CLI))})
from kanban_cli import board, cli
write = board.write_json
def failing(path, data, prefix):
    if path.endswith(".json"):
        raise OSError("disk full")
    write(path, data, prefix)
board.write_json = failing
cli.main(["note", "web-1", "Late", "--image", "a.png"])
`
  const r = b.exec(PYTHON, ['-I', '-c', code])
  assert.match(r.err, /disk full/)
  const [path] = b.show().notes[1].images
  assert.deepEqual(readFileSync(join(b.store, path)), PNG)
})
