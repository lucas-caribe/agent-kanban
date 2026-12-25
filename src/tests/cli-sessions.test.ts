// The bundled kanban CLI's record of the Orca sessions that worked a card: a move to progress inside
// Orca records the calling terminal or chat, `kanban session` records one the panel sent the card to,
// one entry per agent conversation, filled in by its later writes; show and its JSON carry them.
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

const card = (id: string, status = 'pending', extra: object = {}) => ({
  id,
  project: 'web',
  title: `Card ${id}`,
  status,
  notes: [],
  ...extra,
})

/** A board file with `cards` on it (moved to two files by a first read), and the CLI run against it, with `env` as the Orca session. */
function boardOf(cards: object[] = [card('web-1')]) {
  const dir = mkdtempSync(join(tmpdir(), 'kanban-sessions-'))
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify({ updated: null, cards }))
  const run = (
    env: Record<string, string>,
    ...args: string[]
  ): { out: string; err: string; code: number } => {
    try {
      return {
        out: execFileSync(...command(CLI, args), {
          cwd: dir,
          env: isolatedEnv({ KANBAN_FILE: file, ...env }),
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
  assert.equal(run({}, 'list').code, 0)
  const raw = () => rawBoardFile(file)
  const read = () => readBoardFile(file)
  return { run, raw, read, sessions: (i = 0) => read().cards[i].sessions }
}

const OUTSIDE = {}
const TERMINAL = {
  ORCA_TERMINAL_HANDLE: 'term_1',
  ORCA_PANE_KEY: 'tab-1:leaf-1',
  ORCA_WORKSPACE_ID: 'repo-uuid::/w/app',
  CLAUDE_CODE_SESSION_ID: 'claude-1',
}
const CHAT = { ORCA_AGENT_SESSION_ID: 'chat-1', CLAUDE_CODE_SESSION_ID: 'claude-2' }
const AT = /^\d{4}-\d\d-\d\d \d\d:\d\d$/
/** Entries with `at` checked for its form and left out, so they compare as plain objects. */
const undated = (sessions: any[]) =>
  sessions.map(({ at, ...rest }) => {
    assert.match(at, AT)
    return rest
  })

test(
  'a terminal agent inside Orca that moves a card to progress is recorded with its ids',
  { skip },
  () => {
    const b = boardOf()
    assert.equal(b.run(TERMINAL, 'move', 'web-1', 'progress').code, 0)
    assert.deepEqual(undated(b.sessions()), [
      {
        kind: 'terminal',
        via: 'picked-up',
        agent: 'claude',
        worktree: 'repo-uuid::/w/app',
        terminal: 'term_1',
        pane: 'tab-1:leaf-1',
        resume: 'claude-1',
      },
    ])
    // The key order of the board file: kind, at, via, then the ids.
    assert.deepEqual(Object.keys(b.sessions()[0]).slice(0, 3), ['kind', 'at', 'via'])
    const shown = JSON.parse(b.run(OUTSIDE, 'show', 'web-1', '--json').out)
    assert.deepEqual(shown.sessions, b.sessions())
    const listed = JSON.parse(b.run(OUTSIDE, 'list', '--json').out)
    assert.deepEqual(listed.cards[0].sessions, b.sessions())
    assert.match(
      b.run(OUTSIDE, 'show', 'web-1').out,
      /^session: terminal \(claude\), picked up \d{4}-\d\d-\d\d \d\d:\d\d, id claude-1$/m,
    )
  },
)

test(
  'a chat inside Orca is recorded by its session id; a terminal handle wins over it',
  { skip },
  () => {
    const b = boardOf([card('web-1'), card('web-2'), card('web-3')])
    assert.equal(b.run(CHAT, 'move', 'web-1', 'progress').code, 0)
    assert.deepEqual(undated(b.sessions(0)), [
      { kind: 'chat', via: 'picked-up', agent: 'claude', chat: 'chat-1', resume: 'claude-2' },
    ])
    // Without Claude Code's session id, neither the agent nor the resume id is known.
    assert.equal(b.run({ ORCA_AGENT_SESSION_ID: 'chat-2' }, 'move', 'web-2', 'progress').code, 0)
    assert.deepEqual(undated(b.sessions(1)), [{ kind: 'chat', via: 'picked-up', chat: 'chat-2' }])
    assert.equal(b.run({ ...CHAT, ...TERMINAL }, 'move', 'web-3', 'progress').code, 0)
    assert.equal(b.sessions(2)[0].kind, 'terminal')
    assert.equal(b.sessions(2)[0].chat, undefined)
    // A session without the agent's own id shows none.
    assert.match(
      b.run(OUTSIDE, 'show', 'web-2').out,
      /^session: chat, picked up \d{4}-\d\d-\d\d \d\d:\d\d$/m,
    )
  },
)

test(
  'outside Orca a move records nothing, and a board without sessions reads as before',
  { skip },
  () => {
    const b = boardOf([card('web-1'), card('web-2')])
    assert.equal(b.run(OUTSIDE, 'move', 'web-1', 'progress').code, 0)
    // Claude Code's id alone is not an Orca session.
    assert.equal(b.run({ CLAUDE_CODE_SESSION_ID: 'claude-1' }, 'move', 'web-2', 'progress').code, 0)
    assert.ok(!b.raw().includes('sessions'))
    assert.ok(!('sessions' in JSON.parse(b.run(OUTSIDE, 'show', 'web-1', '--json').out)))
    assert.ok(!('sessions' in JSON.parse(b.run(OUTSIDE, 'list', '--json').out).cards[0]))
    assert.ok(!/^session:/m.test(b.run(OUTSIDE, 'show', 'web-1').out))
  },
)

test(
  'one entry per conversation: moving to progress again adds none, another session adds its own',
  { skip },
  () => {
    const b = boardOf()
    b.run(TERMINAL, 'move', 'web-1', 'progress')
    b.run(TERMINAL, 'move', 'web-1', 'review')
    b.run(TERMINAL, 'move', 'web-1', 'progress')
    assert.equal(b.sessions().length, 1)
    b.run(
      { ...TERMINAL, ORCA_TERMINAL_HANDLE: 'term_2', CLAUDE_CODE_SESSION_ID: 'claude-3' },
      'move',
      'web-1',
      'progress',
    )
    b.run(CHAT, 'move', 'web-1', 'progress')
    b.run(CHAT, 'move', 'web-1', 'progress')
    assert.deepEqual(
      b.sessions().map((s: any) => s.terminal ?? s.chat),
      ['term_1', 'term_2', 'chat-1'],
    )
  },
)

test(
  'a later write from a session on the card fills in what its entry lacks, and changes nothing else',
  { skip },
  () => {
    const b = boardOf()
    assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', '--terminal', 'term_1').code, 0)
    const sent = b.sessions()[0]
    assert.deepEqual(undated([sent]), [{ kind: 'terminal', via: 'sent', terminal: 'term_1' }])
    // A note from that terminal completes the entry; its date and how it took the card stay.
    assert.equal(b.run(TERMINAL, 'note', 'web-1', 'started').code, 0)
    assert.deepEqual(b.sessions(), [
      {
        kind: 'terminal',
        at: sent.at,
        via: 'sent',
        agent: 'claude',
        worktree: 'repo-uuid::/w/app',
        terminal: 'term_1',
        pane: 'tab-1:leaf-1',
        resume: 'claude-1',
      },
    ])
    // A key already known is never replaced.
    b.run({ ...TERMINAL, ORCA_PANE_KEY: 'tab-9:leaf-9' }, 'set', 'web-1', 'ref', 'PR-1')
    assert.equal(b.sessions().length, 1)
    assert.equal(b.sessions()[0].pane, 'tab-1:leaf-1')
  },
)

test(
  'each card write fills in: move, note, close and set; none adds a session unless it moves to progress',
  { skip },
  () => {
    for (const write of [
      ['move', 'web-1', 'review'],
      ['note', 'web-1', 'hello'],
      ['close', 'web-1', 'done'],
      ['set', 'web-1', 'ref', 'WEB-1'],
    ]) {
      const b = boardOf()
      b.run(OUTSIDE, 'session', 'web-1', '--', '--chat', 'chat-1')
      assert.equal(b.run(CHAT, ...write).code, 0, write.join(' '))
      assert.equal(b.sessions()[0].resume, 'claude-2', write.join(' '))
      // A session not on the card adds nothing with the same write.
      const other = boardOf()
      assert.equal(other.run(TERMINAL, ...write).code, 0)
      assert.equal(other.sessions(), undefined, write.join(' '))
    }
    // A write the command refuses saves nothing, the session included.
    const b = boardOf()
    const before = b.raw()
    assert.notEqual(b.run(TERMINAL, 'move', 'web-1', 'nowhere').code, 0)
    assert.notEqual(b.run(TERMINAL, 'move', 'web-9', 'progress').code, 0)
    assert.equal(b.raw(), before)
  },
)

test(
  'kanban session records a sent session, and with --progress moves a pending, blocked or review card',
  { skip },
  () => {
    const statuses = ['pending', 'blocked', 'review', 'progress', 'done', 'archived']
    const moved: Record<string, string> = {}
    const kept: Record<string, string> = {}
    for (const status of statuses) {
      const b = boardOf([card('web-1', status)])
      assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', '--chat', 'c-1').code, 0)
      kept[status] = b.read().cards[0].status
      const c = boardOf([card('web-1', status)])
      const args = [
        '--terminal',
        't-1',
        '--workspace',
        'identity:wt2:local:x',
        '--progress',
        status,
      ]
      assert.equal(c.run(OUTSIDE, 'session', 'web-1', '--', ...args).code, 0)
      moved[status] = c.read().cards[0].status
      assert.deepEqual(undated(c.sessions()), [
        { kind: 'terminal', via: 'sent', workspace: 'identity:wt2:local:x', terminal: 't-1' },
      ])
    }
    assert.deepEqual(kept, Object.fromEntries(statuses.map((s) => [s, s])))
    assert.deepEqual(moved, {
      pending: 'progress',
      blocked: 'progress',
      review: 'progress',
      progress: 'progress',
      done: 'done',
      archived: 'archived',
    })
  },
)

test(
  'kanban session takes every key, keeps one entry per session and fills it in',
  { skip },
  () => {
    const b = boardOf()
    const all = [
      '--chat',
      'c-1',
      '--workspace',
      'w-1',
      '--resume',
      'r-1',
      '--agent',
      'claude',
      '--pane',
      'p-1',
    ]
    assert.equal(b.run(OUTSIDE, 'session', 'web-1', ...all).code, 0)
    assert.deepEqual(undated(b.sessions()), [
      {
        kind: 'chat',
        via: 'sent',
        agent: 'claude',
        workspace: 'w-1',
        chat: 'c-1',
        pane: 'p-1',
        resume: 'r-1',
      },
    ])
    // The same chat sent again, and a later pick-up by it, add no entry.
    b.run(OUTSIDE, 'session', 'web-1', '--', '--chat', 'c-1', '--progress', 'pending')
    b.run({ ORCA_AGENT_SESSION_ID: 'c-1' }, 'move', 'web-1', 'progress')
    assert.equal(b.sessions().length, 1)
    assert.equal(b.sessions()[0].via, 'sent')
    assert.match(b.run(OUTSIDE, 'show', 'web-1').out, /^session: chat \(claude\), sent /m)
  },
)

test(
  'the same agent session id is the same session: reopened in another terminal, the entry takes that terminal and its pane',
  { skip },
  () => {
    const b = boardOf()
    const sent = ['--terminal', 'term_1', '--pane', 'p-1', '--resume', 'r-1', '--agent', 'claude']
    assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', ...sent, '--progress', 'pending').code, 0)
    const at = b.sessions()[0].at
    // The agent's own write from another terminal with no pane key: same entry, new terminal, no pane.
    const elsewhere = { ORCA_TERMINAL_HANDLE: 'term_2', CLAUDE_CODE_SESSION_ID: 'r-1' }
    assert.equal(b.run(elsewhere, 'note', 'web-1', 'back').code, 0)
    assert.deepEqual(b.sessions(), [
      { kind: 'terminal', at, via: 'sent', agent: 'claude', terminal: 'term_2', resume: 'r-1' },
    ])
    // Moved again, with a pane and a workspace: it takes the pane and fills in the rest; a move to
    // progress adds no second entry.
    const third = { ...TERMINAL, ORCA_TERMINAL_HANDLE: 'term_3', CLAUDE_CODE_SESSION_ID: 'r-1' }
    assert.equal(b.run(third, 'move', 'web-1', 'progress').code, 0)
    assert.deepEqual(b.sessions(), [
      {
        kind: 'terminal',
        at,
        via: 'sent',
        agent: 'claude',
        worktree: 'repo-uuid::/w/app',
        terminal: 'term_3',
        pane: 'tab-1:leaf-1',
        resume: 'r-1',
      },
    ])
    // Another agent session id in a new terminal is another session.
    b.run(
      { ...third, ORCA_TERMINAL_HANDLE: 'term_4', CLAUDE_CODE_SESSION_ID: 'r-2' },
      'move',
      'web-1',
      'progress',
    )
    assert.deepEqual(
      b.sessions().map((s: any) => [s.terminal, s.resume]),
      [
        ['term_3', 'r-1'],
        ['term_4', 'r-2'],
      ],
    )
  },
)

test(
  "a session reopened in another workspace takes that terminal's workspace and worktree; a move that names neither keeps them",
  { skip },
  () => {
    const b = boardOf()
    const sent = ['--workspace', 'ws-a', '--resume', 'r-1', '--agent', 'claude']
    assert.equal(
      b.run(
        OUTSIDE,
        'session',
        'web-1',
        '--',
        '--terminal',
        'term_1',
        ...sent,
        '--progress',
        'pending',
      ).code,
      0,
    )
    const at = b.sessions()[0].at
    // The agent's own write from term_1 fills in the worktree.
    const first = {
      ORCA_TERMINAL_HANDLE: 'term_1',
      ORCA_WORKSPACE_ID: 'repo-uuid::/w/a',
      CLAUDE_CODE_SESSION_ID: 'r-1',
    }
    assert.equal(b.run(first, 'note', 'web-1', 'one').code, 0)
    assert.deepEqual(b.sessions(), [
      {
        kind: 'terminal',
        at,
        via: 'sent',
        agent: 'claude',
        workspace: 'ws-a',
        worktree: 'repo-uuid::/w/a',
        terminal: 'term_1',
        resume: 'r-1',
      },
    ])
    // The same agent session reopened in another workspace's terminal: the entry takes that
    // terminal's worktree and drops the old workspace.
    const second = {
      ...first,
      ORCA_TERMINAL_HANDLE: 'term_2',
      ORCA_WORKSPACE_ID: 'repo-uuid::/w/b',
    }
    assert.equal(b.run(second, 'note', 'web-1', 'two').code, 0)
    assert.deepEqual(b.sessions(), [
      {
        kind: 'terminal',
        at,
        via: 'sent',
        agent: 'claude',
        worktree: 'repo-uuid::/w/b',
        terminal: 'term_2',
        resume: 'r-1',
      },
    ])
    // The panel sends the card to that session in a third terminal: the workspace replaces the worktree.
    const third = ['--terminal', 'term_3', '--workspace', 'ws-c', '--resume', 'r-1']
    assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', ...third).code, 0)
    assert.deepEqual(b.sessions(), [
      {
        kind: 'terminal',
        at,
        via: 'sent',
        agent: 'claude',
        workspace: 'ws-c',
        terminal: 'term_3',
        resume: 'r-1',
      },
    ])
    // Resume records the new terminal with no workspace: the session stays in the entry's workspace.
    const resumed = ['--terminal', 'term_4', '--resume', 'r-1']
    assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', ...resumed).code, 0)
    assert.deepEqual(b.sessions(), [
      {
        kind: 'terminal',
        at,
        via: 'sent',
        agent: 'claude',
        workspace: 'ws-c',
        terminal: 'term_4',
        resume: 'r-1',
      },
    ])
  },
)

test(
  'a terminal or chat cleared into a new conversation gets a new entry, even from a note; the old one stays',
  { skip },
  () => {
    for (const [flag, env, extra] of [
      ['--terminal', 'ORCA_TERMINAL_HANDLE', { ORCA_PANE_KEY: 'p-1' }],
      ['--chat', 'ORCA_AGENT_SESSION_ID', {}],
    ] as const) {
      const b = boardOf()
      const kind = flag === '--terminal' ? 'terminal' : 'chat'
      assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', flag, 'x-1', '--resume', 'r-1').code, 0)
      const first = { kind, via: 'sent', [kind]: 'x-1', resume: 'r-1' }
      // The new conversation's note records it; the old entry is left as it was.
      assert.equal(
        b.run({ [env]: 'x-1', CLAUDE_CODE_SESSION_ID: 'r-2' }, 'note', 'web-1', 'next').code,
        0,
      )
      const second = { kind, via: 'picked-up', agent: 'claude', [kind]: 'x-1', resume: 'r-2' }
      assert.deepEqual(undated(b.sessions()), [first, second], kind)
      // A write that names no conversation is the newest entry of its terminal or chat; a chat's
      // forgets its conversation, a terminal's keeps it.
      assert.equal(b.run({ [env]: 'x-1', ...extra }, 'note', 'web-1', 'more').code, 0)
      const { resume, ...unknown } = second
      assert.equal(resume, 'r-2')
      const newest = kind === 'terminal' ? { ...second, pane: 'p-1' } : unknown
      assert.deepEqual(undated(b.sessions()), [first, newest], kind)
      // The old conversation back in the same terminal or chat is its own entry again.
      assert.equal(
        b.run({ [env]: 'x-1', CLAUDE_CODE_SESSION_ID: 'r-1' }, 'move', 'web-1', 'progress').code,
        0,
      )
      assert.equal(b.sessions().length, 2, kind)
      assert.equal(b.sessions()[0].agent, 'claude', kind)
    }
  },
)

test(
  'kanban session with a new agent session id for a terminal on the card adds an entry; without one it fills in the newest and keeps its conversation',
  { skip },
  () => {
    const b = boardOf()
    b.run(OUTSIDE, 'session', 'web-1', '--', '--terminal', 't1', '--resume', 'r1')
    b.run(OUTSIDE, 'session', 'web-1', '--', '--terminal', 't1', '--resume', 'r2')
    b.run(OUTSIDE, 'session', 'web-1', '--', '--terminal', 't1', '--agent', 'claude')
    assert.deepEqual(undated(b.sessions()), [
      { kind: 'terminal', via: 'sent', terminal: 't1', resume: 'r1' },
      { kind: 'terminal', via: 'sent', agent: 'claude', terminal: 't1', resume: 'r2' },
    ])
  },
)

test(
  'a send without a conversation id to a chat on the card forgets its conversation; the next write that names one fills it in on the same entry',
  { skip },
  () => {
    // Cleared into B before the send, or still in A: one entry either way, filled in by the agent.
    for (const next of ['B', 'A']) {
      const b = boardOf()
      const inChat = (resume: string) => ({
        ORCA_AGENT_SESSION_ID: 'c-1',
        CLAUDE_CODE_SESSION_ID: resume,
      })
      assert.equal(b.run(inChat('A'), 'move', 'web-1', 'progress').code, 0)
      const at = b.sessions()[0].at
      const picked = { kind: 'chat', at, via: 'picked-up', agent: 'claude', chat: 'c-1' }
      assert.deepEqual(b.sessions(), [{ ...picked, resume: 'A' }])
      const sent = [
        '--chat',
        'c-1',
        '--workspace',
        'w-1',
        '--agent',
        'claude',
        '--progress',
        'pending',
      ]
      assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', ...sent).code, 0)
      assert.deepEqual(b.sessions(), [{ ...picked, workspace: 'w-1' }], next)
      assert.equal(b.run(inChat(next), 'note', 'web-1', 'on it').code, 0)
      assert.deepEqual(b.sessions(), [{ ...picked, workspace: 'w-1', resume: next }], next)
    }
  },
)

test(
  'a terminal keeps its conversation through a send without one and a write from its shell; a new conversation there gets its own entry',
  { skip },
  () => {
    const b = boardOf()
    const inTerminal = (resume?: string) => ({
      ORCA_TERMINAL_HANDLE: 't1',
      ...(resume ? { CLAUDE_CODE_SESSION_ID: resume } : {}),
    })
    assert.equal(b.run(inTerminal('A'), 'move', 'web-1', 'progress').code, 0)
    const at = b.sessions()[0].at
    const picked = { kind: 'terminal', at, via: 'picked-up', agent: 'claude', terminal: 't1' }
    // A send whose agents.list row named no conversation.
    const sent = [
      '--terminal',
      't1',
      '--workspace',
      'w-1',
      '--agent',
      'claude',
      '--progress',
      'pending',
    ]
    assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', ...sent).code, 0)
    const a = { ...picked, workspace: 'w-1', resume: 'A' }
    assert.deepEqual(b.sessions(), [a])
    // The agent quit, and the shell left in that terminal moves the card: Resume stays possible.
    assert.equal(b.run(inTerminal(), 'move', 'web-1', 'done').code, 0)
    assert.deepEqual(b.sessions(), [a])
    // After a /clear, the new conversation's write adds its entry; A's stays as it was.
    assert.equal(b.run(inTerminal('B'), 'note', 'web-1', 'next').code, 0)
    assert.deepEqual(undated(b.sessions()), [
      undated([a])[0],
      { kind: 'terminal', via: 'picked-up', agent: 'claude', terminal: 't1', resume: 'B' },
    ])
  },
)

test(
  'a write names its conversation first: the entry with its agent session id takes the terminal, and a send to that terminal without one stays',
  { skip },
  () => {
    const b = boardOf()
    // A: an earlier, closed terminal with the agent's session id; B: a send to t2 that had none.
    b.run(OUTSIDE, 'session', 'web-1', '--', '--terminal', 't1', '--resume', 'r1')
    b.run(OUTSIDE, 'session', 'web-1', '--', '--terminal', 't2')
    assert.equal(
      b.run({ ORCA_TERMINAL_HANDLE: 't2', CLAUDE_CODE_SESSION_ID: 'r1' }, 'note', 'web-1', 'x')
        .code,
      0,
    )
    assert.deepEqual(undated(b.sessions()), [
      { kind: 'terminal', via: 'sent', agent: 'claude', terminal: 't2', resume: 'r1' },
      { kind: 'terminal', via: 'sent', terminal: 't2' },
    ])
  },
)

test(
  'a chat sent with its agent session id matches the agent writing under that id',
  { skip },
  () => {
    const b = boardOf()
    b.run(OUTSIDE, 'session', 'web-1', '--', '--chat', 'c-1', '--resume', 'r-1')
    b.run(
      { ORCA_AGENT_SESSION_ID: 'c-other', CLAUDE_CODE_SESSION_ID: 'r-1' },
      'move',
      'web-1',
      'progress',
    )
    assert.equal(b.sessions().length, 1)
    assert.equal(b.sessions()[0].chat, 'c-1')
  },
)

test('kanban session --progress alone moves the card and records no session', { skip }, () => {
  const statuses = ['pending', 'blocked', 'review', 'progress', 'done', 'archived']
  const now: Record<string, string> = {}
  for (const status of statuses) {
    const b = boardOf([card('web-1', status)])
    assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', '--progress', status).code, 0)
    now[status] = b.read().cards[0].status
    assert.ok(!b.raw().includes('"sessions"'))
  }
  assert.deepEqual(now, {
    pending: 'progress',
    blocked: 'progress',
    review: 'progress',
    progress: 'progress',
    done: 'done',
    archived: 'archived',
  })
  // Without --terminal or --chat, any other key is refused, with --progress or without.
  const b = boardOf()
  const before = b.raw()
  for (const args of [
    ['--pane', 'p', '--progress', 'pending'],
    ['--workspace', 'w', '--progress', 'pending'],
    ['--progress', 'pending', '--progress', 'pending'],
    ['--progress'],
    ['--progress', 'sideways'],
    ['--chat', 'c-1', '--progress'],
    ['--chat', 'c-1', '--progress', 'sideways'],
  ])
    assert.notEqual(b.run(OUTSIDE, 'session', 'web-1', '--', ...args).code, 0, args.join(' '))
  assert.equal(b.raw(), before)
})

test(
  'kanban session --progress moves only a card still in the status the send saw',
  { skip },
  () => {
    const run = (now: string, seen: string, extra: string[]) => {
      const b = boardOf([card('web-1', now)])
      assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', ...extra, '--progress', seen).code, 0)
      return b
    }
    const chat = ['--chat', 'c-1']
    for (const [now, seen] of [
      ['blocked', 'review'],
      ['review', 'pending'],
      ['review', 'blocked'],
      ['done', 'review'],
      ['progress', 'review'],
      ['review', 'progress'],
      ['review', 'done'],
    ]) {
      // The session is recorded and the status stays.
      const b = run(now, seen, chat)
      assert.equal(b.read().cards[0].status, now, `${seen} then ${now}`)
      assert.equal(b.sessions().length, 1)
      // Alone, nothing moves and no session is recorded.
      const c = run(now, seen, [])
      assert.equal(c.read().cards[0].status, now, `${seen} then ${now}, alone`)
      assert.ok(!c.raw().includes('"sessions"'))
    }
    for (const seen of ['pending', 'blocked', 'review']) {
      const b = run(seen, seen, chat)
      assert.equal(b.read().cards[0].status, 'progress')
      assert.equal(b.sessions().length, 1)
    }
  },
)

test('kanban session refuses what does not name one session, and changes nothing', { skip }, () => {
  const b = boardOf()
  const before = b.raw()
  for (const args of [
    [],
    ['web-1'],
    ['web-1', '--', '--chat', 'a', '--terminal', 'b'],
    ['web-1', '--', '--pane', 'p'],
    ['web-1', '--', '--chat'],
    ['web-1', '--', '--chat', 'a', '--chat', 'b'],
    ['web-1', '--', '--chat', 'a', '--kind', 'chat'],
    ['web-1', '--', '--chat', 'a', 'extra'],
    ['web-1', '--', '--chat', ''],
    ['web-1', '--', '--chat', 'a\nb'],
    ['web-1', '--', '--chat', 'x'.repeat(1025)],
    ['web-9', '--', '--chat', 'a'],
  ]) {
    const r = b.run(OUTSIDE, 'session', ...args)
    assert.notEqual(r.code, 0, args.join(' '))
    assert.match(r.err, /kanban: /, args.join(' '))
  }
  // Help changes nothing; after --, a value that reads as an option is a value.
  assert.match(b.run(OUTSIDE, 'session', '-h').out, /kanban session <id> \(--terminal/)
  assert.equal(b.raw(), before)
  assert.equal(b.run(OUTSIDE, 'session', 'web-1', '--', '--chat', '-h').code, 0)
  assert.equal(b.sessions()[0].chat, '-h')
})
