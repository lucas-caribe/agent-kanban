// The bundled kanban CLI's size field: XS, S, M, L or XL on `add --size` and `set <id> size`
// (lower case is accepted and stored in upper case), shown by show and --json always, and by list,
// the default view, the add hint and `prime cards` only on a board whose sizes are on (`kanban
// sizes on`); a board without sizes is left as it was.
import './testenv'
import { spawnSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { isolatedEnv, readBoardFile, rawBoardFile } from './testenv'
import { findCli } from './worker'

const CLI = findCli()
const skip = !existsSync(CLI)

/** A board file with `cards` on it (moved to two files by a first read), and the CLI run against it. */
function boardOf(cards: object[] = [], top: object = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kanban-sz-'))
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify({ updated: null, ...top, cards }))
  const runWith = (env: Record<string, string>, ...args: string[]) => {
    const r = spawnSync(CLI, args, {
      cwd: dir,
      env: isolatedEnv({ KANBAN_FILE: file, ...env }),
      encoding: 'utf8',
    })
    return { out: r.stdout, err: r.stderr, code: r.status as number }
  }
  const run = (...args: string[]) => runWith({}, ...args)
  assert.equal(run('list').code, 0)
  return { dir, run, runWith, raw: () => rawBoardFile(file), read: () => readBoardFile(file) }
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

test('sizes prints off by default, on and off set it, and list --json carries it', { skip }, () => {
  const b = boardOf([card()])
  assert.equal(b.run('sizes').out, 'sizes: off\n')
  assert.equal(JSON.parse(b.run('list', '--json').out).sizes, false)
  assert.equal(b.run('sizes', 'on').out, 'sizes: on\n')
  assert.equal(b.read().sizes, true)
  assert.equal(b.run('sizes').out, 'sizes: on\n')
  assert.equal(JSON.parse(b.run('list', '--json').out).sizes, true)
  assert.equal(b.run('sizes', 'off').out, 'sizes: off\n')
  assert.equal('sizes' in b.read(), false)
  assert.equal(JSON.parse(b.run('list', '--json').out).sizes, false)
  for (const bad of [['maybe'], ['on', 'off'], ['ON']]) {
    const r = b.run('sizes', ...bad)
    assert.equal(r.code, 1, bad.join(' '))
    assert.match(r.err, /kanban sizes \[on\|off\]/)
  }
  assert.equal('sizes' in b.read(), false)
})

test('the sizes flag survives writes, the move to two files and edit', { skip }, () => {
  // A board in the one-file format with sizes on moves to two files with the flag.
  const b = boardOf([card(), card({ id: 'web-2', title: 'Second', status: 'done' })], {
    sizes: true,
  })
  assert.equal(b.read().sizes, true)
  assert.equal(b.run('sizes').out, 'sizes: on\n')
  for (const args of [
    ['add', 'web', 'New', '--model', 'opus'],
    ['set', 'web-1', 'title', 'Renamed'],
    ['move', 'web-1', 'progress'],
    ['note', 'web-1', 'a note'],
    ['close', 'web-1', 'done it'],
    ['phase', 'web', 'add', 'One'],
  ]) {
    assert.equal(b.run(...args).code, 0, args.join(' '))
    assert.equal(b.read().sizes, true, args.join(' '))
  }
  // edit: an editor that renames a card keeps the flag.
  const editor = join(b.dir, 'editor.sh')
  writeFileSync(editor, '#!/bin/sh\nsed -i "s/Second/Edited/" "$1"\n')
  chmodSync(editor, 0o755)
  assert.equal(b.runWith({ EDITOR: editor }, 'edit').code, 0)
  assert.equal(b.read().sizes, true)
  assert.ok(b.read().cards.some((c: any) => c.title === 'Edited'))
  assert.equal(b.run('sizes').out, 'sizes: on\n')
})

/** Two registered boards, a and b, in a store of their own, with the CLI run in the folder of a. */
function twoBoards() {
  const home = mkdtempSync(join(tmpdir(), 'kanban-sz-home-'))
  const dirs = { a: join(home, 'fa'), b: join(home, 'fb') }
  mkdirSync(dirs.a)
  mkdirSync(dirs.b)
  const store = join(home, 'store')
  const run = (cwd: string, ...args: string[]) => {
    const r = spawnSync(CLI, args, {
      cwd,
      env: isolatedEnv({ KANBAN_HOME: store, KANBAN_FILE: undefined }),
      encoding: 'utf8',
    })
    return { out: r.stdout, err: r.stderr, code: r.status as number }
  }
  assert.equal(run(dirs.a, 'init', 'a').code, 0)
  assert.equal(run(dirs.b, 'init', 'b').code, 0)
  return { dirs, run }
}

test('sizes honours --board, and prime cards follows the board it names', { skip }, () => {
  const { dirs, run } = twoBoards()
  assert.equal(run(dirs.a, '--board', 'b', 'sizes', 'on').out, 'sizes: on\n')
  assert.equal(run(dirs.a, 'sizes').out, 'sizes: off\n')
  assert.equal(run(dirs.b, 'sizes').out, 'sizes: on\n')
  // From a's folder: its own board has them off, board b has them on.
  assert.equal(/Size/.test(run(dirs.a, 'prime', 'cards').out), false)
  assert.match(run(dirs.a, '--board', 'b', 'prime', 'cards').out, /^- Size \(--size\)/m)
  // From b's folder: the folder's board is b, --board a turns them off.
  assert.match(run(dirs.b, 'prime', 'cards').out, /^- Size \(--size\)/m)
  assert.equal(/Size/.test(run(dirs.b, '--board', 'a', 'prime', 'cards').out), false)
  // A folder with no board, and an unknown board name.
  const none = mkdtempSync(join(tmpdir(), 'kanban-sz-none-'))
  const r = run(none, 'prime', 'cards')
  assert.equal(r.code, 0)
  assert.equal(/Size/.test(r.out), false)
  assert.equal(run(dirs.a, '--board', 'zzz', 'prime', 'cards').code, 1)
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
    const b = boardOf([], { sizes: true })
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
    for (const top of [{}, { sizes: true }]) {
      const b = boardOf([], top)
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
    assert.equal('sizes' in b.read(), false)
    assert.match(b.run('list').out, /web-1 {2}progress {2}sonnet {2}Renamed/)
  },
)
