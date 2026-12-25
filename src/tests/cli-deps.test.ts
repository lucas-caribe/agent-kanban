// The bundled kanban CLI's deps rule: the ids of cards on the board, refused anything else by
// `add --deps` and `set <id> deps`, and old deps on a board left alone.
import './testenv'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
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
  const dir = mkdtempSync(join(tmpdir(), 'kanban-deps-'))
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify({ updated: null, cards }))
  const run = (...args: string[]): { out: string; err: string; code: number } => {
    try {
      return {
        out: execFileSync(...command(CLI, args), {
          cwd: dir,
          env: isolatedEnv({ KANBAN_FILE: file }),
          encoding: 'utf8',
          stdio: 'pipe',
        }),
        err: '',
        code: 0,
      }
    } catch (e: any) {
      return { out: String(e.stdout), err: String(e.stderr), code: e.status as number }
    }
  }
  assert.equal(run('list').code, 0)
  return {
    run,
    raw: () => rawBoardFile(file),
    read: () => readBoardFile(file),
  }
}

const card = (extra: object = {}) => ({
  id: 'web-1',
  project: 'web',
  title: 'Stale PR label',
  status: 'pending',
  notes: [],
  ...extra,
})

/** web-1 pending, web-2 done (in the archive after the first read), api-1 of another project. */
const cards = () => [
  card(),
  card({ id: 'web-2', status: 'done' }),
  card({ id: 'api-1', project: 'api' }),
  card({ id: 'web-3' }),
]

const ADD_TAIL =
  'on this board; nothing was added. --deps takes the ids of cards on this board that the new card waits on, comma separated (kanban list shows them; add a missing card before this one). The ticket the work comes from goes in --ref, and anything it waits on outside the board in --description.'
const setTail = (id: string) =>
  `on this board; nothing was changed. A card's deps are the ids of cards on this board it waits on (kanban set ${id} deps <id>,<id>; kanban list shows them, and kanban add makes a missing one). The ticket the work comes from goes in its ref (kanban set ${id} ref <ticket>), and anything it waits on outside the board in its description (set replaces the description, so keep its text).`
const REFUSED: [string, string][] = [
  ['CAMP-2310', 'no card "CAMP-2310"'],
  ['after web-1', 'no card "after web-1"'],
  ['web-99', 'no card "web-99"'],
  ['web-1,CAMP-2310, after web-1', 'no cards "CAMP-2310", "after web-1"'],
]

test('add --deps and set deps refuse a non-card and save nothing', { skip }, () => {
  for (const [deps, lead] of REFUSED) {
    const b = boardOf(cards())
    const before = b.raw()
    const added = b.run('add', 'web', 'Other work', '--deps', deps)
    assert.notEqual(added.code, 0, deps)
    assert.equal(added.err.trim(), `kanban: ${lead} ${ADD_TAIL}`)
    assert.equal(b.raw(), before, deps)
    const set = b.run('set', 'web-3', 'deps', deps)
    assert.notEqual(set.code, 0, deps)
    assert.equal(set.err.trim(), `kanban: ${lead} ${setTail('web-3')}`)
    assert.equal(b.raw(), before, deps)
  }
})

test('a refused add uses up no id', { skip }, () => {
  const b = boardOf(cards())
  assert.notEqual(b.run('add', 'web', 'Other work', '--deps', 'CAMP-2310').code, 0)
  assert.equal(b.run('add', 'web', 'Other work').out.trim(), 'web-4')
})

test(
  'deps accept a pending card, an archived done card and a card of another project',
  { skip },
  () => {
    const b = boardOf(cards())
    assert.equal(b.run('add', 'web', 'Other work', '--deps', 'web-1,web-2,api-1').code, 0)
    assert.deepEqual(b.read().cards.find((c: any) => c.id === 'web-4').deps, [
      'web-1',
      'web-2',
      'api-1',
    ])
    assert.equal(b.run('set', 'web-3', 'deps', 'web-2,api-1').code, 0)
    assert.deepEqual(b.read().cards.find((c: any) => c.id === 'web-3').deps, ['web-2', 'api-1'])
  },
)

test('whitespace around deps is ignored and empty items are dropped', { skip }, () => {
  const b = boardOf(cards())
  assert.equal(b.run('add', 'web', 'Other work', '--deps', ' web-1 , web-2 ,,').code, 0)
  assert.deepEqual(b.read().cards.find((c: any) => c.id === 'web-4').deps, ['web-1', 'web-2'])
  assert.equal(b.run('set', 'web-3', 'deps', 'web-1, api-1').code, 0)
  assert.deepEqual(b.read().cards.find((c: any) => c.id === 'web-3').deps, ['web-1', 'api-1'])
})

test('repeated ids are stored once, first occurrence kept', { skip }, () => {
  const b = boardOf(cards())
  assert.equal(b.run('add', 'web', 'Other work', '--deps', 'web-2, web-1,web-2,web-1').code, 0)
  assert.deepEqual(b.read().cards.find((c: any) => c.id === 'web-4').deps, ['web-2', 'web-1'])
  assert.equal(b.run('set', 'web-3', 'deps', 'web-1,web-1').code, 0)
  assert.deepEqual(b.read().cards.find((c: any) => c.id === 'web-3').deps, ['web-1'])
})

test('an empty value clears the deps', { skip }, () => {
  const b = boardOf([card(), card({ id: 'web-3', deps: ['web-1'] })])
  assert.equal(b.run('set', 'web-3', 'deps', '').code, 0)
  assert.deepEqual(b.read().cards[1].deps, [])
})

test('a card cannot wait on itself', { skip }, () => {
  const b = boardOf(cards())
  const before = b.raw()
  const set = b.run('set', 'web-3', 'deps', 'web-1,web-3')
  assert.notEqual(set.code, 0)
  assert.equal(
    set.err.trim(),
    'kanban: web-3 cannot wait on itself; nothing was changed. Its deps name other cards.',
  )
  assert.equal(b.raw(), before)
})

test('a card with old deps still loads and takes other changes', { skip }, () => {
  const b = boardOf([card({ deps: ['CAMP-2310'] })])
  assert.deepEqual(JSON.parse(b.run('show', 'web-1', '--json').out).deps, ['CAMP-2310'])
  assert.match(b.run('show', 'web-1').out, /CAMP-2310/)
  assert.equal(b.run('list').code, 0)
  assert.deepEqual(JSON.parse(b.run('list', '--json').out).cards[0].unmet, ['CAMP-2310'])
  assert.ok(
    !b.run().out.includes('web-1'),
    'a card waiting on an unknown dep stays out of the default view',
  )
  assert.equal(b.run('note', 'web-1', 'a note').code, 0)
  assert.equal(b.run('move', 'web-1', 'progress').code, 0)
  assert.equal(b.run('set', 'web-1', 'title', 'New title').code, 0)
  const c = b.read().cards[0]
  assert.equal(c.title, 'New title')
  assert.equal(c.status, 'progress')
  assert.deepEqual(c.deps, ['CAMP-2310'])
})

test('add --parent and set parent refuse a non-card and the card itself', { skip }, () => {
  const b = boardOf([...cards(), card({ id: 'web-4', parent: 'gone-1' })])
  const before = b.raw()
  const add = b.run('add', 'web', 'x', '--parent', 'web-99')
  assert.equal(add.code, 1)
  assert.match(add.err, /^kanban: no card "web-99" on this board; nothing was added\. --parent /)
  const set = b.run('set', 'web-1', 'parent', 'web-99')
  assert.equal(set.code, 1)
  assert.match(set.err, /^kanban: no card "web-99" on this board; nothing was changed\. /)
  const self = b.run('set', 'web-1', 'parent', 'web-1')
  assert.equal(self.code, 1)
  assert.match(self.err, /^kanban: web-1 cannot be its own parent; nothing was changed\./)
  assert.equal(b.raw(), before)
})

test(
  'a parent may be an archived or done card, clears, and an old one blocks nothing',
  { skip },
  () => {
    const b = boardOf([...cards(), card({ id: 'web-4', parent: 'gone-1' })])
    const parent = (id: string) => b.read().cards.find((c: any) => c.id === id).parent
    assert.equal(b.run('set', 'web-1', 'parent', ' web-2 ').code, 0)
    assert.equal(parent('web-1'), 'web-2')
    assert.equal(b.run('add', 'web', 'x', '--parent', 'web-2').code, 0)
    assert.equal(b.run('set', 'web-1', 'parent', '').code, 0)
    assert.equal(parent('web-1'), '')
    assert.equal(b.run('note', 'web-4', 'still works').code, 0)
    assert.equal(b.run('set', 'web-4', 'title', 'Renamed').code, 0)
    assert.equal(parent('web-4'), 'gone-1')
  },
)
