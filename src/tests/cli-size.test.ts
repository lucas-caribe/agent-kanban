// The bundled kanban CLI's size field: XS, S, M, L or XL on `add --size` and `set <id> size`
// (lower case is accepted and stored in upper case), shown by show and --json always, and by list,
// the default view, the add hint and `prime cards` only when the store's sizes are on (`kanban
// sizes on`, kept in the store's .settings.json for every board); a board without sizes is left as
// it was.
import './testenv'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { command, isolatedEnv, rawBoardFile, readBoardFile } from './testenv'
import { findCli } from '../worker'

const CLI = findCli()
const skip = !existsSync(CLI)

/** A board file with `cards` on it (moved to two files by a first read), and the CLI run against it. */
function boardOf(cards: object[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'kanban-sz-'))
  const home = join(dir, 'store')
  mkdirSync(home)
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify({ updated: null, cards }))
  const runWith = (env: Record<string, string>, ...args: string[]) => {
    const r = spawnSync(...command(CLI, args), {
      cwd: dir,
      env: isolatedEnv({ KANBAN_HOME: home, KANBAN_FILE: file, ...env }),
      encoding: 'utf8',
    })
    return { out: r.stdout, err: r.stderr, code: r.status as number }
  }
  const run = (...args: string[]) => runWith({}, ...args)
  assert.equal(run('list').code, 0)
  return { dir, home, run, runWith, raw: () => rawBoardFile(file), read: () => readBoardFile(file) }
}

const card = (extra: object = {}) => ({
  id: 'web-1',
  project: 'web',
  title: 'Stale PR label',
  status: 'pending',
  model: 'sonnet',
  notes: [],
  ...extra,
})

const SIZES = ['XS', 'S', 'M', 'L', 'XL']
const MESSAGE = 'kanban: size is one of XS, S, M, L, XL\n'

test(
  'add --size takes each of XS, S, M, L and XL, and lower case is stored in upper case',
  { skip },
  () => {
    const b = boardOf()
    for (const size of SIZES) {
      assert.equal(
        b.run('add', 'web', `Work ${size}`, '--model', 'opus', '--size', size).code,
        0,
        size,
      )
    }
    assert.equal(b.run('add', 'web', 'Lower', '--size', 'xl').code, 0)
    assert.equal(b.run('add', 'web', 'Padded', '--size', ' m ').code, 0)
    assert.deepEqual(
      b.read().cards.map((c: any) => c.size),
      [...SIZES, 'XL', 'M'],
    )
  },
)

test('add --size refuses anything else and adds no card', { skip }, () => {
  const b = boardOf([card()])
  const before = b.raw()
  for (const size of ['XXL', 'medium', '2', 'SM', 'x s']) {
    const r = b.run('add', 'web', 'Other', '--size', size)
    assert.equal(r.code, 1, size)
    assert.equal(r.err, MESSAGE)
    assert.equal(r.out, '')
  }
  assert.equal(b.raw(), before)
})

test('set size takes each size, normalises case and clears on an empty value', { skip }, () => {
  const b = boardOf([card()])
  for (const size of SIZES) {
    assert.equal(b.run('set', 'web-1', 'size', size).code, 0, size)
    assert.equal(b.read().cards[0].size, size)
  }
  assert.equal(b.run('set', 'web-1', 'size', 'l').code, 0)
  assert.equal(b.read().cards[0].size, 'L')
  assert.equal(b.run('set', 'web-1', 'size', '').code, 0)
  assert.equal('size' in b.read().cards[0], false)
  assert.equal(JSON.parse(b.run('show', 'web-1', '--json').out).size, null)
  // Clearing a card that has none changes nothing.
  assert.equal(b.run('set', 'web-1', 'size', '').code, 0)
  assert.equal('size' in b.read().cards[0], false)
})

test('set size refuses anything else and leaves the board as it was', { skip }, () => {
  const b = boardOf([card({ size: 'M' })])
  const before = b.raw()
  for (const size of ['XXL', 'big', '3']) {
    const r = b.run('set', 'web-1', 'size', size)
    assert.equal(r.code, 1, size)
    assert.equal(r.err, MESSAGE)
  }
  assert.equal(b.raw(), before)
  assert.equal(b.read().cards[0].size, 'M')
})

const LINE = /^ {2}web-1 {2}progress {2}sonnet {2}M {2}Stale PR label$/m
const PLAIN = /^ {2}web-1 {2}progress {2}sonnet {2}Stale PR label$/m

test('list and the default view print the size column only with sizes on', { skip }, () => {
  const b = boardOf([
    card({ size: 'M', status: 'progress' }),
    card({ id: 'web-2', title: 'No size', model: 'haiku' }),
    card({ id: 'web-3', title: 'No model either', model: undefined, status: 'review' }),
  ])
  assert.match(b.run('list').out, PLAIN)
  assert.match(b.run().out, PLAIN)
  assert.match(b.run('list').out, /^ {2}web-2 {2}pending {2}haiku {2}No size$/m)
  assert.equal(b.run('sizes', 'on').code, 0)
  const list = b.run('list').out
  assert.match(list, LINE)
  assert.match(list, /^ {2}web-2 {2}pending {2}haiku {2}- {2}No size$/m)
  assert.match(list, /^ {2}web-3 {2}review {2}- {2}- {2}No model either$/m)
  assert.match(b.run().out, LINE)
  assert.equal(b.run('sizes', 'off').code, 0)
  assert.match(b.run('list').out, PLAIN)
})

test(
  'show prints a size that is set, and --json carries it, whatever the board says',
  { skip },
  () => {
    const b = boardOf([
      card({ size: 'M', status: 'progress' }),
      card({ id: 'web-2', title: 'No size', model: 'haiku' }),
    ])
    for (const state of ['off', 'on']) {
      assert.equal(b.run('sizes', state).code, 0)
      assert.match(b.run('show', 'web-1').out, /^status: progress\nmodel: sonnet\nsize: M\n/m)
      assert.equal(/^size:/m.test(b.run('show', 'web-2').out), false)
      const cards = JSON.parse(b.run('list', '--json').out).cards
      assert.equal(cards.find((c: any) => c.id === 'web-1').size, 'M')
      assert.equal(cards.find((c: any) => c.id === 'web-2').size, null)
      assert.equal(JSON.parse(b.run('show', 'web-1', '--json').out).size, 'M')
      assert.equal(JSON.parse(b.run('show', 'web-2', '--json').out).size, null)
    }
  },
)

const settingsOf = (home: string) => join(home, '.settings.json')

test('sizes is off by default with no .settings.json, and on and off set it', { skip }, () => {
  const b = boardOf([card()])
  assert.equal(b.run('sizes').out, 'sizes: off\n')
  assert.equal(existsSync(settingsOf(b.home)), false)
  assert.equal(JSON.parse(b.run('list', '--json').out).sizes, false)
  assert.equal(b.run('sizes', 'on').out, 'sizes: on\n')
  assert.deepEqual(JSON.parse(readFileSync(settingsOf(b.home), 'utf8')), { sizes: true })
  assert.equal(b.run('sizes').out, 'sizes: on\n')
  assert.equal(JSON.parse(b.run('list', '--json').out).sizes, true)
  assert.equal(b.run('sizes', 'off').out, 'sizes: off\n')
  assert.deepEqual(JSON.parse(readFileSync(settingsOf(b.home), 'utf8')), {})
  assert.equal(JSON.parse(b.run('list', '--json').out).sizes, false)
  for (const bad of [['maybe'], ['on', 'off'], ['ON']]) {
    const r = b.run('sizes', ...bad)
    assert.equal(r.code, 1, bad.join(' '))
    assert.match(r.err, /kanban sizes \[on\|off\]/)
  }
  assert.equal(b.run('sizes').out, 'sizes: off\n')
})

test('a settings file that cannot be read counts as off', { skip }, () => {
  const b = boardOf()
  for (const text of ['not json', '[]', '{"sizes": "yes"}']) {
    writeFileSync(settingsOf(b.home), text)
    assert.equal(b.run('sizes').out, 'sizes: off\n', text)
  }
})

test('the setting survives board writes and is not kept in the board', { skip }, () => {
  const b = boardOf([card(), card({ id: 'web-2', title: 'Second', status: 'done' })])
  assert.equal(b.run('sizes', 'on').code, 0)
  for (const args of [
    ['add', 'web', 'New', '--model', 'opus'],
    ['set', 'web-1', 'title', 'Renamed'],
    ['move', 'web-1', 'progress'],
    ['note', 'web-1', 'a note'],
    ['close', 'web-1', 'done it'],
    ['phase', 'web', 'add', 'One'],
  ]) {
    assert.equal(b.run(...args).code, 0, args.join(' '))
    assert.equal(b.run('sizes').out, 'sizes: on\n', args.join(' '))
  }
  assert.equal('sizes' in b.read(), false)
})

/** Two registered boards, a and b, in a store of their own, with the CLI run in a folder. */
function twoBoards() {
  const home = mkdtempSync(join(tmpdir(), 'kanban-sz-home-'))
  const dirs = { a: join(home, 'fa'), b: join(home, 'fb') }
  mkdirSync(dirs.a)
  mkdirSync(dirs.b)
  const store = join(home, 'store')
  const run = (cwd: string, ...args: string[]) => {
    const r = spawnSync(...command(CLI, args), {
      cwd,
      env: isolatedEnv({ KANBAN_HOME: store, KANBAN_FILE: undefined }),
      encoding: 'utf8',
    })
    return { out: r.stdout, err: r.stderr, code: r.status as number }
  }
  assert.equal(run(dirs.a, 'init', 'a').code, 0)
  assert.equal(run(dirs.b, 'init', 'b').code, 0)
  return { home, store, dirs, run }
}

test(
  'sizes applies to every board of the store, from any folder, and takes no --board',
  { skip },
  () => {
    const { dirs, run } = twoBoards()
    const none = mkdtempSync(join(tmpdir(), 'kanban-sz-none-'))
    // A folder with no board can set it and read it.
    assert.equal(run(none, 'sizes').out, 'sizes: off\n')
    assert.equal(run(none, 'sizes', 'on').out, 'sizes: on\n')
    assert.equal(run(dirs.a, 'sizes').out, 'sizes: on\n')
    assert.equal(run(dirs.b, 'sizes').out, 'sizes: on\n')
    for (const d of [dirs.a, dirs.b]) {
      assert.equal(run(d, 'add', 'p', 'T', '--model', 'main').code, 0)
      assert.match(run(d, 'list').out, /p-1 {2}pending {2}main {2}- {2}T/)
      assert.equal(JSON.parse(run(d, 'list', '--json').out).sizes, true)
    }
    // --board is refused, before or after, and changes nothing.
    for (const args of [
      ['--board', 'b', 'sizes', 'off'],
      ['--board=b', 'sizes'],
    ]) {
      const r = run(dirs.a, ...args)
      assert.equal(r.code, 1)
      assert.equal(r.err, 'kanban: sizes takes no --board; the setting is for every board\n')
    }
    assert.equal(run(dirs.a, 'sizes').out, 'sizes: on\n')
    assert.equal(run(dirs.a, 'sizes', 'off').out, 'sizes: off\n')
    assert.match(run(dirs.b, 'list').out, /p-1 {2}pending {2}main {2}T/)
  },
)

test(
  'prime cards follows the store setting, from any folder; prime ignores --board',
  { skip },
  () => {
    const { dirs, run } = twoBoards()
    const none = mkdtempSync(join(tmpdir(), 'kanban-sz-none-'))
    for (const d of [dirs.a, none]) assert.equal(/Size/.test(run(d, 'prime', 'cards').out), false)
    assert.equal(run(dirs.a, 'sizes', 'on').code, 0)
    for (const d of [dirs.a, dirs.b, none]) {
      assert.match(run(d, 'prime', 'cards').out, /^- Size \(--size\)/m)
    }
    // --board changes nothing: any name, even an unknown one, is ignored as before.
    assert.match(run(dirs.a, '--board', 'b', 'prime', 'cards').out, /^- Size \(--size\)/m)
    assert.equal(run(dirs.a, '--board', 'zzz', 'prime', 'cards').code, 0)
    assert.equal(run(dirs.a, 'sizes', 'off').code, 0)
    assert.equal(/Size/.test(run(dirs.b, '--board', 'a', 'prime', 'cards').out), false)
  },
)

test('a board named settings is left alone by sizes, which keeps its own file', { skip }, () => {
  const { store, run } = twoBoards()
  const folder = mkdtempSync(join(tmpdir(), 'kanban-sz-set-'))
  assert.equal(run(folder, 'init', 'settings').code, 0)
  assert.equal(run(folder, 'add', 'p', 'Kept', '--model', 'main').code, 0)
  const file = join(store, 'settings.json')
  const before = readFileSync(file, 'utf8')
  assert.equal(run(folder, 'sizes', 'on').out, 'sizes: on\n')
  assert.equal(readFileSync(file, 'utf8'), before)
  assert.deepEqual(JSON.parse(readFileSync(join(store, '.settings.json'), 'utf8')), { sizes: true })
  // The board still lists and takes commands, with the size column now on.
  assert.match(run(folder, 'list').out, /p-1 {2}pending {2}main {2}- {2}Kept/)
  assert.equal(run(folder, 'add', 'p', 'More', '--model', 'main', '--size', 'S').code, 0)
  assert.equal(run(folder, 'sizes', 'off').out, 'sizes: off\n')
  assert.deepEqual(
    JSON.parse(run(folder, 'list', '--json').out).cards.map((c: any) => c.title),
    ['Kept', 'More'],
  )
  assert.match(readFileSync(file, 'utf8'), /"Kept"/)
})

test(
  'with sizes off the add hint, the guide and the usage lines say nothing of sizes',
  { skip },
  () => {
    const b = boardOf()
    let r = b.run('add', 'web', 'One', '--model', 'sonnet')
    assert.equal(r.code, 0)
    assert.equal(r.out, 'web-1\n')
    assert.equal(r.err, '')
    const cards = b.run('prime', 'cards').out
    assert.equal(/size/i.test(cards), false)
    // add --size and set size still work, and show prints the size.
    r = b.run('add', 'web', 'Two', '--model', 'sonnet', '--size', 'l')
    assert.equal(r.err, '')
    assert.equal(b.run('set', 'web-1', 'size', 'XS').code, 0)
    assert.match(b.run('show', 'web-1').out, /^size: XS$/m)
    assert.match(b.run('show', 'web-2').out, /^size: L$/m)
    assert.equal(b.run('add', 'web', 'Three', '--size', 'huge').code, 1)
  },
)

test(
  'with sizes on add says on stderr how to set a size, and prime cards ends with the bullet',
  { skip },
  () => {
    const b = boardOf()
    assert.equal(b.run('sizes', 'on').code, 0)
    let r = b.run('add', 'web', 'One', '--model', 'sonnet')
    assert.equal(r.code, 0)
    assert.equal(r.out, 'web-1\n')
    assert.match(
      r.err,
      /^kanban: web-1 has no size; set one with .+ set web-1 size <size> \(.+ prime cards gives the sizes\)\n$/,
    )
    assert.equal('size' in b.read().cards[0], false)
    r = b.run('add', 'web', 'Two', '--model', 'sonnet', '--size', '')
    assert.match(r.err, /web-2 has no size/)
    r = b.run('add', 'web', 'Three', '--model', 'sonnet', '--size', 'S')
    assert.equal(r.err, '')
    const cards = b.run('prime', 'cards').out
    const bullet = cards.indexOf('- Size (--size): a rough estimate of the whole effort')
    assert.ok(bullet > cards.indexOf('- Model (--model)'))
    // Last in the list, before the line about where the folder stands.
    assert.match(cards.slice(bullet), /Set it on every card\.\n\nHere \(/)
    // The add and set usage lines are the same with sizes on or off.
    assert.equal(cards.includes('--size'), true)
    assert.equal(cards.split('\n').slice(0, 7).join('\n').includes('--size'), false)
  },
)

test(
  'the usage names the size and the sizes command, and prime never mentions sizes',
  { skip },
  () => {
    for (const state of ['off', 'on']) {
      const b = boardOf()
      assert.equal(b.run('sizes', state).code, 0)
      const help = b.run('-h').out
      assert.match(help, /\[--model m\] \[--size s\]/)
      assert.match(help, /^ {2}kanban sizes \[on\|off\] /m)
      assert.match(b.run('sizes', '-h').out, /kanban sizes \[on\|off\]/)
      assert.equal(/size/i.test(b.run('prime').out), false)
      assert.equal(/size/i.test(b.run('prime', 'phases').out), false)
    }
  },
)

test(
  'a board written before sizes existed loads, lists and takes set, move and note',
  { skip },
  () => {
    const b = boardOf([card(), card({ id: 'web-2', title: 'Second' })])
    assert.equal(b.run('list').code, 0)
    assert.equal(b.run('set', 'web-1', 'title', 'Renamed').code, 0)
    assert.equal(b.run('move', 'web-1', 'progress').code, 0)
    assert.equal(b.run('note', 'web-2', 'a note').code, 0)
    const cards = b.read().cards
    assert.equal(cards[0].title, 'Renamed')
    assert.equal(cards[0].status, 'progress')
    assert.equal(cards[1].notes.length, 1)
    assert.equal(
      cards.some((c: any) => 'size' in c),
      false,
    )
    assert.match(b.run('list').out, /web-1 {2}progress {2}sonnet {2}Renamed/)
  },
)
