// The bundled kanban CLI's two files per board: the active file and the archive beside it, the
// commands across both, and the move of a one-file board to two files.
import './testenv'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { isolatedEnv, rawBoardFile, readBoardFile } from './testenv'
import { findCli } from './worker'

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

/** A board file in the one-file format with `cards` on it, and the CLI run against it. */
function oneFile(cards: object[], extra: object = {}) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'kanban-archive-')))
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify({ updated: 'then', ...extra, cards }, null, 2))
  const run = (...args: string[]): Run => runIn(dir, file, {}, args)
  return {
    dir,
    file,
    archive: `${file}.archive`,
    backup: `${file}.migrated`,
    run,
    active: () => JSON.parse(readFileSync(file, 'utf8')),
    archived: () => JSON.parse(readFileSync(`${file}.archive`, 'utf8')),
    read: () => readBoardFile(file),
  }
}

function runIn(cwd: string, file: string, env: Record<string, string>, args: string[]): Run {
  const r = spawnSync(CLI, args, {
    cwd,
    env: isolatedEnv({ KANBAN_FILE: file, ...env }),
    encoding: 'utf8',
  })
  return { out: r.stdout, err: r.stderr, code: r.status ?? -1 }
}

const ids = (cards: { id: string }[]) => cards.map((c) => c.id)

test(
  'the first command moves a one-file board to two files: nothing lost, the old file kept as the backup',
  { skip },
  () => {
    const cards = [
      card('web-1', 'done', { repo: 'site-api', phase: 1 }),
      card('web-2', 'pending'),
      card('web-3', 'archived'),
      card('orca-1', 'progress'),
      card('web-4', 'done', { repo: 'Site-API, site-ui' }),
    ]
    const b = oneFile(cards, { projects: { web: { phases: [{ n: 1, name: 'One' }], current: 1 } } })
    const old = readFileSync(b.file, 'utf8')
    const r = b.run('list')
    assert.equal(r.code, 0, r.err)
    assert.match(r.err, /moved the board .*b\.json to two files: 2 cards stay, 3 done or archived/)
    // The backup is the old file itself.
    assert.equal(readFileSync(b.backup, 'utf8'), old)
    const active = b.active()
    assert.deepEqual(Object.keys(active), ['format', 'updated', 'projects', 'active', 'archive'])
    assert.equal(active.format, 2)
    assert.equal(active.updated, 'then')
    assert.equal('cards' in active, false, 'a one-file reader finds no cards list')
    assert.deepEqual(ids(active.active), ['web-2', 'orca-1'])
    assert.deepEqual(ids(b.archived().cards), ['web-1', 'web-3', 'web-4'])
    assert.equal(b.archived().format, 2)
    assert.deepEqual(active.archive, {
      ids: { done: ['web-1', 'web-4'], archived: ['web-3'] },
      counts: [
        ['web', null, 1, 1],
        ['web', 1, 1, 0],
      ],
      repos: { web: { 'site-api': 2, 'site-ui': 1 } },
    })
    // Every card is where it was, in one file or the other.
    assert.deepEqual(ids(b.read().cards).sort(), ids(cards).sort())
    // A second run changes nothing and says nothing.
    const before = rawBoardFile(b.file)
    const again = b.run('list', '-a')
    assert.equal(again.err, '')
    assert.equal(rawBoardFile(b.file), before)
  },
)

test(
  'a move to two files cut short is done again; any other one-file board beside an archive is refused',
  { skip },
  () => {
    // Cut short: the backup links the board file and the archive is written, the board file not yet.
    const b = oneFile([card('web-1', 'done'), card('web-2', 'pending')])
    linkSync(b.file, b.backup)
    writeFileSync(b.archive, JSON.stringify({ format: 2, updated: null, cards: [] }))
    const r = b.run('list', '-a')
    assert.equal(r.code, 0, r.err)
    assert.deepEqual(ids(b.archived().cards), ['web-1'])
    assert.deepEqual(ids(b.active().active), ['web-2'])

    // A board in the one-file format written beside the archive (an older kanban init putting back
    // a missing board) is never moved again: it would reuse the archive's ids and lose its cards.
    writeFileSync(b.file, JSON.stringify({ updated: null, cards: [card('web-1', 'pending')] }))
    const before = rawBoardFile(b.file)
    const stray = b.run('add', 'web', 'New')
    assert.equal(stray.code, 1)
    assert.match(
      stray.err,
      /is a one-file board, but the archive .* beside it was not made from it; nothing was changed/,
    )
    assert.equal(rawBoardFile(b.file), before)

    // A backup already there that is another file is never replaced.
    const c = oneFile([card('web-1', 'pending')])
    writeFileSync(c.backup, 'mine')
    const kept = c.run('list')
    assert.equal(kept.code, 1)
    assert.match(kept.err, /b\.json\.migrated already exists; nothing was changed/)
    assert.equal(readFileSync(c.backup, 'utf8'), 'mine')
    assert.equal(existsSync(c.archive), false)
  },
)

test('a newer format, a missing archive and a file that is no board are refused', { skip }, () => {
  const b = oneFile([card('web-1', 'pending')])
  assert.equal(b.run('list').code, 0)
  const active = b.active()
  writeFileSync(b.file, JSON.stringify({ ...active, format: 3 }))
  assert.match(
    b.run('list').err,
    /is in format 3, newer than this kanban reads \(2\); update Agent Kanban/,
  )
  writeFileSync(b.file, JSON.stringify(active))
  const archive = readFileSync(b.archive, 'utf8')
  writeFileSync(b.archive, JSON.stringify({ format: 3, cards: [] }))
  assert.match(b.run('list', '-a').err, /is in format 3, newer than this kanban reads/)
  rmSync(b.archive)
  const missing = b.run('list')
  assert.equal(missing.code, 1)
  assert.match(missing.err, /the archive of .* is missing/)
  writeFileSync(b.archive, archive)
  writeFileSync(b.file, '[]')
  assert.match(b.run('list').err, /is not a board file/)
})

test(
  'close and move to done or archived put the card in the archive; a move back brings it out',
  { skip },
  () => {
    const b = oneFile([card('web-1', 'progress'), card('web-2', 'pending')])
    assert.equal(b.run('close', 'web-1', 'Merged').code, 0)
    assert.deepEqual(ids(b.active().active), ['web-2'])
    assert.deepEqual(ids(b.archived().cards), ['web-1'])
    assert.deepEqual(b.active().archive.ids, { done: ['web-1'], archived: [] })
    assert.equal(b.run('move', 'web-2', 'archived').code, 0)
    assert.deepEqual(ids(b.archived().cards), ['web-1', 'web-2'])
    assert.deepEqual(b.active().active, [])
    // A move between done and archived stays in the archive.
    assert.equal(b.run('move', 'web-2', 'done').code, 0)
    assert.deepEqual(b.active().archive.ids, { done: ['web-1', 'web-2'], archived: [] })
    // Reopening brings the card back, notes and all.
    assert.equal(b.run('move', 'web-1', 'review').code, 0)
    assert.deepEqual(ids(b.active().active), ['web-1'])
    assert.deepEqual(ids(b.archived().cards), ['web-2'])
    assert.match(b.active().active[0].notes[0], /closed: Merged$/)
    assert.deepEqual(b.active().archive.ids, { done: ['web-2'], archived: [] })
  },
)

test(
  'show, note, set and session reach a card in the archive; list reads the archive only for -a or -s',
  { skip },
  () => {
    const b = oneFile([card('web-1', 'done'), card('web-2', 'pending'), card('web-3', 'archived')])
    assert.match(b.run('show', 'web-1').out, /status: done/)
    assert.equal(JSON.parse(b.run('show', 'web-3', '--json').out).status, 'archived')
    assert.equal(b.run('note', 'web-1', 'Later').code, 0)
    assert.match(b.archived().cards[0].notes[0], /Later$/)
    assert.equal(b.run('set', 'web-1', 'repo', 'api').code, 0)
    assert.deepEqual(b.active().archive.repos, { web: { api: 1 } })
    assert.equal(b.run('set', 'web-1', 'project', 'orca').code, 0)
    assert.deepEqual(b.active().archive.counts, [
      ['orca', null, 1, 0],
      ['web', null, 0, 1],
    ])
    assert.equal(b.run('session', 'web-1', '--chat', 'c-1', '--progress').code, 0)
    assert.equal(b.archived().cards[0].status, 'done', 'a done card stays done')
    assert.equal(b.archived().cards[0].sessions[0].chat, 'c-1')
    assert.equal(b.run('note', 'web-9', 'x').code, 1)

    const list = (...args: string[]) =>
      b
        .run('list', ...args)
        .out.split('\n')
        .filter((l) => l.startsWith('  '))
        .map((l) => l.trim().split(/\s+/)[0])
    assert.deepEqual(list(), ['web-2'])
    assert.deepEqual(list('-a').sort(), ['web-1', 'web-2', 'web-3'])
    assert.deepEqual(list('-s', 'done'), ['web-1'])
    assert.deepEqual(list('-s', 'archived'), ['web-3'])
    // Plain list and the default view never read the archive.
    const archive = readFileSync(b.archive, 'utf8')
    writeFileSync(b.archive, '{')
    assert.deepEqual(list(), ['web-2'])
    assert.equal(b.run().code, 0)
    assert.equal(b.run('list', '-a').code, 1)
    writeFileSync(b.archive, archive)
  },
)

test('ids are never given twice: add numbers past the archive too', { skip }, () => {
  const b = oneFile([card('web-1', 'pending'), card('web-2', 'pending')])
  assert.equal(b.run('close', 'web-2').code, 0)
  assert.equal(b.run('add', 'web', 'Next').out, 'web-3\n')
  assert.equal(b.run('move', 'web-3', 'archived').code, 0)
  assert.equal(b.run('add', 'web', 'After').out, 'web-4\n')
})

test(
  'deps count as met once their card is done in the archive: next up, unmet and linkCards',
  { skip },
  () => {
    const b = oneFile([
      card('web-1', 'progress'),
      card('web-2', 'pending', { deps: ['web-1'], parent: 'web-3' }),
      card('web-3', 'archived'),
    ])
    assert.ok(!b.run().out.includes('web-2'), 'web-2 waits on web-1')
    assert.deepEqual(JSON.parse(b.run('list', '--json').out).cards[1].unmet, ['web-1'])
    assert.equal(b.run('close', 'web-1').code, 0)
    assert.match(b.run().out, /web-2 {2}pending/)
    const listed = JSON.parse(b.run('list', '--json').out)
    assert.deepEqual(listed.cards[0].unmet, [])
    assert.deepEqual(listed.archive, {
      counts: [['web', null, 1, 1]],
      repos: {},
    })
    const shown = JSON.parse(b.run('show', 'web-2', '--json').out)
    assert.deepEqual(shown.linkCards, [
      { id: 'web-1', title: 'Card web-1', status: 'done' },
      { id: 'web-3', title: 'Card web-3', status: 'archived' },
    ])
    // An archived dep is not done.
    assert.equal(b.run('set', 'web-2', 'deps', 'web-3,web-9').code, 0)
    assert.deepEqual(JSON.parse(b.run('list', '--json').out).cards[0].unmet, ['web-3', 'web-9'])
  },
)

test('phase counts take the archive: done counts, totals and finished phases', { skip }, () => {
  const b = oneFile(
    [
      card('web-1', 'done', { phase: 1 }),
      card('web-2', 'archived', { phase: 1 }),
      card('web-3', 'done'),
      card('web-4', 'pending'),
    ],
    {
      projects: {
        web: {
          phases: [
            { n: 1, name: 'One' },
            { n: 2, name: 'Two' },
          ],
          current: 2,
        },
      },
    },
  )
  assert.deepEqual(b.run('phase', 'web').out.trim().split('\n'), [
    '1  One  done  1/1 done',
    '2  Two  current  1/2 done',
  ])
})

test(
  'edit opens the whole board as one file and puts each card back where its status belongs',
  { skip },
  () => {
    const b = oneFile([card('web-1', 'done'), card('web-2', 'pending')])
    assert.equal(b.run('list').code, 0)
    const editor = join(b.dir, 'editor.sh')
    writeFileSync(
      editor,
      `#!/bin/sh\nfor last; do :; done\ncp "$last" "$(dirname "$0")/seen.json"\nsed -i 's/"done"/"review"/; s/"pending"/"archived"/' "$last"\n`,
    )
    chmodSync(editor, 0o755)
    const r = runIn(b.dir, b.file, { EDITOR: editor }, ['edit'])
    assert.equal(r.code, 0, r.err)
    const seen = JSON.parse(readFileSync(join(b.dir, 'seen.json'), 'utf8'))
    assert.deepEqual(ids(seen.cards), ['web-2', 'web-1'])
    assert.equal('archive' in seen || 'active' in seen || 'format' in seen, false)
    assert.deepEqual(ids(b.active().active), ['web-1'])
    assert.deepEqual(ids(b.archived().cards), ['web-2'])
    assert.deepEqual(b.active().archive.ids, { done: [], archived: ['web-2'] })
  },
)

test('init puts back a missing board file around the archive that is still there', { skip }, () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'kanban-archive-init-')))
  const home = join(top, 'store')
  const root = join(top, 'repo')
  mkdirSync(root)
  const run = (...args: string[]): Run => {
    try {
      return {
        out: execFileSync(CLI, args, {
          cwd: root,
          env: isolatedEnv({ KANBAN_HOME: home }),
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
  assert.equal(run('init', 'demo').code, 0)
  const file = join(home, 'demo.json')
  assert.deepEqual(JSON.parse(readFileSync(`${file}.archive`, 'utf8')).cards, [])
  assert.equal(run('add', 'web', 'One').code, 0)
  assert.equal(run('close', 'web-1').code, 0)
  rmSync(file)
  const r = run('init')
  assert.equal(r.code, 0, r.err)
  assert.match(r.out, /kept its archive .*demo\.json\.archive, with 1 card\n/)
  assert.equal(run('add', 'web', 'Two').out, 'web-2\n')
  assert.ok(statSync(`${file}.archive`).size > 0)
})
