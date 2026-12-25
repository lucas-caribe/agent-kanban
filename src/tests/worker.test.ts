// Runs src/worker.ts's activate(orca) over a mock host, with a stub kanban CLI.
import './testenv'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
  utimesSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test as nodeTest } from 'node:test'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { exe, WINDOWS, writeProgram, writePython } from './testenv'
import { shownPath } from '../send'
import * as main from '../worker'

/** The CLI bundled in the plugin folder, which the worker runs. */
const REAL = main.findCli()
// Most tests run a stand-in CLI, handed to activate(); the one real-CLI test and the init test use REAL.
const STUBS = mkdtempSync(join(tmpdir(), 'kanban-stub-'))
const CLI = join(STUBS, 'kanban')
/** The stand-in interpreter every stand-in CLI runs under: it refuses a run without `-I`. */
const PYTHON = writePython(STUBS)
/** The store every test registers its folders in (each test uses its own folders and names). */
const STORE = mkdtempSync(join(tmpdir(), 'kanban-store-'))
// No test reaches Orca's own CLI (null: none found), so no real chat is ever listed or sent to.
const stubbed = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) =>
    main.default(orca, CLI, STORE, null, undefined, PYTHON),
}
const real = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) =>
    main.default(orca, main.findCli(), STORE, null),
}

/** Registers `root` in `store` as `name` with `board` as its board file's content; answers the board file. */
function register(
  root: string,
  board: string = '{}',
  name: string = basename(root),
  store: string = STORE,
): string {
  const registry = join(store, 'registry.json')
  const all = existsSync(registry) ? JSON.parse(readFileSync(registry, 'utf8')) : {}
  writeFileSync(registry, JSON.stringify({ ...all, [realpathSync(root)]: name }))
  const file = join(store, `${name}.json`)
  writeFileSync(file, board)
  return file
}

type Ws = {
  id: string
  kind: 'worktree' | 'folder'
  name: string
  path: string
  branch: string | null
  hostId: string | null
  project?: string | null
  projectId?: string | null
}
/** A host whose focused workspace is `focus()` among `workspaces`. */
function hostOf(
  workspaces: Ws[],
  focus: () => string,
  results: Record<string, (params: any) => unknown> = {},
) {
  return mockHost({
    results: {
      'workspace.readContext': () => ({
        workspaceId: focus(),
        branch: '',
        displayName: focus(),
        terminals: [],
      }),
      'workspace.list': () => ({ workspaces, truncated: false }),
      ...results,
    },
  })
}
/** A host focused on the local folder workspace `dir`. */
const hostAt = (dir: string, results: Record<string, (params: any) => unknown> = {}) =>
  hostOf(
    [{ id: 'w', kind: 'folder', name: 'w', path: dir, branch: null, hostId: 'local' }],
    () => 'w',
    results,
  )

test('lists cards, shows one, refuses a bad id and reads the mtime when the file moves', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-'))
  const file = register(dir)
  const bin = CLI
  writeProgram(
    bin,
    `#!/usr/bin/env node\nconsole.log(process.argv[2] === 'list' ? '{"updated":"u","cards":[{"id":"a-1"}]}' : '{"id":"a-1"}')\n`,
  )
  // Settings no longer pick the board or the CLI: these stored values are ignored.
  const host = mockHost({
    settings: { boardPath: '/bin/false', boardFile: '/elsewhere/board.json' },
    results: {
      'workspace.readContext': () => ({
        workspaceId: 'w',
        branch: '',
        displayName: 'w',
        terminals: [],
      }),
      'workspace.list': () => ({
        workspaces: [
          { id: 'w', kind: 'folder', name: 'w', path: dir, branch: null, hostId: 'local' },
        ],
        truncated: false,
      }),
    },
  })
  const worker = await mountWorker(stubbed, { host })
  const list: any = await worker.request('kanban.list')
  assert.equal(list.cards[0].id, 'a-1')
  assert.equal(list.updated, 'u')
  assert.equal(list.board.file, file)
  const shown: any = await worker.request('kanban.show', { id: 'a-1' })
  assert.equal(shown.card.id, 'a-1')
  assert.match(shown.card.rev, /^[0-9a-f]{8}(\.[0-9a-f]{8}){2}$/)
  await assert.rejects(() => worker.request('kanban.show', { id: '--x' }))
  utimesSync(file, new Date(), new Date(Date.now() + 5000))
  assert.notEqual(((await worker.request('kanban.mtime')) as any).mtime, list.mtime)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

/** The worker over the stand-in CLI, running it under the interpreter command `python`. */
const under = (python: string) => ({
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) =>
    main.default(orca, CLI, STORE, null, undefined, python),
})

const posixTest = (name: string, skipped: string, run: () => Promise<void>) =>
  nodeTest(name, { skip: WINDOWS && skipped }, run)

posixTest(
  'the CLI runs in isolated mode under an interpreter found through PATH',
  'the worker finds a Python itself (src/tests/python.test.ts)',
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'board-'))
    register(dir)
    writeProgram(
      CLI,
      `#!/usr/bin/env node\nconsole.log('{"updated":"u","cards":[{"id":"a-1"}]}')\n`,
    )
    // A name no machine has, so no python3 earlier on the worker's search path can answer for it.
    const name = `kanban-python-${process.pid}`
    const bin = mkdtempSync(join(tmpdir(), 'board-python-bin-'))
    writePython(bin, name)
    const path = process.env.PATH
    process.env.PATH = `${bin}${delimiter}${path ?? ''}`
    try {
      const worker = await mountWorker(under(name), { host: hostAt(dir) })
      const list: any = await worker.request('kanban.list')
      assert.equal(list.cards[0].id, 'a-1')
      await worker.deactivate()
    } finally {
      process.env.PATH = path
    }
  },
)

test('with no interpreter on PATH the panel is told Agent Kanban needs python3 on PATH', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-'))
  register(dir)
  writeProgram(CLI, `#!/usr/bin/env node\nconsole.log('{"updated":"u","cards":[]}')\n`)
  const worker = await mountWorker(under(`kanban-no-such-python-${process.pid}`), {
    host: hostAt(dir),
  })
  await assert.rejects(
    () => worker.request('kanban.list'),
    /Agent Kanban needs (python3|Python 3\.10 or later) on PATH/,
  )
  await worker.deactivate()
})

test("a start logs once where Orca's command-line tool is, or where Orca runs from without one, and on Windows its Python", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-'))
  register(dir)
  writeProgram(CLI, `#!/usr/bin/env node\nconsole.log('{"updated":"u","cards":[]}')\n`)
  const pythonLines = WINDOWS ? [`Python: python, at ${shownPath(PYTHON)}`] : []
  const orcaAt = (bin: string | null, log?: (line: string) => void) => ({
    ...main,
    default: (orca: Parameters<typeof main.default>[0]) =>
      main.default(log ? { ...orca, log } : orca, CLI, STORE, bin, undefined, PYTHON),
  })
  for (const [bin, line] of [
    [join(homedir(), 'orca app', 'orca'), "Orca's command-line tool: ~/orca app/orca"],
    [null, `Orca's command-line tool was not found; Orca runs from ${shownPath(process.execPath)}`],
  ] as const) {
    const worker = await mountWorker(orcaAt(bin), { host: hostAt(dir) })
    await worker.request('kanban.agents')
    await worker.request('kanban.list')
    const found = worker.logs.filter((l) => /^(Orca's command-line tool|Python)/.test(l))
    assert.deepEqual(found.sort(), [line, ...pythonLines])
    await worker.deactivate()
  }
  // A log that fails leaves the worker running.
  const broken = orcaAt(null, () => {
    throw new Error('no log')
  })
  const worker = await mountWorker(broken, { host: hostAt(dir) })
  assert.deepEqual(((await worker.request('kanban.list')) as any).cards, [])
  await worker.deactivate()
})

/** A stub CLI and a host focused on a fresh folder with a registered board. */
async function pollSetup() {
  const dir = mkdtempSync(join(tmpdir(), 'board-'))
  const file = register(dir)
  writeProgram(CLI, `#!/usr/bin/env node\nconsole.log('{"updated":"u","cards":[]}')\n`)
  const host = hostAt(dir)
  const worker = await mountWorker(stubbed, { host })
  return { dir, file, host, worker }
}
const focusCalls = (host: ReturnType<typeof mockHost>) =>
  host.callsOf('workspace.readContext').length + host.callsOf('workspace.list').length

test('kanban.mtime with no input answers for the focused workspace', async () => {
  const { file, host, worker } = await pollSetup()
  const before = focusCalls(host)
  const a: any = await worker.request('kanban.mtime')
  assert.equal(a.board, file)
  assert.equal(a.mtime, Math.floor(statSync(file).mtimeMs))
  assert.ok(focusCalls(host) > before)
  await worker.deactivate()
})

test('writes: validates, passes text verbatim as one argument, posts the change', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-w-'))
  register(dir)
  const log = join(dir, 'calls.json')
  const bin = CLI
  // A stand-in CLI: records each call's argv, answers list and show.
  writeProgram(
    bin,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push(a); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
const card = { id: 'a-1', project: 'a', title: 't', status: 'pending', model: null, ref: null, repo: null, deps: [], check: null, parent: null, notes: [], verdict: null }
if (a[0] === 'list') console.log(JSON.stringify({ updated: 'u', cards: [card] }))
else if (a[0] === 'show' && a[1] === card.id) console.log(JSON.stringify(card))
else if (a[0] === 'show') { console.error('kanban: no card ' + a[1]); process.exit(1) }
`,
  )
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  const calls = () =>
    JSON.parse(readFileSync(log, 'utf8')).filter((a: string[]) => !['list', 'show'].includes(a[0]))
  const board = ((await worker.request('kanban.list')) as any).board.file as string
  for (const t of ['--json', '-a', '-x --y', 'plain'])
    await worker.request('kanban.note', { id: 'a-1', text: t, board })
  await worker.request('kanban.move', { id: 'a-1', status: 'review', board })
  await worker.request('kanban.close', { id: 'a-1', verdict: '-p', board })
  assert.deepEqual(calls(), [
    ['note', 'a-1', '--', '--json'],
    ['note', 'a-1', '--', '-a'],
    ['note', 'a-1', '--', '-x --y'],
    ['note', 'a-1', '--', 'plain'],
    ['move', 'a-1', 'review'],
    ['close', 'a-1', '--', '-p'],
  ])
  const before = calls().length
  await assert.rejects(() =>
    worker.request('kanban.move', { id: 'a-1', status: 'nope' as any, board }),
  )
  await assert.rejects(() => worker.request('kanban.note', { id: 'a-1', text: '   ', board }))
  await assert.rejects(() =>
    worker.request('kanban.close', { id: 'a-1', verdict: 5 as any, board }),
  )
  await assert.rejects(() =>
    worker.request('kanban.close', { id: 'a-1', verdict: 'x'.repeat(5000), board }),
  )
  await assert.rejects(() => worker.request('kanban.note', { id: 'zz-9', text: 'x', board }))
  await assert.rejects(() => worker.request('kanban.note', { id: '-a', text: 'x', board }))
  // Only a board this worker resolved itself: never a path a page made up, nor none.
  await assert.rejects(
    () => worker.request('kanban.note', { id: 'a-1', text: 'x', board: join(STORE, 'other.json') }),
    /Unknown board/,
  )
  await assert.rejects(
    () => worker.request('kanban.note', { id: 'a-1', text: 'x' } as any),
    /Unknown board/,
  )
  assert.equal(calls().length, before)
  assert.equal(worker.posts.filter((p) => p.event === 'kanban.changed').length, 6)
  // A blank verdict closes with no text and no --.
  await worker.request('kanban.close', { id: 'a-1', verdict: '', board })
  await worker.request('kanban.close', { id: 'a-1', verdict: '  \n ', board })
  assert.deepEqual(calls().slice(before), [
    ['close', 'a-1'],
    ['close', 'a-1'],
  ])
  await worker.deactivate()
})

test("sizes: the list carries the store's switch, which moves the mtime, and kanban.setSize runs set <id> size", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-s-'))
  const file = register(dir)
  const log = join(dir, 'calls.json')
  const settings = join(STORE, '.settings.json')
  // A stand-in CLI: records each call's argv, answers list (with the store's switch) and show.
  writeProgram(
    CLI,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push(a); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
const on = fs.existsSync(${JSON.stringify(settings)}) && JSON.parse(fs.readFileSync(${JSON.stringify(settings)})).sizes === true
const card = { id: 'a-1', project: 'a', title: 't', status: 'pending', model: null, size: 'M', ref: null, repo: null, deps: [], check: null, parent: null, notes: [], verdict: null }
if (a[0] === 'list') console.log(JSON.stringify({ updated: 'u', ...(on ? { sizes: true } : {}), cards: [card] }))
else if (a[0] === 'show') console.log(JSON.stringify(card))
`,
  )
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  try {
    const off: any = await worker.request('kanban.list')
    assert.equal('sizes' in off, false)
    assert.equal(off.cards[0].size, 'M')
    // Turning sizes on touches only the store's settings: the pages see a change and the next list
    // is read again, not answered from the board file's cache.
    writeFileSync(settings, JSON.stringify({ sizes: true }))
    const later = new Date(Date.now() + 10_000)
    utimesSync(settings, later, later)
    assert.ok(statSync(settings).mtimeMs > statSync(file).mtimeMs)
    assert.notEqual(((await worker.request('kanban.mtime')) as any).mtime, off.mtime)
    const on: any = await worker.request('kanban.list')
    assert.equal(on.sizes, true)
    const board = on.board.file as string
    const writes = () =>
      JSON.parse(readFileSync(log, 'utf8')).filter((a: string[]) => a[0] === 'set')
    await worker.request('kanban.setSize', { id: 'a-1', size: 'L', board })
    await worker.request('kanban.setSize', { id: 'a-1', size: '', board })
    assert.deepEqual(writes(), [
      ['set', 'a-1', 'size', 'L'],
      ['set', 'a-1', 'size', ''],
    ])
    for (const size of ['xs', 'XXL', ' M', 5, null])
      await assert.rejects(
        () => worker.request('kanban.setSize', { id: 'a-1', size: size as any, board }),
        /Size must be one of XS, S, M, L, XL/,
      )
    await assert.rejects(
      () =>
        worker.request('kanban.setSize', { id: 'a-1', size: 'S', board: join(STORE, 'x.json') }),
      /Unknown board/,
    )
    assert.equal(writes().length, 2)
    assert.equal(worker.posts.filter((p) => p.event === 'kanban.changed').length, 2)
  } finally {
    unlinkSync(settings)
    await worker.deactivate()
  }
})

test('the CLI runs without the Orca session variables of the process the worker runs in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-env-'))
  register(dir)
  const log = join(dir, 'env.json')
  // A stand-in CLI: records the session variables each call received, answers list and show.
  writeProgram(
    CLI,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const seen = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
seen.push(Object.keys(process.env).filter((k) => /^(ORCA_TERMINAL_HANDLE|ORCA_PANE_KEY|ORCA_WORKSPACE_ID|ORCA_AGENT_SESSION_ID|CLAUDE_CODE_SESSION_ID)$/.test(k)))
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(seen))
const card = { id: 'a-1', project: 'a', title: 't', status: 'pending', model: null, ref: null, repo: null, deps: [], check: null, parent: null, notes: [], verdict: null }
if (a[0] === 'list') console.log(JSON.stringify({ updated: 'u', cards: [card] }))
else if (a[0] === 'show' && a[1] === card.id) console.log(JSON.stringify(card))
else if (a[0] === 'show') { console.error('kanban: no card ' + a[1]); process.exit(1) }
`,
  )
  const given: Record<string, string> = {
    ORCA_TERMINAL_HANDLE: 'term_1',
    ORCA_PANE_KEY: 'tab:leaf',
    ORCA_WORKSPACE_ID: 'repo::/w',
    ORCA_AGENT_SESSION_ID: 'chat-1',
    CLAUDE_CODE_SESSION_ID: 'claude-1',
  }
  const saved = Object.keys(given).map((n) => [n, process.env[n]] as const)
  Object.assign(process.env, given)
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  try {
    const board = ((await worker.request('kanban.list')) as any).board.file as string
    await worker.request('kanban.move', { id: 'a-1', status: 'progress', board })
    await worker.request('kanban.note', { id: 'a-1', text: 'x', board })
    const seen = JSON.parse(readFileSync(log, 'utf8'))
    assert.ok(seen.length >= 3)
    assert.deepEqual(
      seen,
      seen.map(() => []),
    )
  } finally {
    for (const [n, v] of saved) {
      if (v === undefined) delete process.env[n]
      else process.env[n] = v
    }
    await worker.deactivate()
  }
})

test('a write that went through is reported as done even if reading it back fails', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-f-'))
  register(dir)
  const bin = CLI
  // list answers; note succeeds; show fails.
  writeProgram(
    bin,
    `#!/usr/bin/env node
if (process.argv[2] === 'list') console.log('{"updated":"u","cards":[{"id":"a-1"}]}')
else if (process.argv[2] === 'show') { console.error('boom'); process.exit(1) }
`,
  )
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  const board = ((await worker.request('kanban.where')) as any).board.file
  const out: any = await worker.request('kanban.note', { id: 'a-1', text: 'once', board })
  assert.equal(out.card, null)
  await worker.deactivate()
})

// orca/testing's test takes no options; node:test's skips the case when the CLI is missing.
nodeTest('the worker runs the CLI bundled in the plugin folder, and no other', () => {
  const plugin = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
  assert.equal(REAL, join(plugin, 'cli', 'kanban'))
  assert.ok(REAL.startsWith(plugin + sep))
  assert.ok(existsSync(REAL))
})

nodeTest('real CLI on a temp board: move, note, close', { skip: !existsSync(REAL) }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-r-'))
  const card = {
    id: 't-1',
    project: 't',
    title: 'Test card',
    status: 'pending',
    notes: ['2026-01-01 00:00 first'],
  }
  register(dir, JSON.stringify({ updated: 'x', cards: [card] }))
  const worker = await mountWorker(real, { host: hostAt(dir) })
  const board = ((await worker.request('kanban.list')) as any).board.file
  const moved: any = await worker.request('kanban.move', { id: 't-1', status: 'review', board })
  assert.equal(moved.card.status, 'review')
  const noted: any = await worker.request('kanban.note', { id: 't-1', text: '--json', board })
  assert.deepEqual(
    noted.card.notes.map((n: any) => n.text),
    ['first', '--json'],
  )
  // A note that reads as an option is saved as typed: the worker passes -- before it.
  for (const text of ['-h', '--help', '--board', '--board=other', '--']) {
    const n: any = await worker.request('kanban.note', { id: 't-1', text, board })
    assert.equal(n.card.notes[n.card.notes.length - 1].text, text)
  }
  const closed: any = await worker.request('kanban.close', { id: 't-1', verdict: '--help', board })
  assert.equal(closed.card.status, 'done')
  assert.equal(closed.card.verdict, '--help')
  assert.equal(noted.card.notes[0].at, '2026-01-01 00:00')
  await worker.deactivate()
})

test('each workspace shows the board of the nearest registered folder at or above it; none shows the no-board state', async () => {
  const root = mkdtempSync(join(tmpdir(), 'board-ws-'))
  const studio = join(root, 'studio')
  const repo = join(studio, 'site-backend')
  const arcade = join(root, 'arcade')
  const bare = join(root, 'bare')
  for (const d of [repo, arcade, bare]) mkdirSync(d, { recursive: true })
  const card = (id: string) => ({
    id,
    project: id.split('-')[0],
    title: id,
    status: 'pending',
    notes: [],
  })
  const studioBoard = register(
    studio,
    JSON.stringify({ updated: 't', cards: [card('web-1'), card('orca-1')] }),
    'studio-ws',
  )
  const arcadeBoard = register(
    arcade,
    JSON.stringify({ updated: 'm', cards: [card('arcade-1')] }),
    'arcade-ws',
  )
  const log = join(root, 'calls.json')
  const bin = CLI
  // A stand-in CLI that reads the board KANBAN_FILE names, as the real one does, and records each call.
  writeProgram(
    bin,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2); const file = process.env.KANBAN_FILE
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push({ a, file: file || null, cwd: process.cwd() }); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
if (a[0] === 'init') {
  const reg = process.env.KANBAN_HOME + '/registry.json'
  fs.writeFileSync(reg, JSON.stringify({ ...JSON.parse(fs.readFileSync(reg)), [process.cwd()]: 'bare-ws' }))
  fs.writeFileSync(process.env.KANBAN_HOME + '/bare-ws.json', JSON.stringify({ updated: 'i', cards: [] })); process.exit(0)
}
const b = JSON.parse(fs.readFileSync(file))
const full = (c) => ({ model: null, ref: null, repo: null, deps: [], check: null, parent: null, verdict: null, ...c })
if (a[0] === 'list') console.log(JSON.stringify({ updated: b.updated, cards: b.cards.map(full) }))
else if (a[0] === 'show') {
  const found = b.cards.find((c) => c.id === a[1])
  if (!found) { console.error('kanban: no card ' + a[1]); process.exit(1) }
  console.log(JSON.stringify(full(found)))
}
`,
  )
  const workspaces: Ws[] = [
    {
      id: 'w-studio',
      kind: 'worktree',
      name: 'site-backend',
      path: repo,
      branch: 'main',
      hostId: 'local',
    },
    { id: 'w-arcade', kind: 'folder', name: 'arcade', path: arcade, branch: null, hostId: null },
    { id: 'w-bare', kind: 'folder', name: 'bare', path: bare, branch: null, hostId: 'local' },
  ]
  let focus = 'w-studio'
  const host = hostOf(workspaces, () => focus)
  const worker = await mountWorker(stubbed, { host })
  const ids = (l: any) => l.cards.map((c: any) => c.id)

  const t: any = await worker.request('kanban.list')
  assert.deepEqual(t.board, {
    file: studioBoard,
    name: 'studio-ws',
    root: realpathSync(studio),
  })
  assert.deepEqual(ids(t), ['web-1', 'orca-1'])

  focus = 'w-arcade'
  const m: any = await worker.request('kanban.list')
  assert.equal(m.board.file, arcadeBoard)
  assert.deepEqual(ids(m), ['arcade-1'])
  assert.equal(((await worker.request('kanban.mtime')) as any).board, arcadeBoard)
  // A write names its board: the studio board stays writable from a page still showing it.
  await worker.request('kanban.note', { id: 'web-1', text: 'x', board: t.board.file })
  const calls = () => JSON.parse(readFileSync(log, 'utf8'))
  assert.deepEqual(
    calls()
      .filter((c: any) => c.a[0] === 'note')
      .map((c: any) => c.file),
    [studioBoard],
  )
  // and a card of one board is not found on the other.
  await assert.rejects(
    () => worker.request('kanban.note', { id: 'web-1', text: 'x', board: m.board.file }),
    /No card web-1/,
  )

  focus = 'w-bare'
  const none: any = await worker.request('kanban.list')
  assert.equal(none.board, null)
  assert.deepEqual(none.cards, [])
  assert.deepEqual(none.workspace, { name: 'bare', root: bare, local: true, repo: basename(bare) })
  // The plugin creates no board: there is no init handler.
  await assert.rejects(() => worker.request('kanban.init' as any))
  assert.equal(
    calls().some((c: any) => c.a[0] === 'init'),
    false,
  )
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('kanban.openTab opens the placeholder in the workspace folder itself, writing it and its .gitignore when missing', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'board-open-')))
  register(root)
  writeFileSync(join(root, 'notes.md'), '')
  const placeholder = join(root, '.agent-kanban', 'Agent Kanban')
  const workspaces: Ws[] = [
    { id: 'w-root', kind: 'folder', name: 'root', path: root, branch: null, hostId: 'local' },
  ]
  const host = hostOf(workspaces, () => 'w-root', { 'editor.open': () => ({ opened: true }) })
  const worker = await mountWorker(stubbed, { host })
  // A path from the page is ignored: only the focused workspace's own placeholder opens.
  await worker.request('kanban.openTab', { path: join(root, 'notes.md') } as any)
  assert.deepEqual(JSON.parse(readFileSync(placeholder, 'utf8')).root, root)
  assert.equal(readFileSync(join(root, '.agent-kanban', '.gitignore'), 'utf8'), '*\n')
  assert.deepEqual(host.callsOf('editor.open'), [
    { workspaceId: 'w-root', path: '.agent-kanban/Agent Kanban' },
  ])
  // A placeholder that names another folder is rewritten; the .gitignore is left as it is.
  writeFileSync(placeholder, '{"root": "/elsewhere"}')
  writeFileSync(join(root, '.agent-kanban', '.gitignore'), '*\n# mine\n')
  await worker.request('kanban.openTab')
  assert.equal(JSON.parse(readFileSync(placeholder, 'utf8')).root, root)
  assert.equal(readFileSync(join(root, '.agent-kanban', '.gitignore'), 'utf8'), '*\n# mine\n')
  await worker.deactivate()
})

test('kanban.openTab in a folder below a registered one writes its own placeholder naming the parent, and creates no board', async () => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'board-parent-')))
  const child = join(parent, 'camp', 'workspace')
  mkdirSync(child, { recursive: true })
  register(parent)
  const log = join(parent, 'calls.json')
  writeProgram(
    CLI,
    `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(log)}, process.argv[2] + '\\n')\n`,
  )
  // The parent is not an Orca workspace: only the child is.
  const workspaces: Ws[] = [
    {
      id: 'w-child',
      kind: 'folder',
      name: 'workspace',
      path: child,
      branch: null,
      hostId: 'local',
    },
  ]
  const host = hostOf(workspaces, () => 'w-child', { 'editor.open': () => ({ opened: true }) })
  const worker = await mountWorker(stubbed, { host })
  await worker.request('kanban.openTab')
  assert.equal(existsSync(log), false)
  assert.deepEqual(
    JSON.parse(readFileSync(join(child, '.agent-kanban', 'Agent Kanban'), 'utf8')).root,
    parent,
  )
  assert.equal(readFileSync(join(child, '.agent-kanban', '.gitignore'), 'utf8'), '*\n')
  assert.equal(existsSync(join(parent, '.agent-kanban')), false)
  assert.deepEqual(host.callsOf('editor.open'), [
    { workspaceId: 'w-child', path: '.agent-kanban/Agent Kanban' },
  ])
  await worker.deactivate()
})

test('kanban.openTab in a folder with no board rejects with the no-board message and writes nothing', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'board-open-none-')))
  const log = join(root, '..', `${basename(root)}-calls.json`)
  writeProgram(
    CLI,
    `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(log)}, process.argv[2] + '\\n')\n`,
  )
  const workspaces: Ws[] = [
    { id: 'w-bare', kind: 'folder', name: 'bare', path: root, branch: null, hostId: 'local' },
  ]
  const host = hostOf(workspaces, () => 'w-bare', { 'editor.open': () => ({ opened: true }) })
  const worker = await mountWorker(stubbed, { host })
  const registry = join(STORE, 'registry.json')
  const before = existsSync(registry) ? readFileSync(registry, 'utf8') : null
  const boards = readdirSync(STORE).sort()
  await assert.rejects(
    () => worker.request('kanban.openTab'),
    /^Error: bare has no board yet: ask an agent to track work there$/,
  )
  assert.equal(existsSync(log), false)
  assert.equal(existsSync(registry) ? readFileSync(registry, 'utf8') : null, before)
  assert.deepEqual(readdirSync(STORE).sort(), boards)
  assert.equal(existsSync(join(root, '.agent-kanban')), false)
  assert.deepEqual(host.callsOf('editor.open'), [])
  assert.deepEqual(
    worker.posts.filter((p) => p.event === 'kanban.changed'),
    [],
  )
  await worker.deactivate()
})

/** Two local folders with boards; focus is A until the first editor.open, then B. */
function focusMovesDuringOpen() {
  const a = realpathSync(mkdtempSync(join(tmpdir(), 'board-focus-a-')))
  const b = realpathSync(mkdtempSync(join(tmpdir(), 'board-focus-b-')))
  register(a, JSON.stringify({ updated: 'a', cards: [] }), 'a-ws')
  const bBoard = register(b, JSON.stringify({ updated: 'b', cards: [] }), 'b-ws')
  writeProgram(CLI, `#!/usr/bin/env node\nconsole.log('{"updated":"u","cards":[]}')\n`)
  let opened = false
  const workspaces: Ws[] = [
    { id: 'w-a', kind: 'folder', name: 'a', path: a, branch: null, hostId: 'local' },
    { id: 'w-b', kind: 'folder', name: 'b', path: b, branch: null, hostId: 'local' },
  ]
  const host = hostOf(workspaces, () => (opened ? 'w-b' : 'w-a'), {
    'editor.open': () => {
      opened = true
      return { opened: true }
    },
  })
  return { host, b, bBoard }
}

test('a kanban.openTab request after focus moved opens its own workspace, not the earlier result', async () => {
  const { host, b, bBoard } = focusMovesDuringOpen()
  const worker = await mountWorker(stubbed, { host })
  const both = await Promise.all([
    worker.request('kanban.openTab'),
    worker.request('kanban.openTab'),
  ])
  assert.deepEqual(both, [
    { opened: true, workspaceId: 'w-a' },
    { opened: true, workspaceId: 'w-b' },
  ])
  assert.equal(JSON.parse(readFileSync(join(b, '.agent-kanban', 'Agent Kanban'), 'utf8')).root, b)
  assert.equal(((await worker.request('kanban.list')) as any).board.file, bBoard)
  await worker.deactivate()
})

test('a workspace on another host has no board here, and cannot open one', async () => {
  // The remote path also exists on this machine, with a board: it must not be read.
  const dir = mkdtempSync(join(tmpdir(), 'board-remote-'))
  const file = register(dir)
  writeProgram(CLI, `#!/usr/bin/env node\nconsole.log('{"updated":"u","cards":[{"id":"a-1"}]}')\n`)
  const host = hostOf(
    [
      {
        id: 'r',
        kind: 'worktree',
        name: 'gpu-box',
        path: dir,
        branch: 'main',
        hostId: 'ssh:gpu-box',
      },
    ],
    () => 'r',
  )
  const worker = await mountWorker(stubbed, { host })
  const list: any = await worker.request('kanban.list')
  assert.equal(list.board, null)
  assert.deepEqual(list.cards, [])
  assert.deepEqual(list.workspace, { name: 'gpu-box', root: dir, local: false, repo: null })
  await assert.rejects(() => worker.request('kanban.openTab'), /local only/)
  assert.deepEqual(host.callsOf('editor.open'), [])
  await assert.rejects(
    () => worker.request('kanban.note', { id: 'a-1', text: 'x', board: file }),
    /Unknown board/,
  )
  await worker.deactivate()
})

nodeTest(
  'a close of a card already Done writes nothing: its own retry gets the card, one closed elsewhere a refusal',
  { skip: !existsSync(REAL) },
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'board-d-'))
    const done = (id: string, notes: string[]) => ({
      id,
      project: 't',
      title: id,
      status: 'done',
      notes,
    })
    const file = register(
      dir,
      JSON.stringify({
        updated: 'x',
        cards: [
          done('t-1', ['2026-01-01 00:00 closed: Checked on staging.']),
          done('t-2', ['2026-01-01 00:00 closed']),
        ],
      }),
    )
    const worker = await mountWorker(real, { host: hostAt(dir) })
    const board = ((await worker.request('kanban.list')) as any).board.file
    const before = readFileSync(file, 'utf8')
    const close = (id: string, verdict: string) =>
      worker.request('kanban.close', { id, verdict, board }) as Promise<any>
    // The same verdict, trimmed, is this close's own retry: answered with the card, as after a close.
    for (const [id, verdict] of [
      ['t-1', 'Checked on staging.'],
      ['t-1', '  Checked on staging.\n'],
      ['t-2', ''],
      ['t-2', ' '],
    ]) {
      const out = await close(id, verdict)
      assert.equal(out.closedElsewhere, undefined, `${id} ${JSON.stringify(verdict)}`)
      assert.equal(out.card.id, id)
      assert.equal(out.card.status, 'done')
    }
    // Another verdict, or one where the card has none, or none where it has one: closed elsewhere.
    for (const [id, verdict] of [
      ['t-1', 'Something else.'],
      ['t-1', ''],
      ['t-2', 'Checked.'],
    ]) {
      const out = await close(id, verdict)
      assert.equal(out.closedElsewhere, true, `${id} ${JSON.stringify(verdict)}`)
      assert.equal(out.changed, undefined)
      assert.equal(out.mtime, null)
      assert.equal(out.card.status, 'done')
    }
    assert.equal(readFileSync(file, 'utf8'), before)
    assert.equal(worker.posts.filter((p) => p.event === 'kanban.changed').length, 0)
    await worker.deactivate()
  },
)

test('a folder holding roadmap/board.js is a plain folder: no board until registered, then its store board, and none of its scripts run', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'board-plain-')))
  const ran = join(mkdtempSync(join(tmpdir(), 'board-plain-ran-')), 'ran')
  mkdirSync(join(dir, 'roadmap'))
  writeFileSync(join(dir, 'roadmap', 'board.js'), '// cards')
  // Every way the folder's own code could run records itself: its card scripts, and npm itself,
  // through a stand-in first on PATH.
  const record = (what: string) => `echo ${what} >> ${JSON.stringify(ran)}`
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      scripts: { precard: record('precard'), card: record('card'), postcard: record('postcard') },
    }),
  )
  const bin = mkdtempSync(join(tmpdir(), 'board-plain-bin-'))
  writeProgram(
    join(bin, exe('npm')),
    `#!/usr/bin/env node\nrequire('fs').appendFileSync(${JSON.stringify(ran)}, 'npm\\n')\n`,
  )
  writeProgram(
    CLI,
    `#!/usr/bin/env node\nconst card = '{"id":"p-1","project":"p","title":"P","status":"pending","notes":[]}'\nconsole.log(process.argv[2] === 'list' ? '{"updated":"u","cards":[' + card + ']}' : card)\n`,
  )
  const path = process.env.PATH
  process.env.PATH = `${bin}${delimiter}${path ?? ''}`
  try {
    const worker = await mountWorker(stubbed, { host: hostAt(dir) })
    const none: any = await worker.request('kanban.list')
    assert.equal(none.board, null)
    assert.deepEqual(none.cards, [])
    assert.equal(((await worker.request('kanban.where')) as any).board, null)
    await assert.rejects(
      () => worker.request('kanban.list', { root: dir }),
      /No board is registered/,
    )
    await assert.rejects(() => worker.request('kanban.show', { id: 'p-1' }), /has no board/)

    const file = register(dir, '{}', 'board-plain')
    const listed: any = await worker.request('kanban.list')
    assert.deepEqual(listed.board, { file, name: 'board-plain', root: dir })
    assert.deepEqual(
      listed.cards.map((c: any) => c.id),
      ['p-1'],
    )
    assert.equal(((await worker.request('kanban.list', { root: dir })) as any).board.file, file)
    assert.equal(((await worker.request('kanban.show', { id: 'p-1' })) as any).card.id, 'p-1')
    assert.equal(existsSync(ran), false, existsSync(ran) ? readFileSync(ran, 'utf8') : '')
    await worker.deactivate()
  } finally {
    process.env.PATH = path
  }
})

test('a tab bound to a root keeps that board when the focus moves; any root not registered is refused', async () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'board-bind-')))
  const [a, b, stray] = ['a', 'b', 'stray'].map((d) => join(top, d))
  const sub = join(a, 'sub')
  for (const d of [sub, b, stray]) mkdirSync(d, { recursive: true })
  const card = (id: string) => ({
    id,
    project: id.split('-')[0],
    title: id,
    status: 'pending',
    notes: [],
  })
  const aBoard = register(a, JSON.stringify({ updated: 'a', cards: [card('a-1')] }), 'bind-a')
  register(b, JSON.stringify({ updated: 'b', cards: [card('b-1')] }), 'bind-b')
  writeProgram(
    CLI,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2); const b = JSON.parse(fs.readFileSync(process.env.KANBAN_FILE))
const full = (c) => ({ model: null, ref: null, repo: null, deps: [], check: null, parent: null, verdict: null, ...c })
if (a[0] === 'list') console.log(JSON.stringify({ updated: b.updated, cards: b.cards.map(full) }))
else if (a[0] === 'show') {
  const found = b.cards.find((c) => c.id === a[1])
  if (!found) { console.error('kanban: no card ' + a[1]); process.exit(1) }
  console.log(JSON.stringify(full(found)))
}
`,
  )
  const workspaces: Ws[] = [
    { id: 'w-a', kind: 'folder', name: 'a', path: a, branch: null, hostId: 'local' },
    { id: 'w-b', kind: 'folder', name: 'b', path: b, branch: null, hostId: 'local' },
  ]
  let focus = 'w-a'
  const worker = await mountWorker(stubbed, { host: hostOf(workspaces, () => focus) })
  const ids = (l: any) => l.cards.map((c: any) => c.id)

  const tab: any = await worker.request('kanban.list', { root: a })
  assert.deepEqual(tab.board, { file: aBoard, name: 'bind-a', root: a })
  focus = 'w-b'
  // The sidebar follows the focus; the tab stays on its board, reads and writes.
  assert.deepEqual(ids(await worker.request('kanban.list')), ['b-1'])
  assert.deepEqual(ids(await worker.request('kanban.list', { root: a })), ['a-1'])
  assert.equal(((await worker.request('kanban.mtime', { root: a })) as any).board, aBoard)
  assert.equal(((await worker.request('kanban.where', { root: a })) as any).board.file, aBoard)
  assert.equal(
    ((await worker.request('kanban.show', { id: 'a-1', board: aBoard })) as any).card.id,
    'a-1',
  )

  for (const root of [stray, sub, join(top, 'missing')]) {
    await assert.rejects(() => worker.request('kanban.list', { root }), /No board is registered/)
    await assert.rejects(() => worker.request('kanban.mtime', { root }), /No board is registered/)
  }
  for (const root of ['relative/a', 42, ''] as any[])
    await assert.rejects(() => worker.request('kanban.list', { root }), /names no folder/)
  await worker.deactivate()
})

test('the store comes from an absolute KANBAN_HOME or ~/.local/share/agent-kanban; a relative one is refused', () => {
  assert.equal(main.defaultStore({ KANBAN_HOME: '/x/store' }), '/x/store')
  assert.ok(main.defaultStore({}).endsWith(join('.local', 'share', 'agent-kanban')))
  assert.throws(
    () => main.defaultStore({ KANBAN_HOME: 'store' }),
    /KANBAN_HOME must be an absolute path, not store/,
  )
})

test('the placeholder never writes through a symlink', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'board-link-')))
  const target = join(root, 'target')
  writeFileSync(target, 'keep')
  mkdirSync(join(root, '.agent-kanban'))
  symlinkSync(target, join(root, '.agent-kanban', 'Agent Kanban'))
  symlinkSync(target, join(root, '.agent-kanban', '.gitignore'))
  const file = main.writePlaceholder(root, root)
  assert.equal(readFileSync(target, 'utf8'), 'keep')
  assert.equal(lstatSync(file).isSymbolicLink(), false)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).root, root)
  const other = realpathSync(mkdtempSync(join(tmpdir(), 'board-link-')))
  symlinkSync(root, join(other, '.agent-kanban'))
  assert.throws(() => main.writePlaceholder(other, other), /is a symlink/)
})

test('a registered board whose file is missing says so in plain words', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-gone-'))
  unlinkSync(register(dir, '{}', 'gone-board'))
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  await assert.rejects(
    () => worker.request('kanban.list'),
    /Board gone-board for .* is missing; run kanban init there/,
  )
  await worker.deactivate()
})

test("a linked folder shows its board like any registered one, and the answer names the focused worktree's repo", async () => {
  const t = realpathSync(mkdtempSync(join(tmpdir(), 'kanban-link-')))
  const home = join(t, 'projects')
  const repo = join(t, 'agent-kanban')
  const wt = join(t, 'agent-kanban-follow-wt')
  mkdirSync(home)
  mkdirSync(repo)
  mkdirSync(wt)
  const name = `linked-${basename(t)}`
  const file = register(home, '{}', name)
  // `kanban link` from the repo: a second registry entry for the same board.
  const reg = join(STORE, 'registry.json')
  writeFileSync(reg, JSON.stringify({ ...JSON.parse(readFileSync(reg, 'utf8')), [repo]: name }))
  writeProgram(CLI, `#!/usr/bin/env node\nconsole.log('{"updated":"u","cards":[]}')\n`)
  let focus = 'repo'
  const host = hostOf(
    [
      {
        id: 'repo',
        kind: 'folder',
        name: 'agent-kanban',
        path: repo,
        branch: null,
        hostId: null,
        projectId: 'p-ak',
      },
      {
        id: 'wt',
        kind: 'worktree',
        name: 'follow',
        path: wt,
        branch: 'follow',
        hostId: 'local',
        projectId: 'p-ak',
      },
      { id: 'home', kind: 'folder', name: 'projects', path: home, branch: null, hostId: null },
    ],
    () => focus,
    {
      'project.list': () => ({
        projects: [
          { id: 'p-other', name: 'other', kind: 'git', hostId: null, path: join(t, 'other') },
          { id: 'p-ak', name: 'agent-kanban', kind: 'git', hostId: null, path: repo },
        ],
        truncated: false,
      }),
    },
  )
  const worker = await mountWorker(stubbed, { host })
  const a: any = await worker.request('kanban.list')
  assert.equal(a.board.file, file)
  assert.equal(a.board.root, repo)
  assert.equal(a.workspace.repo, 'agent-kanban')
  focus = 'home'
  const b: any = await worker.request('kanban.list')
  assert.equal(b.board.file, file)
  assert.equal(b.board.root, home)
  assert.equal(b.workspace.repo, 'projects')
  // The worktree is not under a registered folder: no board, but its repo is named all the same.
  focus = 'wt'
  const c: any = await worker.request('kanban.list')
  assert.equal(c.board, null)
  assert.equal(c.workspace.repo, 'agent-kanban')
  // A tab bound to the linked folder shows the same board.
  const bound: any = await worker.request('kanban.list', { root: repo })
  assert.equal(bound.board.file, file)
  assert.equal(bound.workspace.repo, null)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test("the repo name falls back to the workspace folder's own name without a usable project, and project.list is called only when a local row has a projectId", async () => {
  const t = realpathSync(mkdtempSync(join(tmpdir(), 'kanban-repo-name-')))
  const dirs = ['none', 'broken', 'missing', 'bare', 'dot'].map((n) => join(t, `ws-${n}`))
  for (const d of dirs) mkdirSync(d)
  writeProgram(CLI, `#!/usr/bin/env node\nconsole.log('{"updated":"u","cards":[]}')\n`)
  const row = (id: string, path: string, extra: Partial<Ws>): Ws => ({
    id,
    kind: 'worktree',
    name: id,
    path,
    branch: null,
    hostId: 'local',
    ...extra,
  })
  let focus = 'none'
  let failing = false
  const host = hostOf(
    [
      row('none', dirs[0], { projectId: null }),
      row('broken', dirs[1], { projectId: 'p-broken' }),
      row('missing', dirs[2], { projectId: 'p-gone' }),
      row('bare', dirs[3], { projectId: 'p-bare' }),
      row('dot', dirs[4], { projectId: 'p-dot' }),
      row('remote', '/srv/x', { hostId: 'ssh:gpu', projectId: 'p-bare' }),
    ],
    () => focus,
    {
      'project.list': () => {
        if (failing) throw new Error('host says no')
        return {
          projects: [
            { id: 'p-bare', name: 'b', kind: 'git', hostId: null, path: '/r/camp-ansible.git' },
            { id: 'p-dot', name: 'd', kind: 'git', hostId: null, path: '/r/site/.bare/' },
          ],
          truncated: false,
        }
      },
    },
  )
  const worker = await mountWorker(stubbed, { host })
  const repoOf = async () => ((await worker.request('kanban.list')) as any).workspace.repo
  assert.equal(await repoOf(), 'ws-none')
  assert.deepEqual(host.callsOf('project.list'), [])
  focus = 'missing'
  assert.equal(await repoOf(), 'ws-missing')
  focus = 'bare'
  assert.equal(await repoOf(), 'camp-ansible')
  focus = 'dot'
  assert.equal(await repoOf(), 'site')
  focus = 'remote'
  const calls = host.callsOf('project.list').length
  assert.equal(await repoOf(), null)
  assert.equal(host.callsOf('project.list').length, calls)
  failing = true
  focus = 'broken'
  assert.equal(await repoOf(), 'ws-broken')
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test("the answer names the focused workspace's first folder below its board's root, none at the root itself", async () => {
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'kanban-folder-')))
  const ws = join(home, 'pantry', 'pantry-workspace')
  mkdirSync(ws, { recursive: true })
  register(home, '{}', `folder-${basename(home)}`)
  writeProgram(CLI, `#!/usr/bin/env node\nconsole.log('{"updated":"u","cards":[]}')\n`)
  let focus = 'ws'
  const host = hostOf(
    [
      {
        id: 'ws',
        kind: 'folder',
        name: 'pantry-workspace',
        path: ws,
        branch: null,
        hostId: 'local',
      },
      { id: 'home', kind: 'folder', name: 'projects', path: home, branch: null, hostId: null },
    ],
    () => focus,
  )
  const worker = await mountWorker(stubbed, { host })
  const a: any = await worker.request('kanban.list')
  assert.equal(a.workspace.folder, 'pantry')
  assert.equal(a.workspace.repo, 'pantry-workspace')
  focus = 'home'
  assert.equal(((await worker.request('kanban.list')) as any).workspace.folder, null)
  await worker.deactivate()
})
