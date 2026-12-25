// The bundled kanban CLI's refusals of a mistyped command: a short message, exit 1, nothing changed.
import './testenv'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { command, isolatedEnv, readBoardFile, rawBoardFile } from './testenv'
import { findCli } from '../worker'

const CLI = findCli()
const skip = !existsSync(CLI)

const card = (extra: object = {}) => ({
  id: 'web-1',
  project: 'web',
  title: 'Stale PR label',
  status: 'pending',
  check: 'it holds',
  notes: [],
  ...extra,
})

/** A board with web-1 pending and web-2 done, and the CLI run against it. */
function board() {
  const dir = mkdtempSync(join(tmpdir(), 'kanban-refusals-'))
  const file = join(dir, 'b.json')
  const cards = [card(), card({ id: 'web-2', status: 'done' })]
  writeFileSync(file, JSON.stringify({ updated: null, cards }))
  const run = (...args: string[]): { out: string; err: string; code: number } => {
    try {
      const out = execFileSync(...command(CLI, args), {
        cwd: dir,
        env: isolatedEnv({ KANBAN_FILE: file, EDITOR: 'false' }),
        encoding: 'utf8',
        stdio: 'pipe',
      })
      return { out, err: '', code: 0 }
    } catch (e: any) {
      return { out: String(e.stdout), err: String(e.stderr), code: e.status as number }
    }
  }
  assert.equal(run('list').code, 0)
  return { run, raw: () => rawBoardFile(file), read: () => readBoardFile(file) }
}

/** Runs each command, which must exit 1 with a message that starts as given, and save nothing. */
function refuses(cases: [string[], string][]) {
  const b = board()
  const before = b.raw()
  for (const [args, lead] of cases) {
    const r = b.run(...args)
    const what = JSON.stringify(args)
    assert.equal(r.code, 1, what)
    assert.equal(r.out, '', what)
    assert.equal(r.err.split('\n')[0], lead, what)
    assert.equal(b.raw(), before, what)
  }
  return b
}

const needs = (what: string) => `kanban: ${what}; nothing was changed`

test('a missing word is named, with the usage', { skip }, () => {
  const cases: [string[], string][] = [
    [['show'], needs('show needs a card id')],
    [['show', '--json'], needs('show needs a card id')],
    [['move'], needs('move needs a card id and a status')],
    [['move', 'web-1'], needs('move needs a status')],
    [['set'], needs('set needs a card id and a field')],
    [['set', 'web-1'], needs('set needs a field')],
    [['close'], needs('close needs a card id')],
    [['note'], needs('note needs a card id and a text')],
    [['note', 'web-1'], needs('note needs a text')],
    [['add'], needs('add needs a project and a title')],
    [['add', 'web'], needs('add needs a title')],
    [['phase'], needs('phase needs a project')],
    [['phase', 'web', 'add'], needs('phase add needs a name')],
    [['phase', 'web', 'rename'], needs('phase rename needs a phase and a new name')],
    [['phase', 'web', 'rename', '1'], needs('phase rename needs a new name')],
    [['phase', 'web', 'current'], needs('phase current needs a phase')],
    [['session', 'web-1', '--terminal'], needs('--terminal needs a value')],
    [['session', 'web-1', '--', '--progress'], needs('--progress needs a value')],
    [['link'], needs('link needs a board name')],
  ]
  const b = refuses(cases)
  for (const [args] of cases) {
    const { err } = b.run(...args)
    assert.match(err, new RegExp(`(usage: |  )kanban ${args[0]}`), JSON.stringify(args))
  }
})

test('set without a value never clears the field', { skip }, () => {
  // On Windows the message also says how PowerShell 5.1 passes an empty value.
  const windows = ` (Windows PowerShell 5.1 drops it, so write '""' there)`
  const clear =
    '. To clear a field, give an empty value: ""' + (process.platform === 'win32' ? windows : '')
  const value = (field: string) => needs(`set needs a value for ${field}`)
  const b = refuses([
    [['set', 'web-1', 'check'], value('check') + clear],
    [['set', 'web-1', 'deps', '--'], value('deps') + clear],
    [['set', 'web-1', 'title'], value('title')],
    [['set', 'web-1', 'project'], value('project')],
  ])
  // The panel clears a size with an empty value of its own.
  assert.equal(b.run('set', 'web-1', 'check', '').code, 0)
  assert.equal(b.run('set', 'web-1', 'size', '').code, 0)
})

test('list refuses a status that does not exist', { skip }, () => {
  const lead = 'kanban: status is one of progress, review, blocked, pending, archived, done'
  refuses([
    [['list', '-s', 'bogus'], lead],
    [['list', '-s', ''], lead],
  ])
})

test('a card never loses its project', { skip }, () => {
  refuses([
    [['set', 'web-1', 'project', ''], needs('a card needs a project')],
    [['set', 'web-1', 'project', '  '], needs('a card needs a project')],
    [['add', ''], 'kanban: a card needs a project; nothing was added'],
    [['add', '', 'A title'], 'kanban: a card needs a project; nothing was added'],
  ])
})

test('an unknown option is refused, not swallowed', { skip }, () => {
  const not = (word: string, cmd: string) =>
    `kanban: "${word}" is not an option of ${cmd}; nothing was changed`
  const dash = '. Text that starts with a dash goes after --'
  const b = refuses([
    [['add', 'web', '--json flag', 'x'], not('--json flag', 'add') + dash],
    [['add', 'web', 'x', '--modle', 'haiku'], not('--modle', 'add') + dash],
    [['add', 'web', 'x', '--model=haiku'], not('--model=haiku', 'add') + dash],
    [['add', 'web', 'x', '-p', 'web'], not('-p', 'add') + dash],
    [['add', 'web', 'x', '--model'], 'kanban: --model needs a value'],
    [['list', '--project', 'web'], not('--project', 'list')],
    [['list', '-x'], not('-x', 'list')],
    [['show', 'web-1', '--jsn'], not('--jsn', 'show')],
    [['where', '--json'], not('--json', 'where')],
    [['edit', '--force'], not('--force', 'edit')],
  ])
  assert.equal(b.run('add', 'web', '-', '--', '--json flag').code, 0)
  assert.equal(b.read().cards.find((c: any) => c.id === 'web-3').title, '- --json flag')
  assert.equal(b.run('list', '--p', 'web', '--s', 'done', '-a').code, 0)
})
