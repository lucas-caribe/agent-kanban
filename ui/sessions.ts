// The sessions recorded on a card as the pages show them: which one the card is on now, how its
// live state reads, and the live state's updates from a poll or an `agent.status.changed` event.
// Pure functions, so the tests run them in Node.
import type {
  Card,
  LiveSessions,
  LiveState,
  SendTarget,
  Session,
  SessionLive,
} from '../src/protocol'

/** The key a session's live state goes under (src/live.ts sessionKey, the worker's side, is the
 * same): `terminal:<terminal>` or `chat:<chat>`, then `#<resume>` when it names its conversation,
 * each value URI-encoded so no value holds the `#`. */
export const sessionKey = (s: Session): string =>
  (s.kind === 'chat'
    ? `chat:${encodeURIComponent(s.chat ?? '')}`
    : `terminal:${encodeURIComponent(s.terminal ?? '')}`) +
  (s.resume ? `#${encodeURIComponent(s.resume)}` : '')

/** Live: running in Orca now, working, waiting on the person or idle at its prompt. */
export const isLive = (state: LiveState | null | undefined): boolean =>
  state === 'working' || state === 'needs-you' || state === 'idle'

/** A session with what Orca says of it now; `live` is null while that is unknown. */
export type SessionRow = { session: Session; live: SessionLive | null }

export const NO_LIVE: LiveSessions = { sessions: {}, workspaces: {} }

/** A card's sessions, the one the card is on first (the newest live one, else the newest), then the
 * others newest first. */
export function cardSessions(c: Card, live: LiveSessions = NO_LIVE): SessionRow[] {
  const rows = [...(c.sessions ?? [])]
    .reverse()
    .map((session) => ({ session, live: live.sessions[sessionKey(session)] ?? null }))
  const i = rows.findIndex((r) => isLive(r.live?.state))
  if (i > 0) rows.unshift(...rows.splice(i, 1))
  return rows
}

/** The session the card is on now, when it is live and the card is in progress or blocked: a card in
 * any other status has been handed back, finished or not started, so no agent is on it. */
export function liveSession(c: Card, live: LiveSessions = NO_LIVE): SessionRow | null {
  if (c.status !== 'progress' && c.status !== 'blocked') return null
  const first = cardSessions(c, live)[0]
  return first && isLive(first.live?.state) ? first : null
}

/** Whether some session on these cards is not known to be closed: the pages poll while one is. */
export const needsLive = (cards: readonly Card[], live: LiveSessions): boolean =>
  cards.some((c) => c.sessions?.some((s) => live.sessions[sessionKey(s)]?.state !== 'closed'))

/** The workspace a session ran in, as Orca names it; '' when it names none Orca knows. */
export const placeName = (s: Session, live: LiveSessions = NO_LIVE): string =>
  (s.workspace && live.workspaces[s.workspace]) || (s.worktree && live.workspaces[s.worktree]) || ''

/** The agent as a person reads it (`claude`, `Claude`); '' when the card does not name it. */
export const agentName = (s: Session): string =>
  s.agent ? s.agent.charAt(0).toUpperCase() + s.agent.slice(1) : ''

/** What a session is called on the page: Orca's title while it lists one, else sessionName. */
export const displayName = (r: SessionRow): string => r.live?.title || sessionName(r.session)

/** `Claude terminal`, `Claude chat`, or `Terminal` when the agent is not named. */
export const sessionName = (s: Session): string => {
  const name = agentName(s)
  return name ? `${name} ${s.kind}` : s.kind === 'chat' ? 'Chat' : 'Terminal'
}

/** How long a session has been in its state: `just now`, `for 4m`, `for 2h`, `for 3d`. */
export function howLong(since: number, now: number = Date.now()): string {
  const m = Math.floor((now - since) / 60_000)
  if (m < 1) return 'just now'
  if (m < 60) return `for ${m}m`
  const h = Math.floor(m / 60)
  return h < 24 ? `for ${h}h` : `for ${Math.floor(h / 24)}d`
}

/** Resume is offered for a closed terminal session that names its agent session, its agent and
 * its workspace: what host `agent.resume` takes. */
export const canResume = (r: SessionRow): boolean =>
  r.live?.state === 'closed' &&
  r.session.kind === 'terminal' &&
  !!r.session.resume &&
  !!r.session.agent &&
  !!(r.session.workspace || r.session.worktree)

/** Whether a send target is a session recorded on the card. */
export const onCard = (t: SendTarget, sessions: readonly Session[] = []): boolean =>
  t.kind === 'agent'
    ? sessions.some((s) => s.terminal === t.terminalId)
    : t.kind === 'chat'
      ? sessions.some((s) => s.chat === t.sessionId)
      : false

/** The targets with the card's own sessions first, each group in its order. */
export const onCardFirst = (
  targets: readonly SendTarget[],
  sessions: readonly Session[] = [],
): SendTarget[] => [
  ...targets.filter((t) => onCard(t, sessions)),
  ...targets.filter((t) => !onCard(t, sessions)),
]

/** A poll's answer over the state on screen: a chat still in the same state keeps the earlier time,
 * since Orca gives a chat's last activity, which moves on while it works. A terminal takes the time
 * the poll gives: when its state started. */
export function mergeLive(prev: LiveSessions, got: LiveSessions): LiveSessions {
  const sessions: Record<string, SessionLive> = {}
  for (const [key, now] of Object.entries(got.sessions ?? {})) {
    const was = prev.sessions[key]
    sessions[key] =
      key.startsWith('chat:') &&
      was &&
      was.state === now.state &&
      was.since != null &&
      now.since != null
        ? { ...now, since: Math.min(was.since, now.since) }
        : now
  }
  return { sessions, workspaces: got.workspaces ?? {} }
}

/** What `agent.status.changed` says of a terminal pane. */
export type StatusEvent = {
  paneKey: string
  terminalId?: string
  state: string
  receivedAt: number
  title?: string
  /** The conversation the agent runs now, the one a session records as `resume`. */
  sessionId?: string
}

/** The longest session title kept (src/live.ts TITLE_MAX). */
const TITLE_MAX = 200

/** A title as one line of at most TITLE_MAX characters ('' when blank), as the worker passes it. */
export const oneLineTitle = (t: string | undefined): string =>
  (t ?? '')
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, TITLE_MAX)

/** The live state after `agent.status.changed`. The terminal sessions it names (by terminal, or by
 * pane when the event or the session has no terminal) take its state, and its title when it
 * carries one, at once; one that records a conversation (resume) other than the event's
 * (`sessionId`) is closed instead, as its terminal runs another conversation now. Null when it
 * names none of them, or its state is not one Orca lists. */
export function applyStatus(
  cards: readonly Card[],
  live: LiveSessions,
  e: StatusEvent,
): LiveSessions | null {
  const state: LiveState | null =
    e.state === 'working'
      ? 'working'
      : e.state === 'blocked' || e.state === 'waiting'
        ? 'needs-you'
        : e.state === 'done'
          ? 'idle'
          : null
  if (!state) return null
  const named = cards.flatMap((c) =>
    (c.sessions ?? []).filter(
      (s) =>
        s.kind === 'terminal' &&
        (e.terminalId && s.terminal
          ? s.terminal === e.terminalId
          : !!s.pane && s.pane === e.paneKey),
    ),
  )
  if (!named.length) return null
  const sessions = { ...live.sessions }
  for (const s of named) {
    const key = sessionKey(s)
    const was = sessions[key]
    if (e.sessionId && s.resume && s.resume !== e.sessionId) {
      sessions[key] = was?.state === 'closed' ? was : { state: 'closed' }
      continue
    }
    // A new state has no reply yet: the next poll brings the agent's last one.
    const next: SessionLive =
      was?.state === state
        ? was
        : { state, since: e.receivedAt, ...(was?.title ? { title: was.title } : {}) }
    const title = oneLineTitle(e.title)
    sessions[key] = title && title !== next.title ? { ...next, title } : next
  }
  return { ...live, sessions }
}
