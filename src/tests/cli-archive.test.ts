// The bundled kanban CLI's two files per board: the active file and the archive beside it, the
// commands across both, and the move of a one-file board to two files.
import './testenv'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import {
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
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import {
  command,
  exe,
  isolatedEnv,
  PYTHON,
  rawBoardFile,
  readBoardFile,
  writeProgram,
} from './testenv'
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
  const r = spawnSync(...command(CLI, args), {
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
      /is a one-file board, but the archive beside it was not made from it; nothing was changed\.\n/,
    )
    // The backup from the move cut short is named, as what it is.
    assert.match(
      stray.err,
      /b\.json\.migrated: a one-file board kept when a board here moved to two files, with 2 cards\n/,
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
    // Reopening brings the card back, notes and all. The archive keeps its copy, written before the
    // active file, so a write cut short between the two loses no card; the active file decides,
    // and the next write of the archive drops the copy.
    assert.equal(b.run('move', 'web-1', 'review').code, 0)
    assert.deepEqual(ids(b.active().active), ['web-1'])
    assert.deepEqual(ids(b.archived().cards), ['web-2', 'web-1'])
    assert.match(b.active().active[0].notes[0], /closed: Merged$/)
    assert.deepEqual(b.active().archive.ids, { done: ['web-2'], archived: [] })
    assert.equal(b.run('list', '-a').out.match(/web-1 /g)?.length, 1)
    assert.equal(b.run('note', 'web-2', 'later').code, 0)
    assert.deepEqual(ids(b.archived().cards), ['web-2'])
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
    assert.equal(b.run('session', 'web-1', '--chat', 'c-1', '--progress', 'progress').code, 0)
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
    assert.equal(b.run('set', 'web-2', 'deps', 'web-3').code, 0)
    assert.deepEqual(JSON.parse(b.run('list', '--json').out).cards[0].unmet, ['web-3'])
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
    const editor = join(b.dir, exe('editor'))
    writeProgram(
      editor,
      `#!/usr/bin/env node
const fs = require('fs')
const last = process.argv.at(-1)
const text = fs.readFileSync(last, 'utf8')
fs.writeFileSync(${JSON.stringify(join(b.dir, 'seen.json'))}, text)
fs.writeFileSync(last, text.replaceAll('"done"', '"review"').replaceAll('"pending"', '"archived"'))
`,
    )
    const r = runIn(b.dir, b.file, { EDITOR: editor }, ['edit'])
    assert.equal(r.code, 0, r.err)
    const seen = JSON.parse(readFileSync(join(b.dir, 'seen.json'), 'utf8'))
    assert.deepEqual(ids(seen.cards), ['web-2', 'web-1'])
    assert.equal('archive' in seen || 'active' in seen || 'format' in seen, false)
    assert.deepEqual(ids(b.active().active), ['web-1'])
    // web-1's copy stays in the archive, which is written first, until its next write.
    assert.deepEqual(ids(b.archived().cards), ['web-2', 'web-1'])
    assert.deepEqual(b.active().archive.ids, { done: [], archived: ['web-2'] })
    assert.deepEqual(ids(b.read().cards), ['web-1', 'web-2'])
  },
)

test(
  'edit refuses a card without an id or a project and an id on two cards, and keeps the edit',
  { skip },
  () => {
    const b = oneFile([card('web-1', 'done'), card('web-2', 'pending')])
    assert.equal(b.run('list').code, 0)
    const before = [rawBoardFile(b.file), readFileSync(b.archive, 'utf8')]
    const edit = (script: string) => {
      const editor = join(b.dir, exe('editor'))
      writeProgram(
        editor,
        `#!/usr/bin/env python3\nimport json, sys\np = sys.argv[-1]\nd = json.load(open(p))\n${script}\njson.dump(d, open(p, "w"))\n`,
      )
      const r = runIn(b.dir, b.file, { EDITOR: editor }, ['edit'])
      assert.equal(r.code, 1)
      const kept = /your edit is (\S+)$/m.exec(r.err)![1]
      rmSync(dirname(kept), { recursive: true })
      assert.deepEqual([rawBoardFile(b.file), readFileSync(b.archive, 'utf8')], before)
      return r.err
    }
    assert.match(
      edit('del d["cards"][0]["id"]'),
      /^kanban: the edited board is not valid \(a card without an id, project or status\); the board is unchanged/,
    )
    assert.match(edit('del d["cards"][1]["project"]'), /a card without an id, project or status/)
    assert.match(
      edit('d["cards"][1]["id"] = "web-2"; d["cards"][1]["status"] = "done"'),
      /\(the id web-2 is on more than one card\)/,
    )
  },
)

/** A store in a temporary folder with a linked folder, `repo`, and the CLI run there. */
function inStore() {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'kanban-archive-init-')))
  const home = join(top, 'store')
  const root = join(top, 'repo')
  mkdirSync(root)
  const run = (...args: string[]): Run => {
    try {
      return {
        out: execFileSync(...command(CLI, args), {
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
  return { top, home, root, run }
}

test('init puts back a missing board file around the archive that is still there', { skip }, () => {
  const { home, run } = inStore()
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

test(
  'a one-file board that gives an id to two cards is refused, naming the ids, with nothing changed',
  { skip },
  () => {
    const b = oneFile([
      card('web-1', 'done'),
      card('web-2', 'pending'),
      card('web-1', 'pending'),
      card('web-3', 'archived'),
      card('web-3', 'done'),
    ])
    const before = readFileSync(b.file, 'utf8')
    const r = b.run('list')
    assert.equal(r.code, 1)
    assert.match(
      r.err,
      /^kanban: \S+b\.json gives the id web-1, web-3 to more than one card; nothing was changed/,
    )
    assert.equal(readFileSync(b.file, 'utf8'), before)
    assert.equal(existsSync(b.archive) || existsSync(b.backup), false)
  },
)

test(
  'a one-file board beside an archive it was not made from is refused with what each file holds; init puts a lone archive back',
  { skip },
  () => {
    const { home, run } = inStore()
    assert.equal(run('init', 'demo').code, 0)
    assert.equal(run('add', 'web', 'One').code, 0)
    assert.equal(run('close', 'web-1').code, 0)
    // An older kanban init puts back a lost board file in the one-file format.
    const file = join(home, 'demo.json')
    const stray = JSON.stringify({
      updated: null,
      cards: [card('web-1', 'pending'), card('web-2', 'review')],
    })
    writeFileSync(file, stray)
    const r = run('add', 'web', 'New')
    assert.equal(r.code, 1)
    assert.equal(
      r.err,
      [
        `kanban: ${file} is a one-file board, but the archive beside it was not made from it; nothing was changed.`,
        `  ${file}: a board in the one-file format, with 2 cards`,
        `  ${file}.archive: the done and archived cards of a board in two files, with 1 card`,
        "Keep the one to use and move the other away. A one-file board moves to two files on its next use, once no demo.json.migrated is beside it; a lone archive gets its board back with kanban init in the board's folder.",
        '',
      ].join('\n'),
    )
    assert.equal(readFileSync(file, 'utf8'), stray)
    // A backup beside them is named too.
    writeFileSync(`${file}.migrated`, JSON.stringify({ cards: [card('web-1', 'done')] }))
    assert.match(
      run('list').err,
      /\n {2}\S+demo\.json\.migrated: a one-file board kept when a board here moved to two files, with 1 card\n/,
    )
    rmSync(`${file}.migrated`)
    // Keeping the archive: init in the board's folder gives it its board back.
    rmSync(file)
    const init = run('init')
    assert.equal(init.code, 0, init.err)
    assert.equal(run('add', 'web', 'Two').out, 'web-2\n')
  },
)

test(
  'a read lets go of the board before it prints: a reader that stalls holds up no write',
  { skip },
  async () => {
    const long = 'x'.repeat(2000)
    const b = oneFile(
      Array.from({ length: 200 }, (_, i) => card(`web-${i + 1}`, 'done', { description: long })),
    )
    assert.equal(b.run('list').code, 0)
    // The reader waits for the first bytes, then stops reading: list blocks on a full pipe until it
    // is killed.
    const reader = spawn(...command(CLI, ['list', '-a', '--json']), {
      cwd: b.dir,
      env: isolatedEnv({ KANBAN_FILE: b.file }),
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    try {
      await once(reader.stdout, 'readable')
      assert.equal(reader.exitCode, null)
      const started = Date.now()
      const r = spawnSync(...command(CLI, ['add', 'web', 'Meanwhile']), {
        cwd: b.dir,
        env: isolatedEnv({ KANBAN_FILE: b.file }),
        encoding: 'utf8',
        timeout: 10_000,
      })
      assert.equal(r.status, 0, r.stderr)
      assert.equal(r.stdout, 'web-201\n')
      assert.ok(Date.now() - started < 5000)
      assert.equal(reader.exitCode, null, 'the reader still held the pipe')
    } finally {
      reader.kill('SIGKILL')
    }
  },
)

test(
  'a save stopped before its second write leaves every card listed: a move out of the archive, a move into it, an edit both ways',
  { skip },
  () => {
    const cards = [
      card('web-1', 'done'),
      card('web-2', 'pending'),
      card('web-3', 'review'),
      card('web-4', 'archived'),
    ]
    /** Runs the CLI's main with the board's file writes stopped, as by a kill, at the second. */
    const stopped = (b: ReturnType<typeof oneFile>, args: string[], env = {}) => {
      const wrapper = join(b.dir, 'stop.py')
      writeFileSync(
        wrapper,
        [
          'import os, sys',
          '# Nothing is written into the plugin folder (cli/kanban).',
          'sys.dont_write_bytecode = True',
          'sys.path.insert(0, sys.argv[1])',
          'from kanban_cli import board',
          'from kanban_cli.cli import main',
          'real, seen = board.write_json, []',
          'def write_json(path, data, prefix):',
          '    seen.append(path)',
          '    if len(seen) == 2:',
          '        os._exit(9)',
          '    real(path, data, prefix)',
          'board.write_json = write_json',
          'main(sys.argv[2:])',
          '',
        ].join('\n'),
      )
      const r = spawnSync(PYTHON, ['-I', wrapper, dirname(realpathSync(CLI)), ...args], {
        cwd: b.dir,
        env: isolatedEnv({ KANBAN_FILE: b.file, ...env }),
        encoding: 'utf8',
      })
      assert.equal(r.status, 9, r.stderr)
      const listed = b.run('list', '-a', '--json')
      assert.equal(listed.code, 0, listed.err)
      assert.deepEqual(ids(JSON.parse(listed.out).cards).sort(), ids(cards).sort())
    }
    const fresh = () => {
      const b = oneFile(cards)
      assert.equal(b.run('list').code, 0)
      return b
    }
    stopped(fresh(), ['move', 'web-1', 'review'])
    stopped(fresh(), ['move', 'web-2', 'done'])
    const b = fresh()
    const editor = join(b.dir, exe('editor'))
    writeProgram(
      editor,
      '#!/usr/bin/env python3\nimport json, sys\np = sys.argv[-1]\nd = json.load(open(p))\nfor c in d["cards"]:\n    c["status"] = {"web-3": "done", "web-4": "pending"}.get(c["id"], c["status"])\njson.dump(d, open(p, "w"))\n',
    )
    // The edit's copy, left behind by the stop, goes in the board's own temporary folder.
    stopped(b, ['edit'], { EDITOR: editor, TMPDIR: b.dir, TEMP: b.dir, TMP: b.dir })
  },
)
