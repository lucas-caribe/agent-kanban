// Runs src/worker.ts's activate(orca) over a mock host, with a stub kanban CLI.
import './testenv'
import {
  chmodSync,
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
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test as nodeTest } from 'node:test'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

/** The CLI bundled in the plugin folder, which the worker runs. */
const REAL = main.findCli()
// Most tests run a stand-in CLI, handed to activate(); the one real-CLI test and the init test use REAL.
const STUBS = mkdtempSync(join(tmpdir(), 'kanban-stub-'))
const CLI = join(STUBS, 'kanban')
/** The store every test registers its folders in (each test uses its own folders and names). */
const STORE = mkdtempSync(join(tmpdir(), 'kanban-store-'))
// No test reaches Orca's own CLI (null: none found), so no real chat is ever listed or sent to.
const stubbed = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) => main.default(orca, CLI, STORE, null),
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
/** A host whose focused workspace is `focus()` among `workspaces`, with the plugin's storage
 * holding `storage`. */
function hostOf(
  workspaces: Ws[],
  focus: () => string,
  results: Record<string, (params: any) => unknown> = {},
  storage: Record<string, any> = {},
) {
  return mockHost({
    storage,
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
const hostAt = (
  dir: string,
  results: Record<string, (params: any) => unknown> = {},
  storage: Record<string, any> = {},
) =>
  hostOf(
    [{ id: 'w', kind: 'folder', name: 'w', path: dir, branch: null, hostId: 'local' }],
    () => 'w',
    results,
    storage,
  )
/** The plugin's storage once the person pressed Show roadmap on `dirs`. */
const showing = (...dirs: string[]) => ({ [main.ROADMAPS_KEY]: dirs.map((d) => realpathSync(d)) })

test('lists cards, shows one, refuses a bad id and reads the mtime when the file moves', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-'))
  const file = register(dir)
  const bin = CLI
  writeFileSync(
    bin,
    '#!/bin/sh\nif [ "$1" = list ]; then echo \'{"updated":"u","cards":[{"id":"a-1"}]}\'; else echo \'{"id":"a-1"}\'; fi\n',
  )
  chmodSync(bin, 0o755)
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
  assert.match(shown.card.rev, /^[0-9a-f]{8}(\.[0-9a-f]{8}){3}$/)
  await assert.rejects(() => worker.request('kanban.show', { id: '--x' }))
  utimesSync(file, new Date(), new Date(Date.now() + 5000))
  assert.notEqual(((await worker.request('kanban.mtime')) as any).mtime, list.mtime)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

/** A stub CLI and a host focused on a fresh folder with a registered board. */
async function pollSetup() {
  const dir = mkdtempSync(join(tmpdir(), 'board-'))
  const file = register(dir)
  writeFileSync(CLI, '#!/bin/sh\necho \'{"updated":"u","cards":[]}\'\n')
  chmodSync(CLI, 0o755)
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
  writeFileSync(
    bin,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push(a); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
const card = { id: 'a-1', project: 'a', title: 't', status: 'pending', model: null, ref: null, repo: null, deps: [], check: null, parent: null, notes: [], verdict: null }
if (a[0] === 'list') console.log(JSON.stringify({ updated: 'u', cards: [card] }))
else if (a[0] === 'show') console.log(JSON.stringify(card))
`,
  )
  chmodSync(bin, 0o755)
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

test('the CLI runs without the Orca session variables of the process the worker runs in', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-env-'))
  register(dir)
  const log = join(dir, 'env.json')
  // A stand-in CLI: records the session variables each call received, answers list and show.
  writeFileSync(
    CLI,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const seen = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
seen.push(Object.keys(process.env).filter((k) => /^(ORCA_TERMINAL_HANDLE|ORCA_PANE_KEY|ORCA_WORKSPACE_ID|ORCA_AGENT_SESSION_ID|CLAUDE_CODE_SESSION_ID)$/.test(k)))
fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(seen))
const card = { id: 'a-1', project: 'a', title: 't', status: 'pending', model: null, ref: null, repo: null, deps: [], check: null, parent: null, notes: [], verdict: null }
if (a[0] === 'list') console.log(JSON.stringify({ updated: 'u', cards: [card] }))
else if (a[0] === 'show') console.log(JSON.stringify(card))
`,
  )
  chmodSync(CLI, 0o755)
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
  writeFileSync(
    bin,
    `#!/bin/sh
if [ "$1" = list ]; then echo '{"updated":"u","cards":[{"id":"a-1"}]}'; elif [ "$1" = show ]; then echo boom >&2; exit 1; fi
`,
  )
  chmodSync(bin, 0o755)
  const worker = await mountWorker(stubbed, { host: hostAt(dir) })
  const board = ((await worker.request('kanban.where')) as any).board.file
  const out: any = await worker.request('kanban.note', { id: 'a-1', text: 'once', board })
  assert.equal(out.card, null)
  await worker.deactivate()
})

// orca/testing's test takes no options; node:test's skips the case when the CLI is missing.
nodeTest('the worker runs the CLI bundled in the plugin folder, and no other', () => {
  const plugin = resolve(dirname(fileURLToPath(import.meta.url)), '..')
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
  writeFileSync(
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
else if (a[0] === 'show') console.log(JSON.stringify(full(b.cards.find((c) => c.id === a[1]))))
`,
  )
  chmodSync(bin, 0o755)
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
    kind: 'kanban',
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
  writeFileSync(CLI, `#!/bin/sh\necho "$1" >> ${JSON.stringify(log)}\n`)
  chmodSync(CLI, 0o755)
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
  writeFileSync(CLI, `#!/bin/sh\necho "$1" >> ${JSON.stringify(log)}\n`)
  chmodSync(CLI, 0o755)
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
  writeFileSync(CLI, '#!/bin/sh\necho \'{"updated":"u","cards":[]}\'\n')
  chmodSync(CLI, 0o755)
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
  writeFileSync(CLI, '#!/bin/sh\necho \'{"updated":"u","cards":[{"id":"a-1"}]}\'\n')
  chmodSync(CLI, 0o755)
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

test('a roadmap board, once shown, is read and written through the repo card CLI, with no board file or registry entry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-r-'))
  mkdirSync(join(dir, 'roadmap'))
  writeFileSync(join(dir, 'roadmap', 'board.js'), '// cards')
  const log = join(dir, 'calls.json')
  // A stand-in for `npm run card`: package.json names a script, the script records its argv and answers json.
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { card: 'node card.js' } }))
  writeFileSync(
    join(dir, 'card.js'),
    `const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push(a); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
if (a[0] === 'json') console.log(JSON.stringify({ updated: '2026-12-10', current: 3, phases: [{ n: 2, name: 'Playable' }, { n: 3, name: 'Single' }], cards: [
  { id: 'x-1', title: 'X', what: 'Why', area: 'Tools', phase: 3, status: 'progress', model: 'sonnet', size: 'M', deps: ['x-0'], specs: ['05'], check: 'It holds.' },
  { id: 'x-0', title: 'Z', what: '', area: 'Tools', phase: 2, status: 'done', model: 'you', size: 'S', deps: [], specs: [], check: '' }] }))
`,
  )
  const worker = await mountWorker(stubbed, { host: hostAt(dir, {}, showing(dir)) })
  const list: any = await worker.request('kanban.list')
  assert.equal(list.current, 3)
  assert.deepEqual(list.phases, [
    { n: 2, name: 'Playable' },
    { n: 3, name: 'Single' },
  ])
  assert.equal('defaultProject' in list, false)
  assert.deepEqual(
    list.cards.map((c: any) => [c.id, c.project, c.phase, c.status, c.model]),
    [
      ['x-1', basename(dir), 3, 'progress', 'sonnet'],
      ['x-0', basename(dir), 2, 'done', 'you'],
    ],
  )
  assert.ok(!('what' in list.cards[0]))
  assert.equal(list.cards[0].check, null)
  assert.equal(list.cards[1].check, null)
  const shown: any = ((await worker.request('kanban.show', { id: 'x-1' })) as any).card
  assert.equal(shown.what, 'Why')
  assert.equal(shown.check, 'It holds.')
  assert.deepEqual(list.cards[0].specs, ['05'])
  assert.equal(list.cards[1].check, null)
  assert.equal(((await worker.request('kanban.show', { id: 'x-1' })) as any).card.area, 'Tools')
  const board = list.board.file as string
  await worker.request('kanban.move', { id: 'x-1', status: 'review', board })
  await worker.request('kanban.note', { id: 'x-1', text: '--json  and quotes "\'', board })
  await worker.request('kanban.close', { id: 'x-1', verdict: 'Verified.', board })
  const calls = JSON.parse(readFileSync(log, 'utf8')).filter((a: string[]) => a[0] !== 'json')
  assert.deepEqual(calls, [
    ['move', 'x-1', 'review'],
    ['note', 'x-1', '--json  and quotes "\''],
    ['close', 'x-1', 'Verified.'],
  ])
  // The card CLI's close expects text, so a blank verdict moves the card to done.
  await worker.request('kanban.close', { id: 'x-1', verdict: ' ', board })
  const after = JSON.parse(readFileSync(log, 'utf8')).filter((a: string[]) => a[0] !== 'json')
  assert.deepEqual(after.at(-1), ['move', 'x-1', 'done'])
  assert.equal(after.length, calls.length + 1)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test('a roadmap list stays under 1 MiB for a large board', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-big-'))
  mkdirSync(join(dir, 'roadmap'))
  writeFileSync(join(dir, 'roadmap', 'board.js'), '// cards')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { card: 'node card.js' } }))
  writeFileSync(
    join(dir, 'card.js'),
    `const cards = []
for (let i = 0; i < 600; i++) cards.push({ id: 'c-' + i, title: 'T' + i, what: 'w'.repeat(1000), area: 'Tools', phase: 1, status: 'done', model: 'sonnet', size: 'M', deps: [], specs: [], check: 'c'.repeat(3000) })
console.log(JSON.stringify({ updated: 'u', current: 1, phases: [{ n: 1, name: 'P' }], cards }))
`,
  )
  const worker = await mountWorker(stubbed, { host: hostAt(dir, {}, showing(dir)) })
  const list: any = await worker.request('kanban.list')
  assert.equal(list.cards.length, 600)
  assert.ok(JSON.stringify(list).length < 1024 * 1024)
  assert.equal(
    ((await worker.request('kanban.show', { id: 'c-5' })) as any).card.check.length,
    3000,
  )
  await worker.deactivate()
})

test('a roadmap board lists its own statuses, without blocked, and refuses a move to blocked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'board-rs-'))
  mkdirSync(join(dir, 'roadmap'))
  writeFileSync(join(dir, 'roadmap', 'board.js'), '// cards')
  const log = join(dir, 'calls.json')
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ scripts: { card: 'node card.js' } }))
  writeFileSync(
    join(dir, 'card.js'),
    `const fs = require('fs'); const a = process.argv.slice(2)
const calls = fs.existsSync(${JSON.stringify(log)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(log)})) : []
calls.push(a); fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify(calls))
if (a[0] === 'json') console.log(JSON.stringify({ updated: 'u', current: 1, phases: [{ n: 1, name: 'One' }], cards: [
  { id: 'x-1', title: 'X', what: '', area: '', phase: 1, status: 'review', model: 'sonnet', size: 'S', deps: [], specs: [], check: '' }] }))
`,
  )
  const worker = await mountWorker(stubbed, { host: hostAt(dir, {}, showing(dir)) })
  const list: any = await worker.request('kanban.list')
  assert.deepEqual(list.statuses, ['pending', 'progress', 'review', 'done', 'archived'])
  await assert.rejects(
    () => worker.request('kanban.move', { id: 'x-1', status: 'blocked', board: list.board.file }),
    /no blocked status/,
  )
  // Refused before the card CLI runs: only the list was read.
  assert.deepEqual(
    JSON.parse(readFileSync(log, 'utf8')).map((a: string[]) => a[0]),
    ['json'],
  )
  await worker.deactivate()
})

test('a tab bound to a root keeps that board when the focus moves; any root not registered or not a roadmap workspace is refused', async () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'board-bind-')))
  const [a, b, rm, rmAway, rmNew, stray] = ['a', 'b', 'rm', 'rm-away', 'rm-new', 'stray'].map((d) =>
    join(top, d),
  )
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
  // Roadmap repos with no board file and no registry entry: `rm` and `rm-new` are Orca workspaces,
  // and only `rm` and `rm-away` were shown with Show roadmap.
  for (const r of [rm, rmAway, rmNew]) {
    mkdirSync(join(r, 'roadmap'), { recursive: true })
    writeFileSync(join(r, 'roadmap', 'board.js'), '// cards')
    writeFileSync(join(r, 'package.json'), JSON.stringify({ scripts: { card: 'node card.js' } }))
    writeFileSync(
      join(r, 'card.js'),
      `console.log(JSON.stringify({ updated: 'r', current: 1, phases: [{ n: 1, name: 'One' }], cards: [
  { id: 'r-1', title: 'R', what: '', area: '', phase: 1, status: 'pending', model: 'you', size: 'S', deps: [], specs: [], check: '' }] }))\n`,
    )
  }
  writeFileSync(
    CLI,
    `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2); const b = JSON.parse(fs.readFileSync(process.env.KANBAN_FILE))
const full = (c) => ({ model: null, ref: null, repo: null, deps: [], check: null, parent: null, verdict: null, ...c })
if (a[0] === 'list') console.log(JSON.stringify({ updated: b.updated, cards: b.cards.map(full) }))
else if (a[0] === 'show') console.log(JSON.stringify(full(b.cards.find((c) => c.id === a[1]))))
`,
  )
  chmodSync(CLI, 0o755)
  const workspaces: Ws[] = [
    { id: 'w-a', kind: 'folder', name: 'a', path: a, branch: null, hostId: 'local' },
    { id: 'w-b', kind: 'folder', name: 'b', path: b, branch: null, hostId: 'local' },
    { id: 'w-rm', kind: 'folder', name: 'rm', path: rm, branch: null, hostId: null },
    { id: 'w-rm-new', kind: 'folder', name: 'rm-new', path: rmNew, branch: null, hostId: null },
  ]
  let focus = 'w-a'
  const worker = await mountWorker(stubbed, {
    host: hostOf(workspaces, () => focus, {}, showing(rm, rmAway)),
  })
  const ids = (l: any) => l.cards.map((c: any) => c.id)

  const tab: any = await worker.request('kanban.list', { root: a })
  assert.deepEqual(tab.board, { file: aBoard, name: 'bind-a', root: a, kind: 'kanban' })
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

  // A roadmap repo binds when it is one of Orca's local workspaces, with no board file.
  const road: any = await worker.request('kanban.list', { root: rm })
  assert.deepEqual(road.board, {
    file: join(rm, 'roadmap', 'board.js'),
    name: 'rm',
    root: rm,
    kind: 'roadmap',
  })
  assert.deepEqual(ids(road), ['r-1'])

  // One not shown yet answers the Show roadmap state, reading nothing, rather than refusing the tab.
  const waiting = {
    board: null,
    workspace: { name: 'rm-new', root: rmNew, local: true, repo: null, roadmap: true },
  }
  assert.deepEqual(await worker.request('kanban.where', { root: rmNew }), waiting)
  const unread: any = await worker.request('kanban.list', { root: rmNew })
  assert.deepEqual([unread.board, unread.cards, unread.workspace], [null, [], waiting.workspace])
  assert.deepEqual(await worker.request('kanban.mtime', { root: rmNew }), { mtime: 0, board: null })

  for (const root of [rmAway, stray, sub, join(top, 'missing')]) {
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
  writeFileSync(CLI, '#!/bin/sh\necho \'{"updated":"u","cards":[]}\'\n')
  chmodSync(CLI, 0o755)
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
  writeFileSync(CLI, '#!/bin/sh\necho \'{"updated":"u","cards":[]}\'\n')
  chmodSync(CLI, 0o755)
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
  writeFileSync(CLI, '#!/bin/sh\necho \'{"updated":"u","cards":[]}\'\n')
  chmodSync(CLI, 0o755)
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

/** A roadmap repo in `dir` whose `npm run card` (and its pre and post scripts) appends each run's
 * arguments to `<dir>/runs` and answers one card to `json`; answers the runs file. */
function roadmapRepo(dir: string): string {
  mkdirSync(join(dir, 'roadmap'), { recursive: true })
  writeFileSync(join(dir, 'roadmap', 'board.js'), '// cards')
  const runs = join(dir, 'runs')
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      scripts: { precard: 'node card.js pre', card: 'node card.js', postcard: 'node card.js post' },
    }),
  )
  writeFileSync(
    join(dir, 'card.js'),
    `const fs = require('fs'); const a = process.argv.slice(2)
fs.appendFileSync(${JSON.stringify(runs)}, JSON.stringify(a) + '\\n')
if (a[0] === 'json') console.log(JSON.stringify({ updated: 'u', current: 1, phases: [{ n: 1, name: 'One' }], cards: [
  { id: 'r-1', title: 'R', what: '', area: '', phase: 1, status: 'pending', model: 'you', size: 'S', deps: [], specs: [], check: '' }] }))
`,
  )
  return runs
}
const runsOf = (runs: string): string[][] =>
  existsSync(runs)
    ? readFileSync(runs, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l))
    : []

nodeTest(
  'boardOf: a roadmap is a board only once shown, and one not shown never falls through to a folder above',
  () => {
    const store = mkdtempSync(join(tmpdir(), 'kanban-boardof-'))
    const top = realpathSync(mkdtempSync(join(tmpdir(), 'boardof-')))
    const repo = join(top, 'game')
    roadmapRepo(repo)
    register(top, '{}', 'boardof-top', store)
    assert.equal(main.boardOf(store, repo, new Set()), null)
    assert.equal(main.boardOf(store, repo, new Set([join(top, 'other')])), null)
    assert.deepEqual(main.boardOf(store, repo, new Set([repo])), {
      kind: 'roadmap',
      file: join(repo, 'roadmap', 'board.js'),
      root: repo,
      name: 'game',
    })
    // A folder without roadmap/board.js still uses the registered folder above it.
    mkdirSync(join(top, 'plain'))
    assert.equal(main.boardOf(store, join(top, 'plain'), new Set())?.root, top)
    // A registered folder comes first, shown or not.
    register(repo, '{}', 'boardof-game', store)
    assert.equal(main.boardOf(store, repo, new Set([repo]))?.kind, 'kanban')
  },
)

nodeTest('the stored roadmap folders keep only absolute path strings', () => {
  assert.deepEqual([...main.parseRoadmaps(['/a', 'rel', 3, null, '/b'])], ['/a', '/b'])
  for (const v of [null, undefined, '/a', { '/a': true }, 42])
    assert.equal(main.parseRoadmaps(v).size, 0)
})

test('a roadmap never shown runs nothing and answers the Show roadmap state; once shown it reads and writes, after a restart too', async () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'board-optin-')))
  const dir = join(top, 'game')
  const runs = roadmapRepo(dir)
  // A registered folder above it: the roadmap stays the folder's board, so this one is not shown.
  register(top, JSON.stringify({ updated: 'top', cards: [] }), 'optin-top')
  const host = hostAt(dir)
  const worker = await mountWorker(stubbed, { host })
  const state = { name: 'w', root: dir, local: true, repo: 'game', roadmap: true }
  assert.deepEqual(await worker.request('kanban.where'), { board: null, workspace: state })
  const list: any = await worker.request('kanban.list')
  assert.deepEqual([list.board, list.cards, list.workspace], [null, [], state])
  assert.deepEqual(await worker.request('kanban.mtime'), { mtime: 0, board: null })
  await assert.rejects(() => worker.request('kanban.show', { id: 'r-1' }))
  await assert.rejects(
    () =>
      worker.request('kanban.move', {
        id: 'r-1',
        status: 'done',
        board: join(dir, 'roadmap', 'board.js'),
      }),
    /Unknown board/,
  )
  // Open refuses it, pointing to Show roadmap, and writes nothing.
  await assert.rejects(() => worker.request('kanban.openTab'), /Show roadmap/)
  assert.equal(existsSync(join(dir, main.PLACEHOLDER_DIR)), false)
  assert.deepEqual(runsOf(runs), [])

  // Show roadmap, pressed for the focused folder, allows it, then tells the pages.
  const out: any = await worker.request('kanban.showRoadmap', { root: dir })
  const board = { file: join(dir, 'roadmap', 'board.js'), name: 'game', root: dir, kind: 'roadmap' }
  assert.deepEqual(out, { board })
  assert.deepEqual(host.data().storage[main.ROADMAPS_KEY], [dir])
  const posted = worker.posts.filter((p) => p.event === 'kanban.changed').at(-1) as any
  assert.equal(posted.payload.board, board.file)
  assert.ok(posted.payload.mtime > 0)
  assert.deepEqual(runsOf(runs), [])
  const read: any = await worker.request('kanban.list')
  assert.deepEqual(read.board, board)
  assert.equal(read.workspace.roadmap, undefined)
  assert.deepEqual(
    read.cards.map((c: any) => c.id),
    ['r-1'],
  )
  await worker.request('kanban.move', { id: 'r-1', status: 'review', board: board.file })
  assert.deepEqual(
    runsOf(runs).filter((a) => a[0] !== 'json' && a[0] !== 'pre' && a[0] !== 'post'),
    [['move', 'r-1', 'review']],
  )
  // A second press keeps the one entry.
  await worker.request('kanban.showRoadmap', { root: dir })
  assert.deepEqual(host.data().storage[main.ROADMAPS_KEY], [dir])
  await worker.deactivate()

  // A new activation over the same storage shows it with no press, from its first request, even one
  // that arrives before the storage read answers.
  const stored = host.data().storage
  let release!: () => void
  const late = new Promise<void>((r) => (release = r))
  const again = await mountWorker(stubbed, {
    host: hostAt(dir, {
      'storage.get': async ({ key }: { key: string }) => {
        await late
        return { value: stored[key] ?? null }
      },
    }),
  })
  const first = again.request('kanban.list')
  setTimeout(release, 50)
  assert.deepEqual(((await first) as any).board, board)
  assert.deepEqual(again.refusals, [])
  await again.deactivate()
})

test('Show roadmap refuses a remote workspace, a folder without roadmap/board.js, a registered folder and no focus, storing nothing', async () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'board-refuse-')))
  const [remote, plain] = ['remote', 'plain'].map((d) => join(top, d))
  const runs = roadmapRepo(remote)
  mkdirSync(plain)
  const workspaces: Ws[] = [
    { id: 'w-remote', kind: 'folder', name: 'remote', path: remote, branch: null, hostId: 'ssh-1' },
    { id: 'w-plain', kind: 'folder', name: 'plain', path: plain, branch: null, hostId: 'local' },
  ]
  let focus = 'w-remote'
  const host = hostOf(workspaces, () => focus)
  const worker = await mountWorker(stubbed, { host })
  await assert.rejects(() => worker.request('kanban.showRoadmap', { root: remote }), /another host/)
  focus = 'w-plain'
  await assert.rejects(
    () => worker.request('kanban.showRoadmap', { root: plain }),
    /plain has no roadmap\/board\.js/,
  )
  // A registered folder shows its registered board, roadmap or not.
  roadmapRepo(plain)
  register(plain, '{}', 'refuse-plain')
  await assert.rejects(
    () => worker.request('kanban.showRoadmap', { root: plain }),
    /registered board/,
  )
  focus = 'w-gone'
  await assert.rejects(
    () => worker.request('kanban.showRoadmap', { root: plain }),
    /does not have focus/,
  )
  assert.equal(main.ROADMAPS_KEY in host.data().storage, false)
  assert.equal(worker.posts.filter((p) => p.event === 'kanban.changed').length, 0)
  assert.deepEqual([...runsOf(runs), ...runsOf(join(plain, 'runs'))], [])
  await worker.deactivate()
})

test('Show roadmap presses at once on two folders both stay stored, beside what was there', async () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'board-twice-')))
  const [one, two] = ['one', 'two'].map((d) => join(top, d))
  for (const d of [one, two]) roadmapRepo(d)
  const workspaces: Ws[] = [
    { id: 'w-one', kind: 'folder', name: 'one', path: one, branch: null, hostId: 'local' },
    { id: 'w-two', kind: 'folder', name: 'two', path: two, branch: null, hostId: 'local' },
  ]
  // Each look at the focus moves it to the next folder.
  let n = 0
  const next = () => {
    const id = ['w-one', 'w-two'][n++ % 2]
    return { workspaceId: id, branch: '', displayName: id, terminals: [] }
  }
  const host = hostOf(
    workspaces,
    () => 'w-one',
    { 'workspace.readContext': next },
    { [main.ROADMAPS_KEY]: ['/kept'] },
  )
  const worker = await mountWorker(stubbed, { host })
  // Each press names the folder that has focus when its turn comes.
  await Promise.all([
    worker.request('kanban.showRoadmap', { root: one }),
    worker.request('kanban.showRoadmap', { root: two }),
  ])
  assert.deepEqual([...(host.data().storage[main.ROADMAPS_KEY] as string[])].sort(), [
    '/kept',
    one,
    two,
  ])
  await worker.deactivate()
})

test('Show roadmap allows only the folder its page names, and only while that folder has focus', async () => {
  const top = realpathSync(mkdtempSync(join(tmpdir(), 'board-press-')))
  const [mine, other] = ['mine', 'other'].map((d) => join(top, d))
  const [mineRuns, otherRuns] = [mine, other].map(roadmapRepo)
  const workspaces: Ws[] = [
    { id: 'w-mine', kind: 'folder', name: 'mine', path: mine, branch: null, hostId: 'local' },
    { id: 'w-other', kind: 'folder', name: 'other', path: other, branch: null, hostId: 'local' },
  ]
  let focus = 'w-other'
  const host = hostOf(workspaces, () => focus, {}, { [main.ROADMAPS_KEY]: ['/kept'] })
  const worker = await mountWorker(stubbed, { host })
  const nothingDone = () => {
    assert.deepEqual(host.data().storage[main.ROADMAPS_KEY], ['/kept'])
    assert.equal(worker.posts.filter((p) => p.event === 'kanban.changed').length, 0)
    assert.deepEqual([...runsOf(mineRuns), ...runsOf(otherRuns)], [])
  }
  // A page shows `mine` (a tab in view, or the sidebar before it repaints) while `other`, a roadmap
  // too, has focus: neither is allowed.
  await assert.rejects(
    () => worker.request('kanban.showRoadmap', { root: mine }),
    /Show roadmap was pressed for mine, which does not have focus: focus its workspace and press it again/,
  )
  focus = 'w-gone'
  await assert.rejects(
    () => worker.request('kanban.showRoadmap', { root: mine }),
    /pressed for mine, which does not have focus/,
  )
  nothingDone()
  // A press that names no folder is refused, even for the focused one: missing input, a missing
  // root and a malformed one alike.
  focus = 'w-mine'
  for (const input of [
    undefined,
    null,
    {},
    { root: 'relative/mine' },
    { root: 42 },
    { root: '' },
    { root: null },
    '/x',
    7,
  ])
    await assert.rejects(
      () => worker.request('kanban.showRoadmap', input as any),
      /names no folder/,
    )
  nothingDone()
  // With `mine` in focus, the press for `mine` allows it, and only it.
  const out: any = await worker.request('kanban.showRoadmap', { root: join(mine, '.') })
  assert.equal(out.board.root, mine)
  assert.deepEqual(host.data().storage[main.ROADMAPS_KEY], ['/kept', mine])
  const posted = worker.posts.filter((p) => p.event === 'kanban.changed')
  assert.deepEqual(
    posted.map((p: any) => p.payload.board),
    [join(mine, 'roadmap', 'board.js')],
  )
  assert.deepEqual(runsOf(otherRuns), [])
  await worker.deactivate()
})
