// The live state of a card's sessions (src/live.ts), and the worker's kanban.sessions, Show and
// Resume over a mock host, a stand-in kanban CLI and a stand-in Orca CLI. No test lists, focuses or
// resumes a real session.
import './testenv'
import { chmodSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'
import { liveOf, liveState, listIdOf, sessionKey, workspaceOf, type Listings } from './live'
import type { CliAgent, Ws } from './send'
import type { Card, Session } from './protocol'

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
  assert.equal(sessionKey(term(1)), 'terminal:t1')
  assert.equal(sessionKey(chat(1)), 'chat:c1')
})

test('live state: a listed session takes its state and time; one a listing that succeeded lacks is closed', () => {
  const got: Listings = {
    workspaces: WS,
    complete: true,
    chats: [
      row({ orcaSessionId: 'c1', state: 'working', updatedAt: 11 }),
      row({ orcaSessionId: 'c2', state: 'waiting', lastAssistantMessage: 'Which one?' }),
      row({ kind: 'terminal', paneKey: 'p3', state: 'blocked', lastAssistantMessage: 'Allow?' }),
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
  const out = liveOf([chat(1), chat(2), chat(9), term(1), term(3, { pane: 'p3' }), term(9)], got)
  assert.deepEqual(out.sessions, {
    'chat:c1': { state: 'working', since: 11 },
    'chat:c2': { state: 'needs-you', since: 5, reply: 'Which one?' },
    'chat:c9': { state: 'closed' },
    'terminal:t1': { state: 'idle', since: 21 },
    'terminal:t3': { state: 'needs-you', since: 23, reply: 'Allow?' },
    'terminal:t9': { state: 'closed' },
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
    'terminal:t1': { state: null },
    'terminal:t2': { state: 'working', since: 3 },
  })
  // A workspace not asked (agents:read not granted) is unknown too.
  assert.deepEqual(
    liveOf([term(1)], { workspaces: WS, complete: true, chats: [], agents: new Map() }).sessions,
    {
      'terminal:t1': { state: null },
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
    'terminal:t1': { state: 'closed' },
    'terminal:t2': { state: 'closed' },
    'terminal:t3': { state: 'closed' },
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
    { 'terminal:t1': { state: null } },
  )
  // A truncated list may only have left the workspace out: unknown, not closed.
  assert.deepEqual(
    liveOf([gone, known], {
      workspaces: WS,
      complete: false,
      chats: [],
      agents: new Map([['identity:api', []]]),
    }).sessions,
    { 'terminal:t1': { state: null }, 'terminal:t3': { state: 'closed' } },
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
  assert.equal(out.sessions['terminal:t1'].title, 'x'.repeat(200))
  assert.equal('title' in out.sessions['terminal:t2'], false)
  // A closed session has no row, so no title.
  assert.deepEqual(out.sessions['terminal:t3'], { state: 'closed' })
})

test('only a session that needs you carries the last reply, cut to a few lines', () => {
  const long = 'x'.repeat(2000)
  const out = liveOf([chat(1), chat(2)], {
    workspaces: WS,
    complete: true,
    chats: [
      row({ orcaSessionId: 'c1', state: 'done', lastAssistantMessage: 'Done.' }),
      row({ orcaSessionId: 'c2', state: 'blocked', lastAssistantMessage: long }),
    ],
    agents: new Map(),
  })
  assert.equal(out.sessions['chat:c1'].reply, undefined)
  assert.equal(out.sessions['chat:c2'].reply?.length, 500)
})

// The worker over a stand-in kanban CLI that lists and shows the cards in CARDS (a JSON file), and
// logs each `session` write; and a stand-in Orca CLI whose `agent list --json` answers CHATS, or
// fails while FAIL exists.
const STUBS = mkdtempSync(join(tmpdir(), 'kanban-live-stub-'))
const CARDS = join(STUBS, 'cards.json')
const WRITES = join(STUBS, 'writes.json')
const WRITE_FAIL = join(STUBS, 'write-fail')
const CHATS = join(STUBS, 'chats.json')
const FAIL = join(STUBS, 'orca-fail')
const LISTS = join(STUBS, 'orca-lists')
const CLI = join(STUBS, 'kanban')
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
  { terminalId: string; state: string; stateStartedAt: number }[] | 'fail'
>
/** The grants the send tests use (src/send.test.ts GRANTED). */
const GRANTED = [
  'storage:own',
  'workspace:write',
  'workspace:read',
  'agent:launch',
  'agent:read',
  'terminal:send',
]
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
      'workspace.open': () => ({ opened: true }),
      'agent.resume': (p: { sessionId: string }) => ({
        terminalId: `t-new-${p.sessionId}`,
        started: true,
      }),
    },
  })
}
const plugin = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) => main.default(orca, CLI, STORE, ORCA),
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
      'terminal:t1': { state: 'needs-you', since: 4 },
      'terminal:t2': { state: 'working', since: 6 },
      'terminal:t3': { state: 'closed' },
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
      'terminal:t1': { state: null },
      'terminal:t2': { state: 'idle', since: 1 },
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
      'terminal:t1': { state: null },
      'terminal:t2': { state: null },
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

test('kanban.sessions: a truncated workspace list closes no session for its workspace alone', async () => {
  world([card('web-1', [term(1), term(2, { workspace: 'w-gone' })])])
  const w = await worker(host({ 'w-web': [] }, GRANTED, true))
  try {
    const out = await w.request('kanban.sessions', { board: FILE })
    assert.deepEqual(out.sessions, {
      'terminal:t1': { state: 'closed' },
      'terminal:t2': { state: null },
    })
  } finally {
    await w.deactivate()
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

test("Open workspace shows the workspace recorded on the card's chat, and nothing else", async () => {
  world([
    card('web-1', [term(1), chat(2), chat(3, { workspace: undefined, worktree: 'uuid::/w/api' })]),
    card('web-2', [chat(5, { workspace: 'w-api' })]),
  ])
  const h = host()
  const w = await worker(h)
  try {
    assert.deepEqual(
      await w.request('kanban.openWorkspace', { board: FILE, id: 'web-1', chat: 'c2' }),
      { opened: true },
    )
    for (const [input, why] of [
      [{ board: FILE, id: 'web-1', chat: 'c5' }, /not one of the sessions recorded on web-1/],
      [{ board: FILE, id: 'web-1', chat: 't1' }, /not one of the sessions/],
      [{ board: FILE, id: 'web-1', chat: '' }, /not one of the sessions/],
      [{ board: FILE, id: 'web-1', chat: 'c3' }, /no workspace recorded/],
      [{ board: '/elsewhere.json', id: 'web-1', chat: 'c2' }, /Unknown board/],
      [{ board: FILE, id: '../x', chat: 'c2' }, /Invalid card id/],
      [{ board: FILE, id: 'web-9', chat: 'c2' }, /no card web-9/],
    ] as const)
      await assert.rejects(w.request('kanban.openWorkspace', input as never), why)
    // The workspace comes from the card, whichever card names the chat.
    await w.request('kanban.openWorkspace', { board: FILE, id: 'web-2', chat: 'c5' })
    assert.deepEqual(h.callsOf('workspace.open'), [
      { workspaceId: 'w-web' },
      { workspaceId: 'w-api' },
    ])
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
    // No --progress: Resume sends no prompt and moves nothing.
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
