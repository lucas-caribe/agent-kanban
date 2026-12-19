// The bundled kanban CLI's size field: XS, S, M, L or XL on `add --size` and `set <id> size`
// (lower case is accepted and stored in upper case), shown by list, show, the default view and
// --json, and a board without sizes left as it was.
import './testenv'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { isolatedEnv, readBoardFile, rawBoardFile } from './testenv'
import { findCli } from './worker'

const CLI = findCli()
const skip = !existsSync(CLI)

/** A board file with `cards` on it (moved to two files by a first read), and the CLI run against it. */
function boardOf(cards: object[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'kanban-size-'))
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify({ updated: null, cards }))
  const run = (...args: string[]): { out: string; err: string; code: number } => {
    const r = spawnSync(CLI, args, {
      cwd: dir,
      env: isolatedEnv({ KANBAN_FILE: file }),
      encoding: 'utf8',
    })
    return { out: r.stdout, err: r.stderr, code: r.status as number }
  }
  assert.equal(run('list').code, 0)
  return { run, raw: () => rawBoardFile(file), read: () => readBoardFile(file) }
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

test('list, show, the default view and --json carry the size next to the model', { skip }, () => {
  const b = boardOf([
    card({ size: 'M', status: 'progress' }),
    card({ id: 'web-2', title: 'No size', model: 'haiku' }),
    card({ id: 'web-3', title: 'No model either', model: undefined, status: 'review' }),
  ])
  const list = b.run('list').out
  assert.match(list, /^ {2}web-1 {2}progress {2}sonnet {2}M {2}Stale PR label$/m)
  assert.match(list, /^ {2}web-2 {2}pending {2}haiku {2}- {2}No size$/m)
  assert.match(list, /^ {2}web-3 {2}review {2}- {2}- {2}No model either$/m)
  assert.match(b.run().out, /^ {2}web-1 {2}progress {2}sonnet {2}M {2}Stale PR label$/m)

  const show = b.run('show', 'web-1').out
  assert.match(show, /^status: progress\nmodel: sonnet\nsize: M\n/m)
  assert.equal(/^size:/m.test(b.run('show', 'web-2').out), false)

  const cards = JSON.parse(b.run('list', '--json').out).cards
  assert.equal(cards.find((c: any) => c.id === 'web-1').size, 'M')
  assert.equal(cards.find((c: any) => c.id === 'web-2').size, null)
  assert.equal(JSON.parse(b.run('show', 'web-1', '--json').out).size, 'M')
  assert.equal(JSON.parse(b.run('show', 'web-2', '--json').out).size, null)
})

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
    assert.match(b.run('list').out, /web-1 {2}progress {2}sonnet {2}- {2}Renamed/)
  },
)

test(
  'add without a size adds the card, writes no key and says on stderr how to set one',
  { skip },
  () => {
    const b = boardOf()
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
    // A size: nothing about it on stderr.
    r = b.run('add', 'web', 'Three', '--model', 'sonnet', '--size', 'S')
    assert.equal(r.err, '')
  },
)

test('the usage and the guide name the size', { skip }, () => {
  const b = boardOf()
  assert.match(b.run('-h').out, /\[--model m\] \[--size s\]/)
  assert.match(b.run('prime', 'cards').out, /--model <model> --size <size>/)
  assert.match(b.run('prime', 'cards').out, /^- Size \(--size\): a rough estimate/m)
})
