// The page <-> worker contract, declared once: ui/ (the sidebar and the tab) and src/worker.ts both read it.
export {}

export type Status = 'pending' | 'progress' | 'review' | 'blocked' | 'done' | 'archived'

export interface Note {
  at: string
  text: string
}

/** An Orca agent session that worked a card, with only the keys that are known. A session sent the
 * card through Send to agent (`sent`), or ran `kanban move <id> progress` itself inside Orca
 * (`picked-up`); a later write from it fills in what its entry lacks. One entry per agent
 * conversation: a terminal or chat cleared into a new conversation gets a new entry on a card it
 * writes to, and the old entry stays. */
export interface Session {
  kind: 'terminal' | 'chat'
  /** When it took the card: local time `YYYY-MM-DD HH:MM`, as notes are dated. */
  at: string
  via: 'sent' | 'picked-up'
  /** The agent as Orca names it (`claude`), when known. */
  agent?: string
  /** The id Orca's `workspace.list` gives the workspace it runs in, when known. */
  workspace?: string
  /** The worktree id Orca puts in a terminal's `ORCA_WORKSPACE_ID` (`<repo-uuid>::<path>` for a
   * git worktree, which `workspace.list` names `identity:...`): the `workspaceId` of
   * `agent.status.changed`, not its `workspaceListId`. Host calls that take a `workspaceId`
   * (`agents.list`, `agent.resume`) accept it too. Set by a terminal that picked the card up. */
  worktree?: string
  /** A chat's Orca session id (`orcaSessionId` in `orca agent list --json`). */
  chat?: string
  /** A terminal agent's terminal handle (`terminalId` of the host API). */
  terminal?: string
  /** Its pane key (`paneKey`, `<tabId>:<leafId>`). */
  pane?: string
  /** The agent's own session id, the one host `agent.resume` takes. */
  resume?: string
}

/** What a session on a card is doing now, as Orca lists it: `working`; `needs-you` (Orca says
 * blocked or waiting: the agent asks the person something); `idle` (done, at its prompt); `closed`
 * (a listing that succeeded does not hold it, its workspace is gone, or its terminal or chat runs
 * another conversation now). */
export type LiveState = 'working' | 'needs-you' | 'idle' | 'closed'

/** One session's live state. `state` is null when the listing that would hold it failed: unknown,
 * never closed. `title`: Orca's title for it. `since`: when it entered that state, in ms since the epoch, when Orca says.
 * `reply`: the agent's last reply, only while it needs the person. */
export interface SessionLive {
  state: LiveState | null
  /** What Orca titles the session (a chat's title, a terminal agent's), as one line of at most
   * 200 characters (src/live.ts TITLE_MAX); absent when Orca gives none. */
  title?: string
  since?: number
  reply?: string
}

/** The live state of every session on a board's cards (`kanban.sessions`), by session key
 * (src/live.ts sessionKey): `terminal:<terminal>` for a terminal session, `chat:<chat>` for a chat,
 * then `#<resume>` when the entry names its conversation, each value URI-encoded. `workspaces` names, for
 * display, each `workspace` and `worktree` id the sessions carry that Orca still knows. */
export interface LiveSessions {
  sessions: Record<string, SessionLive>
  workspaces: Record<string, string>
}

/** One card, as `kanban list --json` and `kanban show --json` print it. */
export interface Card {
  id: string
  project: string
  title: string
  /** The worker's revision of the card's definition (title, description, check, what), opaque to
   * the pages. A close that carries it is refused when the card's definition has changed since. */
  rev?: string
  /** Markdown: what the work is and why. Absent on a card without one. */
  description?: string | null
  status: Status
  model: string | null
  ref: string | null
  repo: string | null
  deps: string[]
  check: string | null
  parent: string | null
  notes: Note[]
  verdict: string | null
  /** Set only by a roadmap board (src/roadmap.ts): the card's description, area, size and specs. */
  what?: string | null
  area?: string | null
  size?: string | null
  specs?: string[]
  /** The number of the phase the card belongs to (see `Phase`): a roadmap card always has one, a
   * kanban card only when its project has phases and the card is tagged. */
  phase?: number
  /** The Orca sessions that worked it, oldest first; absent when none did. */
  sessions?: Session[]
}

/** One phase of a roadmap, or of a project on a kanban board, in order. A board or project
 * without phases has none. */
export interface Phase {
  n: number
  name: string
}

/** A project's phases on a kanban board, in the shape a roadmap board carries its own. */
export interface ProjectPhases {
  phases: Phase[]
  current: number | null
}

/** A board the worker resolved. `file` names it in every later request: the board's file in the
 * store, or a roadmap's roadmap/board.js. `root` is the registered folder or the roadmap repo;
 * `name` the registry's name for it, or the roadmap repo's folder name. */
export interface BoardRef {
  file: string
  name: string
  root: string
  /** A kanban board (the CLI's) or a roadmap repo's; only a kanban card goes to an agent. */
  kind: 'kanban' | 'roadmap'
}

/** What a tab bound to one board sends: the root its placeholder holds. The worker accepts only a
 * registered folder, or a roadmap repo that is one of Orca's local workspaces (`Where` marks one
 * whose roadmap is not shown yet). */
export interface Bound {
  root?: string
}

/** Which board the pages show: the bound one, else the one of the focused workspace. A workspace on
 * another host (`local` false) has none: boards are local files. `repo` is the name of the focused
 * workspace's repo: the folder name of its Orca project's path (the repo's root folder, without a
 * trailing `.git`), or the workspace folder's own name when it has no project; `folder` the
 * workspace's first folder below its board's root (none at the root itself). The panel picks a
 * project from both (ui/model.ts projectForWorkspace). Null for a bound tab and for a workspace on
 * another host. `roadmap` is set, with no board, on a local folder that keeps its cards in its own
 * `roadmap/board.js` while the person has not chosen to show them: reading them runs the repo's
 * `npm run card` script, so nothing reads them before Show roadmap (`kanban.showRoadmap`). */
export interface Where {
  board: BoardRef | null
  workspace: {
    name: string
    root: string
    local: boolean
    repo: string | null
    folder?: string | null
    roadmap?: true
  } | null
}

/** What a write answers. `card` is null when the write went through but reading it back failed: reload. */
export interface WriteResult {
  card: Card | null
  mtime: number | null
  /** Set when a close was refused because the card's definition differs from the `rev` the close
   * carried: the fields that differ. Nothing was written; `card` is the card as it is now. */
  changed?: CardField[]
  /** Set when a close was refused because the card was already Done with another verdict, or none
   * while this close has one: it was closed elsewhere. Nothing was written; `card` is the card as it is now. */
  closedElsewhere?: true
}

/** The definition fields a card's `rev` covers (`what` is a roadmap card's description). */
export type CardField = 'title' | 'description' | 'check' | 'what'

/** Where Send to agent can put a card, always in the focused workspace: an Orca chat there, idle or
 * working (`chat`: a working one queues the prompt behind its turn), a terminal agent there at its
 * prompt (`agent`), or a new agent started there (`new`). */
export type SendTarget =
  | {
      kind: 'chat'
      key: string
      sessionId: string
      state: 'idle' | 'working'
      workspaceId: string
      workspace: string
      label: string
    }
  | {
      kind: 'agent'
      key: string
      terminalId: string
      workspaceId: string
      workspace: string
      label: string
    }
  | { kind: 'new'; key: string; workspaceId: string; workspace: string; label: string }

/** The target a page picks: only its id; the worker checks it against what Orca lists now. */
export type SendChoice =
  | { kind: 'chat'; sessionId: string }
  | { kind: 'agent'; terminalId: string }
  | { kind: 'new'; workspaceId: string }

/** What a new agent starts as: an Orca chat, or Claude in a terminal (Orca's Chat | CLI choice). */
export type Surface = 'chat' | 'terminal'

/** What a new agent became: the surface it started on, Orca's reason when a chat was asked for and a
 * terminal started (`why`), and whether the prompt reached it: `delivered`, `pending` (a terminal the
 * host launched: Orca types the prompt once the agent is ready, and never confirms it), `unconfirmed`
 * (Orca could not confirm it arrived) or `not-delivered`. `warning` is Orca's own note, if any. */
export type Started = {
  surface: Surface
  why: string | null
  delivery: 'delivered' | 'pending' | 'unconfirmed' | 'not-delivered'
  warning: string | null
}

/** Whether agents know about the boards (`kanban.agents`). `asked`: the person's choice (on or off) is
 * stored; false until they answer the panel's setup card or use the footer switch. */
export type AgentsState = { on: boolean; problem: string | null; asked: boolean }

declare module 'orca' {
  interface PluginRequests {
    /** The board of `root` (a bound tab), else of the focused workspace, without reading it. */
    'kanban.where': { input: Bound | undefined; output: Where }
    /** Every card of the board of `root` or of the focused workspace, archived included (`kanban list
     * --json -a`), with the board file's mtime; no cards and `board: null` when the workspace has no board.
     * `phases` and `current` belong to a roadmap board; `projects` to a kanban board, for each project with phases. */
    'kanban.list': {
      input: Bound | undefined
      output: {
        updated: string
        phases?: Phase[]
        current?: number | null
        projects?: Record<string, ProjectPhases>
        cards: Card[]
        mtime: number
        board: BoardRef | null
        workspace: Where['workspace']
        statuses: Status[]
      }
    }
    /** One card (`kanban show <id> --json`) of `board`, or of the focused workspace's board. */
    'kanban.show': { input: { id: string; board?: string }; output: { card: Card } }
    // The writes name the board they target (a `file` the worker gave); any other path is refused.
    /** `kanban move <id> <status>`; answers the card as it is after the write. */
    'kanban.move': { input: { id: string; status: Status; board: string }; output: WriteResult }
    /** `kanban note <id> <text>`. The text reaches the CLI verbatim. */
    'kanban.note': { input: { id: string; text: string; board: string }; output: WriteResult }
    /** `kanban close <id> [<verdict>]`: appends the verdict, if any (it may be blank), and moves the card to done.
     * A card already Done is not closed again: see `WriteResult.closedElsewhere`. */
    'kanban.close': {
      input: { id: string; verdict: string; board: string; rev?: string }
      output: WriteResult
    }
    /** Opens the board in a tab on the placeholder in the focused workspace's own folder (the panel's
     * open-tab button). Refused, creating nothing, when no board sits at or above that folder. */
    'kanban.openTab': { input: undefined; output: { opened: true; workspaceId: string } }
    /** Show roadmap: shows the roadmap of the focused workspace from now on, which runs its repo's
     * `npm run card` script to read it. The folder allowed is always the focused workspace, refused
     * unless that is a local folder holding `roadmap/board.js`. `root`, required, is the folder the
     * pressing page shows (`Where['workspace'].root`); it only narrows the press, never picks the
     * folder: the press is refused, storing nothing, unless the focused workspace is that folder.
     * Posts `kanban.changed` naming the roadmap's board file. */
    'kanban.showRoadmap': { input: { root: string }; output: { board: BoardRef } }
    /** Send to agent, before sending: the prompt the worker builds from card `id` of `board` (a board it
     * resolved), and the targets in the focused workspace as Orca lists them now. `surface` is the
     * remembered pick; `canChat` is false when Orca's command-line tool was not found, so no chat can start. */
    'kanban.sendPreview': {
      input: { id: string; board: string }
      output: { prompt: string; targets: SendTarget[]; surface: Surface; canChat: boolean }
    }
    /** Remembers what a new agent starts as, for the next preview; anything but a surface is refused. */
    'kanban.setSurface': { input: { surface: Surface }; output: { surface: Surface } }
    /** Sends card `id` to `target`. The worker builds the prompt again and sends it only when it is the
     * `prompt` the page previewed; the page's text itself never reaches a terminal.
     * `surface` is what a `new` target starts as (the one the page showed; required for `new`, ignored
     * otherwise). `terminalId` names the terminal it went to; null for a chat, which has none.
     * `started` says what a `new` target became: `terminal` also when a chat was asked for and Orca
     * fell back to a terminal, then `why` holds Orca's reason (else null); `delivery` says whether the
     * prompt is known to have arrived.
     * After the send the worker records the session on the card (`kanban session`) and, when the
     * prompt is delivered or pending, moves a pending, blocked or review card to progress in the same
     * write, then posts `kanban.changed`. `cardError` is set only when that write failed: the prompt
     * went out, but the card shows neither the session nor the move.
     * A `new` agent's tab is then named `<id> <title>` through Orca's CLI; the answer does not wait
     * for the rename, and a rename that fails goes to the worker's log. */
    'kanban.send': {
      input: { id: string; board: string; target: SendChoice; prompt: string; surface?: Surface }
      output: {
        target: SendTarget
        terminalId: string | null
        started?: Started
        cardError?: string
      }
    }
    /** Shows a terminal: one this worker sent a card to, or, with `board` and `id`, a terminal
     * session recorded on that card (the worker reads the card and refuses any other terminal). */
    'kanban.showAgent': {
      input: { terminalId: string; board?: string; id?: string }
      output: { focused: boolean }
    }
    /** The live state of the sessions on the cards of `board` (a kanban board the worker resolved):
     * chats from one `orca agent list --json` run, terminals from host `agents.list` for each
     * workspace they name. Empty for a roadmap board. */
    'kanban.sessions': { input: { board: string }; output: LiveSessions }
    /** Resumes the terminal session of card `id` whose agent session id is `resume`, in its own
     * workspace (host `agent.resume`), then records the new terminal on that same entry
     * (`kanban session`) and posts `kanban.changed`. `started` is false when an Orca terminal
     * already runs it; that terminal is recorded the same way. `cardError`: the session resumed,
     * but the card write failed. Refused for any session not recorded on the card. */
    'kanban.resume': {
      input: { id: string; board: string; resume: string }
      output: { terminalId: string; started: boolean; cardError?: string }
    }
    /** Whether agents know about the boards: Agent Kanban's Claude skill is in place. `problem`: what
     * stands at the skill's path instead, which Agent Kanban never writes over or removes. */
    'kanban.agents': { input: undefined; output: AgentsState }
    /** Turn on (`on: true`: write the Claude skill, then keep the choice) or off (keep the choice and
     * remove the skill); a start refreshes the skill only while the choice is on. */
    'kanban.setAgents': { input: { on: boolean }; output: AgentsState }
    /** The board file's mtime in ms and which board that is, resolved on each call. */
    'kanban.mtime': {
      input: Bound | undefined
      output: { mtime: number; board: string | null }
    }
  }
  interface PluginPanelEvents {
    /** Posted after the worker's own writes. */
    'kanban.changed': { mtime: number; board: string | null }
    /** Posted after `kanban.setAgents`, so every page shows the same skill state. */
    'kanban.agents.changed': AgentsState
  }
}
