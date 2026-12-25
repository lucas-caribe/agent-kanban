// The live state of a card's sessions (src/live.ts), and the worker's kanban.sessions, Show and
// Resume over a mock host, a stand-in kanban CLI and a stand-in Orca CLI. No test lists, focuses or
// resumes a real session.
import './testenv'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { writePython } from './testenv'
import * as main from '../worker'
import {
  fillsOf,
  liveOf,
  liveState,
  listIdOf,
  sessionKey,
  workspaceOf,
  type HostAgent,
  type Listings,
} from '../live'
import type { CliAgent, Ws } from '../send'
import type { Card, Session } from '../protocol'

const WS: Ws[] = [
  { id: 'w-web', name: 'web-app', path: '/w/web-app' },
  { id: 'identity:api', name: 'main', path: '/w/api' },
]
const term = (n: number, extra: Partial<Session> = {}): Session => ({
  kind: 'terminal',
  at: '2026-12-10 16:40',
  via: 'sent',
  agent: 'claude',
  workspace: 'w-web',
  terminal: `t${n}`,
  resume: `r${n}`,
  ...extra,
})
const chat = (n: number, extra: Partial<Session> = {}): Session => ({
  kind: 'chat',
  at: '2026-12-10 16:40',
  via: 'sent',
  agent: 'claude',
  workspace: 'w-web',
  chat: `c${n}`,
  ...extra,
})
const row = (extra: Partial<CliAgent>): CliAgent => ({
  orcaSessionId: null,
  kind: 'chat',
  state: 'done',
  worktreeId: 'w-web',
  hostId: 'local',
  title: null,
  agent: 'claude',
  updatedAt: 5,
  ...extra,
})

test("Orca's agent states read as working, needs you and idle; anything else is unknown", () => {
  assert.equal(liveState('working'), 'working')
  assert.equal(liveState('blocked'), 'needs-you')
  assert.equal(liveState('waiting'), 'needs-you')
  assert.equal(liveState('done'), 'idle')
  assert.equal(liveState('sleeping'), null)
})

test('a session finds its workspace by id, or by a worktree id on the workspace path', () => {
  assert.equal(workspaceOf(term(1), WS)?.id, 'w-web')
  const picked = term(2, { workspace: undefined, worktree: 'repo-uuid::/w/api/' })
  assert.equal(workspaceOf(picked, WS)?.id, 'identity:api')
  assert.equal(listIdOf(picked, WS), 'identity:api')
  // Without the workspace list, agents.list gets the id the session carries.
  assert.equal(listIdOf(picked, null), 'repo-uuid::/w/api/')
  assert.equal(listIdOf(term(3, { workspace: undefined }), WS), null)
  assert.equal(sessionKey(term(1)), 'terminal:t1#r1')
  assert.equal(sessionKey(chat(1)), 'chat:c1')
})

test('live state: a listed session takes its state and time; one a listing that succeeded lacks is closed', () => {
  const got: Listings = {
    workspaces: WS,
    complete: true,
    chats: [
      row({ orcaSessionId: 'c1', state: 'working', updatedAt: 11 }),
      row({ orcaSessionId: 'c2', state: 'waiting' }),
    ],
    agents: new Map([
      [
        'w-web',
        [
          { terminalId: 't1', state: 'done', stateStartedAt: 21 },
          { terminalId: 't3', state: 'blocked', stateStartedAt: 23 },
        ],
      ],
    ]),
  }
  const out = liveOf([chat(1), chat(2), chat(9), term(1), term(3), term(9)], got)
  assert.deepEqual(out.sessions, {
    'chat:c1': { state: 'working', since: 11 },
    'chat:c2': { state: 'needs-you', since: 5 },
    'chat:c9': { state: 'closed' },
    'terminal:t1#r1': { state: 'idle', since: 21 },
    'terminal:t3#r3': { state: 'needs-you', since: 23 },
    'terminal:t9#r9': { state: 'closed' },
  })
  assert.deepEqual(out.workspaces, { 'w-web': 'web-app' })
})

test('live state: a session whose listing failed is unknown, never closed', () => {
  const sessions = [chat(1), term(1), term(2, { workspace: 'identity:api' })]
  const out = liveOf(sessions, {
    workspaces: WS,
    complete: true,
    chats: null,
    agents: new Map([
      ['w-web', null],
      ['identity:api', [{ terminalId: 't2', state: 'working', stateStartedAt: 3 }]],
    ]),
  })
  assert.deepEqual(out.sessions, {
    'chat:c1': { state: null },
    'terminal:t1#r1': { state: null },
    'terminal:t2#r2': { state: 'working', since: 3 },
  })
  // A workspace not asked (agents:read not granted) is unknown too.
  assert.deepEqual(
    liveOf([term(1)], { workspaces: WS, complete: true, chats: [], agents: new Map() }).sessions,
    {
      'terminal:t1#r1': { state: null },
    },
  )
})

test('live state: a session whose workspace Orca no longer lists is closed; names come from the list', () => {
  const gone = term(1, { workspace: 'w-gone' })
  const picked = term(2, { workspace: undefined, worktree: 'uuid::/w/old-tree' })
  const known = term(3, { workspace: undefined, worktree: 'uuid::/w/api' })
  const out = liveOf([gone, picked, known], {
    workspaces: WS,
    complete: true,
    chats: [],
    agents: new Map([['identity:api', []]]),
  })
  assert.deepEqual(out.sessions, {
    'terminal:t1#r1': { state: 'closed' },
    'terminal:t2#r2': { state: 'closed' },
    'terminal:t3#r3': { state: 'closed' },
  })
  // A worktree id names its folder when Orca no longer lists it; a listed one takes Orca's name.
  assert.deepEqual(out.workspaces, {
    'uuid::/w/old-tree': 'old-tree',
    'uuid::/w/api': 'api · main',
  })
  // Without the workspace list, nothing is closed for its workspace alone.
  assert.deepEqual(
    liveOf([gone], {
      workspaces: null,
      complete: true,
      chats: [],
      agents: new Map([['w-gone', null]]),
    }).sessions,
    { 'terminal:t1#r1': { state: null } },
  )
  // A truncated list may only have left the workspace out: unknown, not closed.
  assert.deepEqual(
    liveOf([gone, known], {
      workspaces: WS,
      complete: false,
      chats: [],
      agents: new Map([['identity:api', []]]),
    }).sessions,
    { 'terminal:t1#r1': { state: null }, 'terminal:t3#r3': { state: 'closed' } },
  )
})

test("a listed session carries Orca's title as one line, capped; a blank or missing one is left out", () => {
  const out = liveOf([chat(1), chat(2), term(1), term(2), term(3)], {
    workspaces: WS,
    complete: true,
    chats: [
      row({ orcaSessionId: 'c1', title: 'Fix the **login**\n`redirect`\tloop' }),
      row({ orcaSessionId: 'c2', title: '  ' }),
    ],
    agents: new Map([
      [
        'w-web',
        [
          { terminalId: 't1', state: 'working', stateStartedAt: 1, title: 'x'.repeat(300) },
          { terminalId: 't2', state: 'done', stateStartedAt: 1, title: null },
        ],
      ],
    ]),
  })
  assert.equal(out.sessions['chat:c1'].title, 'Fix the **login** `redirect` loop')
  assert.equal('title' in out.sessions['chat:c2'], false)
  assert.equal(out.sessions['terminal:t1#r1'].title, 'x'.repeat(200))
  assert.equal('title' in out.sessions['terminal:t2#r2'], false)
  // A closed session has no row, so no title.
  assert.deepEqual(out.sessions['terminal:t3#r3'], { state: 'closed' })
})

test('live state: a terminal running another conversation closes the entry of the old one; the entry of its own stays live', () => {
  const old = term(1)
  const now = term(1, { resume: 'r1-new' })
  const plain = term(2)
  const got = (sessionId?: string | null): Listings => ({
    workspaces: WS,
    complete: true,
    chats: [],
    agents: new Map([
      [
        'w-web',
        [
          { terminalId: 't1', state: 'working', stateStartedAt: 7, sessionId, title: 'Next task' },
          { terminalId: 't2', state: 'done', stateStartedAt: 8 },
        ],
      ],
    ]),
  })
  assert.notEqual(sessionKey(old), sessionKey(now))
  assert.deepEqual(liveOf([old, now, plain], got('r1-new')).sessions, {
    'terminal:t1#r1': { state: 'closed' },
    'terminal:t1#r1-new': { state: 'working', since: 7, title: 'Next task' },
    'terminal:t2#r2': { state: 'idle', since: 8 },
  })
  // A row that names no conversation keeps every entry of its terminal as Orca lists it.
  for (const sessionId of [undefined, null])
    assert.deepEqual(liveOf([old, now], got(sessionId)).sessions, {
      'terminal:t1#r1': { state: 'working', since: 7, title: 'Next task' },
      'terminal:t1#r1-new': { state: 'working', since: 7, title: 'Next task' },
    })
  // An entry that names no conversation takes the row's state whatever it runs.
  assert.deepEqual(liveOf([term(1, { resume: undefined })], got('r9')).sessions, {
    'terminal:t1': { state: 'working', since: 7, title: 'Next task' },
  })
})

test('live state: a chat whose conversation no chat row of its worktree carries is closed, only when Orca reports every chat there', () => {
  const old = chat(1, { resume: 'r-old' })
  const now = chat(1, { resume: 'r-new' })
  const chats = [
    row({ orcaSessionId: 'c1', state: 'working', updatedAt: 9, title: 'Chat' }),
    row({ orcaSessionId: 'c2', state: 'done', updatedAt: 3 }),
    row({ orcaSessionId: 'c3', state: 'done', worktreeId: 'w-other' }),
  ]
  const rows = [
    { terminalId: null, state: 'working', stateStartedAt: 9, sessionId: 'r-new' },
    { terminalId: null, state: 'done', stateStartedAt: 3, sessionId: 'r-c2' },
    { terminalId: 't1', state: 'done', stateStartedAt: 1, sessionId: 'r-old' },
  ]
  const got = (agents: Listings['agents'], listed = chats): Listings => ({
    workspaces: WS,
    complete: true,
    chats: listed,
    agents,
  })
  const asListed = { state: 'working', since: 9, title: 'Chat' }
  // A terminal running the old conversation does not keep the chat's entry live.
  assert.deepEqual(liveOf([old, now], got(new Map([['w-web', rows]]))).sessions, {
    'chat:c1#r-old': { state: 'closed' },
    'chat:c1#r-new': asListed,
  })
  // Each guard keeps today's state: the listing failed or was not asked, it holds 50 rows, it has
  // fewer chat rows than Orca's chats in that worktree, or a chat row names no conversation.
  const kept = { 'chat:c1#r-old': asListed }
  const filler = Array.from({ length: 47 }, (_, i) => ({
    terminalId: `f${i}`,
    state: 'done',
    stateStartedAt: 1,
  }))
  for (const agents of [
    new Map([['w-web', null]]),
    new Map(),
    new Map([['w-web', [...rows, ...filler]]]),
    new Map([['w-web', rows.slice(1)]]),
    new Map([['w-web', [{ ...rows[0], sessionId: null }, ...rows.slice(1)]]]),
    new Map([['w-web', [{ ...rows[0], sessionId: undefined }, ...rows.slice(1)]]]),
  ])
    assert.deepEqual(liveOf([old], got(agents)).sessions, kept)
  // A chat entry that names no conversation, and one whose chat Orca no longer lists, read as before.
  assert.deepEqual(
    liveOf([chat(1), chat(9, { resume: 'r9' })], got(new Map([['w-web', rows]]))).sessions,
    { 'chat:c1': asListed, 'chat:c9#r9': { state: 'closed' } },
  )
  // The chats of another worktree do not count toward this one.
  assert.deepEqual(
    liveOf([old], got(new Map([['w-web', rows.slice(0, 2)]]), [...chats, chats[2]])).sessions,
    { 'chat:c1#r-old': { state: 'closed' } },
  )
})

// The worker over a stand-in kanban CLI that lists and shows the cards in CARDS (a JSON file), and
// logs each `session` write; and a stand-in Orca CLI whose `agent list --json` answers CHATS, or
// fails while FAIL exists.
test('a terminal session that names no conversation takes the one its row reports, of an agent Orca resumes', () => {
  const open = (n: number, extra: Partial<Session> = {}) =>
    term(n, { resume: undefined, agent: undefined, ...extra })
  const at = (n: number, extra: Partial<HostAgent> = {}): HostAgent => ({
    terminalId: `t${n}`,
    state: 'working',
    stateStartedAt: 1,
    sessionId: `s-${n}`,
    agent: 'gemini',
    ...extra,
  })
  const cards = [
    { id: 'web-1', sessions: [open(1), open(2, { agent: 'codex' }), term(3), chat(1)] },
    {
      id: 'web-2',
      sessions: [
        open(4, { agent: 'codex' }),
        open(5),
        open(6),
        open(7),
        open(8, { workspace: 'identity:api' }),
        open(9),
      ],
    },
    { id: 'web-3' },
    // A conversation another entry of the card already names: that entry is the one to follow.
    { id: 'web-4', sessions: [term(1, { resume: 's-10' }), open(10)] },
  ]
  const agents = new Map<string, HostAgent[] | null>([
    [
      'w-web',
      [
        at(1),
        at(2, { agent: 'codex' }),
        at(3),
        // Another agent than the session's, no conversation, an agent Orca does not resume, and an
        // id that is not one plain word.
        at(4),
        at(5, { sessionId: null }),
        at(6, { agent: 'claude-agent-teams' }),
        at(7, { sessionId: '--json' }),
        at(10),
      ],
    ],
    // A listing that failed.
    ['identity:api', null],
  ])
  assert.deepEqual(fillsOf(cards, { workspaces: WS, agents }), [
    { id: 'web-1', terminal: 't1', agent: 'gemini', resume: 's-1' },
    { id: 'web-1', terminal: 't2', agent: 'codex', resume: 's-2' },
  ])
  assert.deepEqual(fillsOf(cards, { workspaces: WS, agents: new Map() }), [])
})

const STUBS = mkdtempSync(join(tmpdir(), 'kanban-live-stub-'))
const CARDS = join(STUBS, 'cards.json')
const WRITES = join(STUBS, 'writes.json')
const WRITE_FAIL = join(STUBS, 'write-fail')
const CHATS = join(STUBS, 'chats.json')
const FAIL = join(STUBS, 'orca-fail')
const LISTS = join(STUBS, 'orca-lists')
const CLI = join(STUBS, 'kanban')
const PYTHON = writePython(STUBS)
writeFileSync(
  CLI,
  `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
const cards = JSON.parse(fs.readFileSync(${JSON.stringify(CARDS)}, 'utf8'))
if (a[0] === 'list') console.log(JSON.stringify({ updated: 'u', cards }))
else if (a[0] === 'session') {
  if (fs.existsSync(${JSON.stringify(WRITE_FAIL)})) { console.error('kanban: the board is locked'); process.exit(1) }
  const log = ${JSON.stringify(WRITES)}
  fs.writeFileSync(log, JSON.stringify([...(fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, 'utf8')) : []), a]))
} else if (a[0] === 'show' && cards.some((c) => c.id === a[1])) console.log(JSON.stringify(cards.find((c) => c.id === a[1])))
else { console.error('kanban: no card ' + a[1]); process.exit(1) }
`,
)
chmodSync(CLI, 0o755)
const ORCA = join(STUBS, 'orca')
writeFileSync(
  ORCA,
  `#!/usr/bin/env node
const fs = require('fs'); const a = process.argv.slice(2)
fs.writeFileSync(${JSON.stringify(LISTS)}, String(Number(fs.existsSync(${JSON.stringify(LISTS)}) ? fs.readFileSync(${JSON.stringify(LISTS)}, 'utf8') : 0) + 1))
if (fs.existsSync(${JSON.stringify(FAIL)}) || a[0] !== 'agent' || a[1] !== 'list') { process.stdout.write(JSON.stringify({ ok: false, error: { message: 'the Orca runtime is not reachable' } })); process.exit(1) }
process.stdout.write(JSON.stringify({ ok: true, result: { agents: JSON.parse(fs.readFileSync(${JSON.stringify(CHATS)}, 'utf8')) } }))
`,
)
chmodSync(ORCA, 0o755)

const STORE = mkdtempSync(join(tmpdir(), 'kanban-live-store-'))
const ROOT = realpathSync(mkdtempSync(join(tmpdir(), 'live-board-')))
writeFileSync(join(STORE, 'registry.json'), JSON.stringify({ [ROOT]: 'live' }))
writeFileSync(join(STORE, 'live.json'), '{}')
const FILE = join(STORE, 'live.json')

const card = (id: string, sessions?: Session[]): Card => ({
  id,
  project: 'web',
  title: `Card ${id}`,
  status: 'progress',
  model: null,
  ref: null,
  repo: null,
  deps: [],
  check: null,
  parent: null,
  notes: [],
  verdict: null,
  ...(sessions ? { sessions } : {}),
})
/** What the stand-ins answer: the board's cards, Orca's chats, and whether its CLI fails. */
function world(cards: Card[], chats: unknown[] = [], orcaFails = false, writeFails = false) {
  writeFileSync(CARDS, JSON.stringify(cards))
  // The worker reads a board again when its file changes.
  writeFileSync(FILE, JSON.stringify({ cards }))
  writeFileSync(CHATS, JSON.stringify(chats))
  writeFileSync(WRITES, '[]')
  writeFileSync(LISTS, '0')
  for (const [path, on] of [
    [FAIL, orcaFails],
    [WRITE_FAIL, writeFails],
  ] as const) {
    if (on) writeFileSync(path, '')
    else rmSync(path, { force: true })
  }
}
const writes = (): string[][] => JSON.parse(readFileSync(WRITES, 'utf8'))
const orcaRuns = () => Number(readFileSync(LISTS, 'utf8'))

/** How the pages name the board's workspace: its folder, then Orca's name for it. */
const WEB = `${basename(ROOT)} · web-app`
const WORKSPACES = [
  { id: 'w-web', kind: 'folder', name: 'web-app', path: ROOT, branch: null, hostId: 'local' },
  {
    id: 'identity:api',
    kind: 'worktree',
    name: 'main',
    path: '/w/api',
    branch: 'main',
    hostId: 'local',
  },
]
type Agents = Record<
  string,
  | {
      terminalId: string | null
      state: string
      stateStartedAt: number
      sessionId?: string | null
      agent?: string | null
    }[]
  | 'fail'
>
/** The grants the send tests use (src/tests/send.test.ts GRANTED). */
const GRANTED = ['storage:own', 'workspace:write', 'workspace:read', 'agent:launch', 'agent:read']
function host(agents: Agents = {}, capabilities = GRANTED, truncated = false) {
  return mockHost({
    capabilities,
    results: {
      'workspace.readContext': () => ({
        workspaceId: 'w-web',
        branch: '',
        displayName: 'web-app',
        terminals: [],
      }),
      'workspace.list': () => ({ workspaces: WORKSPACES, truncated }),
      'agents.list': (p: { workspaceId: string }) => {
        const a = agents[p.workspaceId]
        if (a === 'fail') throw new Error('no such workspace')
        return { agents: (a ?? []).map((x) => ({ title: null, agent: 'claude', ...x })) }
      },
      'terminal.focus': () => ({ focused: true }),
      'agent.resume': (p: { sessionId: string }) => ({
        terminalId: `t-new-${p.sessionId}`,
        started: true,
      }),
    },
  })
}
const plugin = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) =>
    main.default(orca, CLI, STORE, ORCA, undefined, PYTHON),
}
async function worker(h = host()) {
  const w = await mountWorker(plugin, { host: h })
  const list = await w.request('kanban.list', { root: ROOT })
  assert.equal(list.board?.file, FILE)
  return w
}
const changes = (w: Awaited<ReturnType<typeof worker>>) =>
  w.posts.filter((p) => p.event === 'kanban.changed').length

test('kanban.sessions: one Orca CLI run and one agents.list per workspace the terminals name', async () => {
  world(
    [
      card('web-1', [chat(1), term(1)]),
      card('web-2', [term(2, { workspace: undefined, worktree: 'uuid::/w/api' }), term(3)]),
      card('web-3'),
    ],
    [row({ orcaSessionId: 'c1', state: 'working', updatedAt: 9 })],
  )
  const h = host({
    'w-web': [{ terminalId: 't1', state: 'waiting', stateStartedAt: 4 }],
    'identity:api': [{ terminalId: 't2', state: 'working', stateStartedAt: 6 }],
  })
  const w = await worker(h)
  try {
    const out = await w.request('kanban.sessions', { board: FILE })
    assert.deepEqual(out.sessions, {
      'chat:c1': { state: 'working', since: 9 },
      'terminal:t1#r1': { state: 'needs-you', since: 4 },
      'terminal:t2#r2': { state: 'working', since: 6 },
      'terminal:t3#r3': { state: 'closed' },
    })
    assert.deepEqual(out.workspaces, { 'w-web': WEB, 'uuid::/w/api': 'api · main' })
    assert.equal(orcaRuns(), 1)
    assert.deepEqual(
      h
        .callsOf('agents.list')
        .map((c) => (c as { workspaceId?: string } | undefined)?.workspaceId)
        .sort(),
      ['identity:api', 'w-web'],
    )
    assert.deepEqual(h.refusals, [])
  } finally {
    await w.deactivate()
  }
})

test('kanban.sessions: one agents.list per worktree of the listed chats whose entries name a conversation, shared with the terminals', async () => {
  world(
    [
      card('web-1', [chat(1, { resume: 'r-old' }), term(1), chat(1, { resume: 'r-new' })]),
      card('web-2', [chat(2, { resume: 'r2' }), chat(3), chat(4, { resume: 'r4' })]),
    ],
    [
      row({ orcaSessionId: 'c1', state: 'working', updatedAt: 9 }),
      row({ orcaSessionId: 'c2', state: 'done', updatedAt: 2, worktreeId: 'uuid::/w/chats' }),
      row({ orcaSessionId: 'c3', state: 'done', updatedAt: 3, worktreeId: 'uuid::/w/plain' }),
    ],
  )
  const h = host({
    'w-web': [
      { terminalId: null, state: 'working', stateStartedAt: 9, sessionId: 'r-new' },
      { terminalId: 't1', state: 'done', stateStartedAt: 4, sessionId: 'r1' },
    ],
    'uuid::/w/chats': 'fail',
  })
  const w = await worker(h)
  try {
    const out = await w.request('kanban.sessions', { board: FILE })
    assert.deepEqual(out.sessions, {
      'chat:c1#r-old': { state: 'closed' },
      'terminal:t1#r1': { state: 'idle', since: 4 },
      'chat:c1#r-new': { state: 'working', since: 9 },
      'chat:c2#r2': { state: 'idle', since: 2 },
      'chat:c3': { state: 'idle', since: 3 },
      'chat:c4#r4': { state: 'closed' },
    })
    // Not the worktree of a chat entry without a conversation (c3), nor of a chat Orca lists no more (c4).
    assert.deepEqual(
      h
        .callsOf('agents.list')
        .map((c) => (c as { workspaceId?: string } | undefined)?.workspaceId)
        .sort(),
      ['uuid::/w/chats', 'w-web'],
    )
  } finally {
    await w.deactivate()
  }
})

test('kanban.sessions: a failed listing leaves its sessions unknown; the others still answer', async () => {
  world([card('web-1', [chat(1), term(1), term(2, { workspace: 'identity:api' })])], [], true)
  const w = await worker(
    host({
      'w-web': 'fail',
      'identity:api': [{ terminalId: 't2', state: 'done', stateStartedAt: 1 }],
    }),
  )
  try {
    const out = await w.request('kanban.sessions', { board: FILE })
    assert.deepEqual(out.sessions, {
      'chat:c1': { state: null },
      'terminal:t1#r1': { state: null },
      'terminal:t2#r2': { state: 'idle', since: 1 },
    })
  } finally {
    await w.deactivate()
  }
})

test('kanban.sessions: without agent:read nothing is read of Orca and every session is unknown', async () => {
  world(
    [card('web-1', [term(1), term(2, { workspace: 'w-gone', pane: 'p2' }), chat(3)])],
    [row({ orcaSessionId: 'c3', state: 'working' })],
  )
  const h = host(
    { 'w-web': [{ terminalId: 't1', state: 'working', stateStartedAt: 1 }] },
    GRANTED.filter((g) => g !== 'agent:read'),
  )
  const w = await worker(h)
  try {
    const out = await w.request('kanban.sessions', { board: FILE })
    assert.deepEqual(out.sessions, {
      'terminal:t1#r1': { state: null },
      'terminal:t2#r2': { state: null },
      'chat:c3': { state: null },
    })
    assert.deepEqual(out.workspaces, { 'w-web': WEB })
    assert.deepEqual(h.callsOf('agents.list'), [])
    assert.equal(orcaRuns(), 0)
    assert.deepEqual(h.refusals, [])
  } finally {
    await w.deactivate()
  }
})

test('kanban.sessions: a board with no sessions asks Orca nothing; another board is refused', async () => {
  world([card('web-1')])
  const h = host()
  const w = await worker(h)
  try {
    assert.deepEqual(await w.request('kanban.sessions', { board: FILE }), {
      sessions: {},
      workspaces: {},
    })
    assert.equal(orcaRuns(), 0)
    assert.deepEqual(h.callsOf('agents.list'), [])
    await assert.rejects(
      w.request('kanban.sessions', { board: '/elsewhere.json' }),
      /Unknown board/,
    )
  } finally {
    await w.deactivate()
  }
})

test('kanban.sessions: a board of terminal sessions runs no Orca CLI, even when they record a pane', async () => {
  world([card('web-1', [term(1, { pane: 'tab:leaf' }), term(2, { pane: 'tab:other' })])])
  const h = host({ 'w-web': [{ terminalId: 't1', state: 'blocked', stateStartedAt: 3 }] })
  const w = await worker(h)
  try {
    const out = await w.request('kanban.sessions', { board: FILE })
    assert.deepEqual(out.sessions, {
      'terminal:t1#r1': { state: 'needs-you', since: 3 },
      'terminal:t2#r2': { state: 'closed' },
    })
    assert.equal(orcaRuns(), 0)
    assert.equal(h.callsOf('agents.list').length, 1)
  } finally {
    await w.deactivate()
  }
})

test('kanban.sessions: a truncated workspace list closes no session for its workspace alone', async () => {
  world([card('web-1', [term(1), term(2, { workspace: 'w-gone' })])])
  const w = await worker(host({ 'w-web': [] }, GRANTED, true))
  try {
    const out = await w.request('kanban.sessions', { board: FILE })
    assert.deepEqual(out.sessions, {
      'terminal:t1#r1': { state: 'closed' },
      'terminal:t2#r2': { state: null },
    })
  } finally {
    await w.deactivate()
  }
})

test('kanban.sessions records the conversation Orca reports for a terminal session that names none, so Resume can reopen it', async () => {
  const open = term(1, { resume: undefined, agent: undefined })
  world([card('web-1', [open, term(2)])], [])
  const rows = {
    'w-web': [
      { terminalId: 't1', state: 'working', stateStartedAt: 4, sessionId: 'g-1', agent: 'gemini' },
      { terminalId: 't2', state: 'done', stateStartedAt: 5, sessionId: 'r2' },
    ],
  }
  const w = await worker(host(rows))
  try {
    const before = changes(w)
    const out = await w.request('kanban.sessions', { board: FILE })
    assert.deepEqual(out.sessions['terminal:t1'], { state: 'working', since: 4 })
    assert.deepEqual(writes(), [
      ['session', 'web-1', '--', '--terminal', 't1', '--resume', 'g-1', '--agent', 'gemini'],
    ])
    assert.equal(changes(w) - before, 1)
  } finally {
    await w.deactivate()
  }
  // Without agent:read nothing is read of Orca, so nothing is recorded.
  world([card('web-1', [open])], [])
  const blind = await worker(host(rows, ['workspace:read']))
  try {
    await blind.request('kanban.sessions', { board: FILE })
    assert.deepEqual(writes(), [])
  } finally {
    await blind.deactivate()
  }
  // A write that fails goes to the log, and the live state still answers.
  world([card('web-1', [open])], [], false, true)
  const locked = await worker(host(rows))
  try {
    const out = await locked.request('kanban.sessions', { board: FILE })
    assert.deepEqual(out.sessions['terminal:t1'], { state: 'working', since: 4 })
    assert.ok(locked.logs.some((l) => /recording the session of web-1 in t1: .*locked/.test(l)))
  } finally {
    await locked.deactivate()
  }
})

test("Orca's status change records a terminal's conversation on each card that holds the terminal without one, with no panel open", async () => {
  const open = term(1, { resume: undefined, agent: undefined })
  world([card('web-1', [open, term(2)])], [])
  const rows = {
    'w-web': [
      { terminalId: 't1', state: 'working', stateStartedAt: 4, sessionId: 'g-1', agent: 'gemini' },
    ],
  }
  const status = (terminalId: string, sessionId?: string) => ({
    workspaceId: 'w-web',
    workspaceListId: 'w-web',
    paneKey: `p-${terminalId}`,
    terminalId,
    state: 'working' as const,
    receivedAt: 4,
    ...(sessionId ? { sessionId } : {}),
  })
  // No kanban.list first: the worker has never shown this board.
  const h = host(rows)
  const w = await mountWorker(plugin, { host: h })
  let named = 0
  const emit = async (terminalId: string, sessionId?: string) => {
    if (sessionId) named++
    await w.emit('agent.status.changed', status(terminalId, sessionId))
  }
  /** The status fills run one after another, after the event, and each change that names a
   * conversation starts its fill with workspace.list. Settling sends one more, for a terminal no card
   * holds, and waits for every call: once the last one comes, every earlier fill is done. */
  const settle = async () => {
    await emit('t9', 'x-9')
    for (let i = 0; i < 500 && h.callsOf('workspace.list').length < named; i++)
      await new Promise((r) => setTimeout(r, 10))
    assert.equal(h.callsOf('workspace.list').length, named)
  }
  try {
    // A change that names no conversation, or a terminal no card holds without one, writes nothing.
    await emit('t1')
    await emit('t9', 'x-9')
    await emit('t2', 'r2')
    await settle()
    assert.deepEqual(writes(), [])
    await emit('t1', 'g-1')
    await settle()
    assert.deepEqual(writes(), [
      ['session', 'web-1', '--', '--terminal', 't1', '--resume', 'g-1', '--agent', 'gemini'],
    ])
    assert.equal(changes(w), 1)
    // Held with its conversation, the terminal writes nothing again...
    const held = { ...open, resume: 'g-1', agent: 'gemini' }
    world([card('web-1', [held, term(2)])], [])
    await emit('t1', 'g-1')
    await settle()
    assert.deepEqual(writes(), [])
    // ...until the same agent takes on a second card, which the CLI records with no conversation.
    world([card('web-1', [held, term(2)]), card('web-2', [open])], [])
    await emit('t1', 'g-1')
    await settle()
    assert.deepEqual(writes(), [
      ['session', 'web-2', '--', '--terminal', 't1', '--resume', 'g-1', '--agent', 'gemini'],
    ])
  } finally {
    await w.deactivate()
  }
  // Without agent:read nothing is read or recorded.
  world([card('web-1', [open])], [])
  const bh = host(rows, ['workspace:read'])
  const blind = await mountWorker(plugin, { host: bh })
  try {
    await blind.emit('agent.status.changed', status('t1', 'g-1'))
    // Its fill stops before its first call, so it is over once the pending callbacks have run.
    await new Promise((r) => setImmediate(r))
    assert.deepEqual(bh.callsOf('workspace.list'), [])
    assert.deepEqual(writes(), [])
  } finally {
    await blind.deactivate()
  }
})

test('Show focuses a terminal recorded on the card it names, and nothing else', async () => {
  world([card('web-1', [term(1), chat(2)]), card('web-2', [term(5)])])
  const h = host()
  const w = await worker(h)
  try {
    assert.deepEqual(
      await w.request('kanban.showAgent', { terminalId: 't1', board: FILE, id: 'web-1' }),
      { focused: true },
    )
    for (const [input, why] of [
      [{ terminalId: 't5', board: FILE, id: 'web-1' }, /not one of the sessions recorded on web-1/],
      [{ terminalId: 'c2', board: FILE, id: 'web-1' }, /not one of the sessions/],
      [{ terminalId: 't1', board: '/elsewhere.json', id: 'web-1' }, /Unknown board/],
      [{ terminalId: 't1', board: FILE, id: '../x' }, /Invalid card id/],
      [{ terminalId: 't1', board: FILE, id: 'web-9' }, /no card web-9/],
      // Without a card, only a terminal this worker sent a card to.
      [{ terminalId: 't1' }, /Only an agent a card was sent to/],
    ] as const)
      await assert.rejects(w.request('kanban.showAgent', input as never), why)
    assert.deepEqual(h.callsOf('terminal.focus'), [{ terminalId: 't1' }])
  } finally {
    await w.deactivate()
  }
})

test('Resume starts the recorded session in its workspace and records the new terminal on the same entry', async () => {
  world([
    card('web-1', [
      term(1),
      term(2, { workspace: undefined, worktree: 'uuid::/w/api', agent: 'codex' }),
    ]),
  ])
  const h = host()
  const w = await worker(h)
  try {
    const before = changes(w)
    const one = await w.request('kanban.resume', { id: 'web-1', board: FILE, resume: 'r1' })
    assert.deepEqual(one, { terminalId: 't-new-r1', started: true })
    await w.request('kanban.resume', { id: 'web-1', board: FILE, resume: 'r2' })
    assert.deepEqual(h.callsOf('agent.resume'), [
      { workspaceId: 'w-web', agent: 'claude', sessionId: 'r1' },
      { workspaceId: 'uuid::/w/api', agent: 'codex', sessionId: 'r2' },
    ])
    // No --progress <status>: Resume sends no prompt and moves nothing.
    assert.deepEqual(writes(), [
      ['session', 'web-1', '--', '--terminal', 't-new-r1', '--resume', 'r1'],
      ['session', 'web-1', '--', '--terminal', 't-new-r2', '--resume', 'r2'],
    ])
    assert.equal(changes(w) - before, 2)
  } finally {
    await w.deactivate()
  }
})

test('Resume of a session Orca already runs records that terminal the same way', async () => {
  world([card('web-1', [term(1)])])
  const h = mockHost({
    capabilities: ['agent:launch'],
    results: {
      'workspace.readContext': () => ({
        workspaceId: 'w-web',
        branch: '',
        displayName: 'web-app',
        terminals: [],
      }),
      'workspace.list': () => ({ workspaces: WORKSPACES, truncated: false }),
      'agent.resume': () => ({ terminalId: 't-running', started: false }),
    },
  })
  const w = await worker(h)
  try {
    assert.deepEqual(await w.request('kanban.resume', { id: 'web-1', board: FILE, resume: 'r1' }), {
      terminalId: 't-running',
      started: false,
    })
    assert.deepEqual(writes(), [
      ['session', 'web-1', '--', '--terminal', 't-running', '--resume', 'r1'],
    ])
  } finally {
    await w.deactivate()
  }
})

test('Resume refuses a session not on the card, a chat, and one without an agent Orca resumes or a workspace', async () => {
  world([
    card('web-1', [
      term(1),
      chat(2, { resume: 'r-chat' }),
      term(3, { agent: undefined }),
      term(4, { agent: 'my-own-agent' }),
      term(5, { workspace: undefined }),
    ]),
    card('web-2', [term(6)]),
  ])
  const h = host()
  const w = await worker(h)
  try {
    for (const [resume, why] of [
      ['r6', /not a terminal session recorded on web-1/],
      ['r-chat', /not a terminal session recorded/],
      ['', /not a terminal session recorded/],
      ['r3', /an agent the card does not name/],
      ['r4', /cannot resume my-own-agent sessions/],
      ['r5', /which workspace/],
    ] as const)
      await assert.rejects(w.request('kanban.resume', { id: 'web-1', board: FILE, resume }), why)
    await assert.rejects(
      w.request('kanban.resume', { id: 'web-1', board: '/elsewhere.json', resume: 'r1' }),
      /Unknown board/,
    )
    assert.deepEqual(h.callsOf('agent.resume'), [])
    assert.deepEqual(writes(), [])
  } finally {
    await w.deactivate()
  }
})

test('a Resume whose card write fails still answers the terminal, and says the card was not updated', async () => {
  world([card('web-1', [term(1)])], [], false, true)
  const w = await worker(host())
  try {
    const out = await w.request('kanban.resume', { id: 'web-1', board: FILE, resume: 'r1' })
    assert.equal(out.terminalId, 't-new-r1')
    assert.match(
      out.cardError ?? '',
      /^Resumed, but the card could not be updated: kanban: the board is locked/,
    )
  } finally {
    await w.deactivate()
  }
})
