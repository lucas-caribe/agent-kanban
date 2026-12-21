// The live state of the sessions recorded on a board's cards: what Orca lists now (its chats and
// terminal agents) matched to each card's entries. Pure functions of what Orca answered, so the
// tests drive them directly; src/worker.ts makes the calls.
import { basename } from 'node:path'
import type { LiveSessions, LiveState, Session, SessionLive } from './protocol'
import { inWorkspace, oneLine, wsLabel, type CliAgent, type Ws } from './send'

/** The key a session's live state goes under: `terminal:<terminal>` or `chat:<chat>`, then
 * `#<resume>` when it names its conversation, each value URI-encoded so no value holds the `#`.
 * Two conversations of one terminal or chat get two keys. (ui/sessions.ts sessionKey is the same.) */
export const sessionKey = (s: Session): string =>
  (s.kind === 'chat'
    ? `chat:${encodeURIComponent(s.chat ?? '')}`
    : `terminal:${encodeURIComponent(s.terminal ?? '')}`) +
  (s.resume ? `#${encodeURIComponent(s.resume)}` : '')

/** A row of host `agents.list`. */
export type HostAgent = {
  terminalId: string | null
  state: string
  stateStartedAt: number
  sessionId?: string | null
  title?: string | null
  agent?: string | null
}

/** The longest session title passed to the pages; the pages shorten it further to fit. */
export const TITLE_MAX = 200

/** Orca's title as one line of at most TITLE_MAX characters, or nothing when it is blank. */
export const titleOf = (title: string | null | undefined): { title?: string } => {
  const t = oneLine(title ?? '').slice(0, TITLE_MAX)
  return t ? { title: t } : {}
}

/** Orca's agent state as a card shows it: needs you for blocked or waiting; null for one it does not name. */
export function liveState(state: string): LiveState | null {
  if (state === 'working') return 'working'
  if (state === 'blocked' || state === 'waiting') return 'needs-you'
  if (state === 'done') return 'idle'
  return null
}

/** The workspace a session runs in, as `workspace.list` lists it: by its workspace id, else by its
 * worktree id (the same id, or a `<repo-uuid>::<path>` on the workspace's path). */
export function workspaceOf(s: Session, workspaces: readonly Ws[]): Ws | null {
  return (
    workspaces.find((w) => w.id === s.workspace) ??
    (s.worktree ? workspaces.find((w) => inWorkspace(s.worktree!, w)) : undefined) ??
    null
  )
}

/** The id host `agents.list` takes for a terminal session's workspace: the listed workspace's own
 * id, else the id the session carries (`agents.list` takes a worktree id too). Null when it names none. */
export const listIdOf = (s: Session, workspaces: readonly Ws[] | null): string | null =>
  (workspaces && workspaceOf(s, workspaces)?.id) ?? s.workspace ?? s.worktree ?? null

/** The most rows host `agents.list` returns: a listing that long may leave rows out. */
export const AGENTS_MAX = 50

/** The chat row `orca agent list --json` gives for a chat session, if it lists one. */
const chatRow = (s: Session, chats: readonly CliAgent[] | null): CliAgent | undefined =>
  s.kind === 'chat' && s.chat ? chats?.find((a) => a.orcaSessionId === s.chat) : undefined

/** The worktree id whose host `agents.list` rows tell which conversation a chat session's chat runs
 * now: its listed chat's `worktreeId`, for a session that names its conversation (resume). */
export const chatListIdOf = (s: Session, chats: readonly CliAgent[] | null): string | null =>
  (s.resume && chatRow(s, chats)?.worktreeId) || null

/** Orca's answers for one board: `workspaces` from `workspace.list` (`complete` when it was not
 * truncated), `chats` from `orca agent list --json`, and the `agents.list` rows of each id asked:
 * each terminal session's workspace (listIdOf) and each chat session's worktree (chatListIdOf).
 * Null for a listing that failed. */
export type Listings = {
  workspaces: readonly Ws[] | null
  complete: boolean
  chats: readonly CliAgent[] | null
  agents: ReadonlyMap<string, readonly HostAgent[] | null>
}

/** Whether a chat session's chat runs another conversation now. Only when the `agents.list` rows
 * of its chat's worktree (chatListIdOf) report the conversation of every chat there: the listing
 * succeeded and is not cut short (AGENTS_MAX), it has a row without a terminal for each chat
 * `orca agent list` gives that worktree, and each of those rows names its conversation
 * (`sessionId`). Then a session whose conversation (resume) none of them names is cleared. */
function chatCleared(s: Session, got: Listings): boolean {
  const id = chatListIdOf(s, got.chats)
  const rows = id ? got.agents.get(id) : null
  if (!id || !got.chats || !rows || rows.length >= AGENTS_MAX) return false
  const reported = rows.filter((a) => a.terminalId === null)
  const chats = got.chats.filter((a) => a.kind === 'chat' && a.worktreeId === id).length
  return (
    reported.length >= chats &&
    reported.every((a) => !!a.sessionId) &&
    !reported.some((a) => a.sessionId === s.resume)
  )
}

/** The live state of each session, and the display name of each workspace they name. A session a
 * listing that succeeded does not hold is closed, as is one whose workspace `workspace.list` no
 * longer has in a complete list; one whose listing failed, or whose workspace a truncated list
 * leaves out, is unknown (state null). A session whose terminal or chat runs another conversation
 * now is closed: a terminal whose `agents.list` row names a conversation other than the session's
 * (resume), or a chat chatCleared finds. */
export function liveOf(sessions: readonly Session[], got: Listings): LiveSessions {
  const out: LiveSessions = { sessions: {}, workspaces: {} }
  for (const s of sessions) {
    const ws = got.workspaces ? workspaceOf(s, got.workspaces) : null
    for (const id of [s.workspace, s.worktree]) {
      if (!id) continue
      if (ws) out.workspaces[id] = wsLabel(ws)
      else if (id.includes('::')) out.workspaces[id] = basename(id.slice(id.indexOf('::') + 2))
    }
    let live: SessionLive
    if (got.workspaces && !ws && (s.workspace || s.worktree)) {
      live = { state: got.complete ? 'closed' : null }
    } else if (s.kind === 'chat' && chatCleared(s, got)) {
      live = { state: 'closed' }
    } else if (s.kind === 'chat') {
      const row = chatRow(s, got.chats)
      const state = !got.chats ? null : row ? liveState(row.state) : 'closed'
      live = {
        state,
        ...(row ? titleOf(row.title) : {}),
        ...(row?.updatedAt != null && state !== 'closed' ? { since: row.updatedAt } : {}),
      }
    } else {
      const id = listIdOf(s, got.workspaces)
      const rows = id ? got.agents.get(id) : null
      const row = rows?.find((a) => !!s.terminal && a.terminalId === s.terminal)
      const state = !rows ? null : row ? liveState(row.state) : 'closed'
      // The terminal runs another conversation than the session's now.
      const cleared = !!row?.sessionId && !!s.resume && row.sessionId !== s.resume
      live = cleared
        ? { state: 'closed' }
        : {
            state,
            ...(row ? titleOf(row.title) : {}),
            ...(row && state !== 'closed' ? { since: row.stateStartedAt } : {}),
          }
    }
    out.sessions[sessionKey(s)] = live
  }
  return out
}

/** The agents host `agent.resume` takes, as its parameter type names them. */
export const RESUMABLE = [
  'claude',
  'codebuddy',
  'codex',
  'qoder',
  'qoder-cn',
  'qwen-code',
  'gemini',
  'antigravity',
  'opencode',
  'opencode2',
  'pi',
  'mimo-code',
  'droid',
  'grok',
  'devin',
  'omp',
  'prime-agent',
  'copilot',
  'cursor',
  'kimi',
  'muse',
  'zcode',
  'dsh',
  'jcode',
  'kiro',
  'hermes',
] as const
export type ResumableAgent = (typeof RESUMABLE)[number]
export const resumable = (agent: string | undefined): agent is ResumableAgent =>
  (RESUMABLE as readonly string[]).includes(agent ?? '')

/** An agent session id as a card records it: one plain word. */
const RESUME_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/

/** The conversation Orca reports for a terminal session of card `id` that names none: its terminal,
 * and the agent and session id host `agent.resume` takes. */
export type Fill = { id: string; terminal: string; agent: ResumableAgent; resume: string }

/** The conversation each terminal session that names none (no `resume`) runs now, as its terminal's
 * host `agents.list` row reports it: a row with a session id and an agent Orca resumes, the same
 * agent as the session's when it names one. A conversation another entry of the card already names
 * is left out: the CLI would move that entry to this terminal and leave this one as it is. Only Claude Code tells the CLI its session id, so a
 * session of any other agent learns it here, from a page's poll; a terminal that moved on to another
 * conversation before the first poll after the card's write gives that conversation. */
export function fillsOf(
  cards: readonly { id: string; sessions?: readonly Session[] }[],
  got: Pick<Listings, 'workspaces' | 'agents'>,
): Fill[] {
  const out: Fill[] = []
  for (const c of cards)
    for (const s of c.sessions ?? []) {
      if (s.kind !== 'terminal' || !s.terminal || s.resume) continue
      const id = listIdOf(s, got.workspaces)
      const row = (id ? got.agents.get(id) : null)?.find((a) => a.terminalId === s.terminal)
      const agent = row?.agent ?? undefined
      if (!row?.sessionId || !RESUME_ID.test(row.sessionId) || !resumable(agent)) continue
      if (s.agent && s.agent !== agent) continue
      if (c.sessions!.some((e) => e.resume === row.sessionId)) continue
      out.push({ id: c.id, terminal: s.terminal, agent, resume: row.sessionId })
    }
  return out
}
