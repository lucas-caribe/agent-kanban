// The bundled kanban CLI's delete command: removes a card from either file, refuses an unknown id
// and a card another card names in deps or parent, and leaves the project's phases.
import './testenv'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { command, isolatedEnv, rawBoardFile, readBoardFile } from './testenv'
import { findCli } from '../worker'

const CLI = findCli()
const skip = !existsSync(CLI)

type Run = { out: string; err: string; code: number }

const card = (id: string, status: string, extra: object = {}) => ({
  id,
  project: id.replace(/-\d+$/, ''),
  title: `Card ${id}`,
  status,
  notes: [],
  ...extra,
})

const PHASES = { web: { phases: [{ n: 1, name: 'One' }], current: 1 } }

/** A board file with `cards` on it, read once so it is in the two-file format, and the CLI run on it. */
function boardOf(cards: object[]) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kanban-delete-')))
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify({ updated: 'then', projects: PHASES, cards }))
  const run = (...args: string[]): Run => {
    const r = spawnSync(...command(CLI, args), {
      cwd: dir,
      env: isolatedEnv({ KANBAN_FILE: file }),
      encoding: 'utf8',
    })
    return { out: r.stdout, err: r.stderr, code: r.status ?? -1 }
  }
  assert.equal(run('list').code, 0)
  return {
    run,
    raw: () => rawBoardFile(file),
    read: () => readBoardFile(file),
    active: () => JSON.parse(rawBoardFile(file).split('\n---\n')[0]),
    archive: () => JSON.parse(rawBoardFile(file).split('\n---\n')[1]),
  }
}

const listed = (b: ReturnType<typeof boardOf>) =>
  b.run('list', '-a', '--json').out.trim().split('\n').join('')

const idsOf = (b: ReturnType<typeof boardOf>): string[] =>
  JSON.parse(listed(b)).cards.map((c: { id: string }) => c.id)

test('delete removes an active card from list -a and the active file', { skip }, () => {
  const b = boardOf([card('web-1', 'pending'), card('web-2', 'progress'), card('web-3', 'done')])
  const r = b.run('delete', 'web-2')
  assert.equal(r.code, 0)
  assert.equal(r.out, 'web-2: deleted\n')
  assert.deepEqual(idsOf(b), ['web-1', 'web-3'])
  assert.deepEqual(
    b.active().active.map((c: { id: string }) => c.id),
    ['web-1'],
  )
})

test('delete removes a done or archived card from the archive and its summary', { skip }, () => {
  for (const status of ['done', 'archived']) {
    const b = boardOf([
      card('web-1', 'pending', { repo: 'site' }),
      card('web-2', status, { repo: 'site' }),
      card('api-1', status, { repo: 'api' }),
    ])
    const r = b.run('delete', 'api-1')
    assert.equal(r.out, 'api-1: deleted\n')
    assert.deepEqual(idsOf(b), ['web-1', 'web-2'])
    assert.deepEqual(
      b.archive().cards.map((c: { id: string }) => c.id),
      ['web-2'],
    )
    const summary = b.active().archive
    assert.deepEqual(summary.ids[status], ['web-2'])
    assert.deepEqual(
      summary.counts.map((row: unknown[]) => row[0]),
      ['web'],
    )
    assert.deepEqual(Object.keys(summary.repos), ['web'])
  }
})

test('delete refuses an unknown id and changes nothing', { skip }, () => {
  const b = boardOf([card('web-1', 'pending'), card('web-2', 'done')])
  const before = b.raw()
  const r = b.run('delete', 'web-9')
  assert.notEqual(r.code, 0)
  assert.equal(r.err.trim(), 'kanban: no card web-9')
  assert.equal(b.raw(), before)
})

test('delete refuses a card named in deps or parent, in either file', { skip }, () => {
  const cases: [string, object[], string][] = [
    [
      'active deps',
      [card('web-1', 'pending'), card('web-2', 'pending', { deps: ['web-1'] })],
      'kanban: web-1 is named by web-2 (by deps); clear it with kanban set first',
    ],
    [
      'archived deps',
      [card('web-1', 'pending'), card('web-2', 'done', { deps: ['web-1', 'web-3'] })],
      'kanban: web-1 is named by web-2 (by deps); clear it with kanban set first',
    ],
    [
      'parent',
      [card('web-1', 'done'), card('web-2', 'pending', { parent: 'web-1' })],
      'kanban: web-1 is named by web-2 (by parent); clear it with kanban set first',
    ],
    [
      'several',
      [
        card('web-1', 'pending'),
        card('web-2', 'pending', { deps: ['web-1'], parent: 'web-1' }),
        card('web-3', 'archived', { parent: 'web-1' }),
      ],
      'kanban: web-1 is named by web-2 (by deps and parent), web-3 (by parent); clear it with kanban set first',
    ],
  ]
  for (const [name, cards, message] of cases) {
    const b = boardOf(cards)
    const before = b.raw()
    const r = b.run('delete', 'web-1')
    assert.notEqual(r.code, 0, name)
    assert.equal(r.err.trim(), message, name)
    assert.equal(b.raw(), before, name)
  }
})

test('delete takes a card that lists itself in deps', { skip }, () => {
  const b = boardOf([card('web-1', 'pending', { deps: ['web-1'], parent: 'web-1' })])
  assert.equal(b.run('delete', 'web-1').out, 'web-1: deleted\n')
  assert.deepEqual(idsOf(b), [])
})

test('--board <name> delete works from outside the board folder', { skip }, () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'kanban-delete-board-')))
  const home = join(top, 'store')
  const root = join(top, 'root')
  const outside = join(top, 'outside')
  mkdirSync(root)
  mkdirSync(outside)
  const run = (cwd: string, ...args: string[]): Run => {
    const r = spawnSync(...command(CLI, args), {
      cwd,
      env: isolatedEnv({ KANBAN_HOME: home }),
      encoding: 'utf8',
    })
    return { out: r.stdout, err: r.stderr, code: r.status ?? -1 }
  }
  assert.equal(run(root, 'init').code, 0)
  assert.equal(run(root, 'add', 'web', 'One').out, 'web-1\n')
  const r = run(outside, '--board', 'root', 'delete', 'web-1')
  assert.equal(r.err, '')
  assert.equal(r.out, 'web-1: deleted\n')
  assert.equal(run(root, 'list', '-a').out.includes('web-1'), false)
})

test(
  'delete with no id or two ids prints the usage and changes nothing; -h prints it too',
  {
    skip,
  },
  () => {
    const b = boardOf([card('web-1', 'pending'), card('web-2', 'done')])
    const before = b.raw()
    for (const args of [['delete'], ['delete', 'web-1', 'web-2']]) {
      const r = b.run(...args)
      assert.notEqual(r.code, 0, args.join(' '))
      assert.match(r.err, /^ {2}kanban delete <id>/)
      assert.equal(b.raw(), before)
    }
    const h = b.run('delete', '-h')
    assert.equal(h.code, 0)
    assert.match(h.out, /^ {2}kanban delete <id>/)
    assert.equal(b.raw(), before)
  },
)

test('the project keeps its phases when its last card is deleted', { skip }, () => {
  const b = boardOf([card('web-1', 'done', { phase: 1 })])
  assert.equal(b.run('delete', 'web-1').code, 0)
  assert.deepEqual(b.active().projects, PHASES)
  assert.deepEqual(b.active().archive.counts, [])
})

test('a deleted card id is never given to a new card', { skip }, () => {
  for (const status of ['pending', 'done']) {
    const b = boardOf([card('web-1', 'pending'), card('web-3', status)])
    assert.equal(b.run('delete', 'web-3').out, 'web-3: deleted\n')
    assert.deepEqual(b.active().deleted, ['web-3'])
    assert.equal(b.run('add', 'web', 'Next').out, 'web-4\n', status)
    assert.deepEqual(b.active().deleted, ['web-3'])
  }
})
