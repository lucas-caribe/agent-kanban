// The page <-> worker contract, declared once: ui/ (the sidebar and the tab) and src/worker.ts both read it.
export {}

export type Status = 'pending' | 'progress' | 'review' | 'blocked' | 'done' | 'archived'

/** A card's t-shirt size, smallest first (the CLI's SIZES). */
export type CardSize = 'XS' | 'S' | 'M' | 'L' | 'XL'

export interface Note {
  at: string
  text: string
  /** Its images, as paths relative to the store (`files/<board>/<card id>/<name>`), which
   * `kanban.image` reads; absent when it has none. */
  images?: string[]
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
 * never closed. `title`: Orca's title for it. `since`: when it entered that state, in ms since the epoch, when Orca says. */
export interface SessionLive {
  state: LiveState | null
  /** What Orca titles the session (a chat's title, a terminal agent's), as one line of at most
   * 200 characters (src/live.ts TITLE_MAX); absent when Orca gives none. */
  title?: string
  since?: number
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
  /** The worker's revision of the card's definition (title, description, check), opaque to
   * the pages. A close that carries it is refused when the card's definition has changed since. */
  rev?: string
  /** Markdown: what the work is and why. Absent on a card without one. */
  description?: string | null
  status: Status
  model: string | null
  /** Absent from a CLI older than sizes. */
  size?: CardSize | null
  ref: string | null
  repo: string | null
  deps: string[]
  /** The deps not done yet: a dep on a card that is not on the board counts as not done. */
  unmet?: string[]
  /** Each card this one names (its deps and its parent) that the board holds, in either of its
   * files, as `kanban show --json` prints them; only on a card read on its own. */
  linkCards?: LinkCard[]
  check: string | null
  parent: string | null
  notes: Note[]
  verdict: string | null
  /** The number of the phase the card belongs to (see `Phase`), only when its project has phases
   * and the card is tagged. */
  phase?: number
  /** The Orca sessions that worked it, oldest first; absent when none did. */
  sessions?: Session[]
}

/** A card another card names (a dep or its parent), as `kanban show --json` gives it. */
export interface LinkCard {
  id: string
  title: string
  status: Status
}

/** What the board's active file keeps about its archive (the done and archived cards), for the
 * counts and project picks that take every card. `counts`: rows of project, phase (null for a card
 * without one), done and archived. `repos`: each project's repos (lower case), with how many archived
 * cards name each. `stamp`: the archive file's change stamp, which `kanban.archive` answers with. */
export interface ArchiveSummary {
  counts: [string, number | null, number, number][]
  repos: Record<string, Record<string, number>>
  stamp: string
}

/** One phase of a project on the board, in order. A project without phases has none. */
export interface Phase {
  n: number
  name: string
}

/** A project's phases on the board, and its current one. */
export interface ProjectPhases {
  phases: Phase[]
  current: number | null
}

/** A board the worker resolved. `file` names it in every later request: the board's file in the
 * store. `root` is the registered folder; `name` the registry's name for it. */
export interface BoardRef {
  file: string
  name: string
  root: string
}

/** What a tab bound to one board sends: the root its placeholder holds. The worker accepts only a
 * registered folder. */
export interface Bound {
  root?: string
}

/** Which board the pages show: the bound one, else the one of the focused workspace. A workspace on
 * another host (`local` false) has none: boards are local files. `repo` is the name of the focused
 * workspace's repo: the folder name of its Orca project's path (the repo's root folder, without a
 * trailing `.git`), or the workspace folder's own name when it has no project; `folder` the
 * workspace's first folder below its board's root (none at the root itself). The panel picks a
 * project from both (ui/model.ts projectForWorkspace). Null for a bound tab and for a workspace on
 * another host. */
export interface Where {
  board: BoardRef | null
  workspace: {
    name: string
    root: string
    local: boolean
    repo: string | null
    folder?: string | null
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

/** The definition fields a card's `rev` covers. */
export type CardField = 'title' | 'description' | 'check'

/** Where Send to agent can put a card, always in the focused workspace: an Orca chat there, idle or
 * working (`chat`: a working one queues the prompt behind its turn), or a new agent started there
 * (`new`), one for each agent Orca has installed: `agent` is Orca's id for it, `agentName` its name. */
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
      kind: 'new'
      key: string
      agent: string
      agentName: string
      workspaceId: string
      workspace: string
      label: string
    }

/** The target a page picks: only its id; the worker checks it against what Orca lists now. */
export type SendChoice =
  { kind: 'chat'; sessionId: string } | { kind: 'new'; workspaceId: string; agent: string }

/** What a new agent starts as: an Orca chat, or the agent in a terminal (Orca's Chat | CLI choice). */
export type Surface = 'chat' | 'terminal'

/** What a new agent became: the surface it started on, Orca's reason when a chat was asked for and a
 * terminal started (`why`), and whether the prompt reached it: `delivered`, `pending` (a terminal
 * the host launched: Orca hands the agent the prompt, on the command line that starts it or typed in
 * once it is up, and never confirms it), `unconfirmed` (Orca could not confirm it arrived) or
 * `not-delivered`. `warning` is Orca's own note, if any. */
export type Started = {
  surface: Surface
  why: string | null
  delivery: 'delivered' | 'pending' | 'unconfirmed' | 'not-delivered'
  warning: string | null
}

/** Whether agents know about the boards (`kanban.agents`). `problem`: why no skills folder can take
 * the skill. `gap`: while one folder takes it, the agents of a folder left out and why. `stranded`:
 * a line for each copy of the skill agents still read in a folder Agent Kanban leaves alone, which
 * neither the switch nor a start changes, with how to remove it. `edited`: the skills folders of
 * copies the person edited, which turning off deletes too. `asked`: the person's choice (on or off)
 * is stored; false until they answer the panel's setup card or use the footer switch. */
export type AgentsState = {
  on: boolean
  problem: string | null
  gap?: string
  stranded?: string[]
  edited?: string[]
  asked: boolean
}

declare module 'orca' {
  interface PluginRequests {
    /** The board of `root` (a bound tab), else of the focused workspace, without reading it. */
    'kanban.where': { input: Bound | undefined; output: Where }
    /** The active cards (pending, progress, review and blocked) of the board of `root` or of the
     * focused workspace (`kanban list --json`), with the board file's mtime and what it keeps about
     * its archive; no cards and `board: null` when the workspace has no board. `projects` holds the
     * phases of each project that has them. */
    'kanban.list': {
      input: Bound | undefined
      output: {
        updated: string
        projects?: Record<string, ProjectPhases>
        /** Sizes are on for every board of the store (`kanban sizes on`); absent when off. */
        sizes?: true
        cards: Card[]
        archive: ArchiveSummary
        mtime: number
        board: BoardRef | null
        workspace: Where['workspace']
        statuses: Status[]
      }
    }
    /** The done and archived cards of `board` from `offset` on, as many as one answer carries:
     * without description or check, and with only their newest note. `next` is the offset of the
     * rest, null after the last; `stamp` is the archive's (see `ArchiveSummary`): a load whose
     * answers name different stamps starts over. */
    'kanban.archive': {
      input: { board: string; offset: number }
      output: { stamp: string; cards: Card[]; total: number; next: number | null }
    }
    /** One card (`kanban show <id> --json`) of `board`, or of the focused workspace's board. */
    'kanban.show': { input: { id: string; board?: string }; output: { card: Card } }
    /** One part of a note's image, as base64: `part` counts from 0 up to `parts`. An answer holds at
     * most 1 MiB, so the page asks for each part and joins them. `path` is one a note's `images`
     * names; a path that leads outside the store's `files` folder, a file that is not a PNG, JPEG or
     * WebP image, and one over 10 MB are refused. */
    'kanban.image': {
      input: { path: string; part: number }
      output: { type: string; parts: number; data: string }
    }
    // The writes name the board they target (a `file` the worker gave); any other path is refused.
    /** `kanban move <id> <status>`; answers the card as it is after the write. */
    'kanban.move': { input: { id: string; status: Status; board: string }; output: WriteResult }
    /** `kanban set <id> size <size>`; an empty size clears it. Answers the card as it is after the write. */
    'kanban.setSize': {
      input: { id: string; size: CardSize | ''; board: string }
      output: WriteResult
    }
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
    /** Send to agent, before sending: the prompt the worker builds from card `id` of `board` (a board it
     * resolved), and the targets in the focused workspace as Orca lists them now. `surface` is the
     * remembered pick, and `agent` the agent the last new agent was (Orca's id), or null;
     * `canChat` is false when Orca's command-line tool was not found, so no chat can start.
     * `terminalsRunning` is true when the workspace has a terminal agent running, in any state: such an
     * agent cannot take a card, and the picker says so. */
    'kanban.sendPreview': {
      input: { id: string; board: string }
      output: {
        prompt: string
        targets: SendTarget[]
        surface: Surface
        agent: string | null
        canChat: boolean
        terminalsRunning: boolean
      }
    }
    /** Remembers what a new agent starts as, for the next preview; anything but a surface is refused. */
    'kanban.setSurface': { input: { surface: Surface }; output: { surface: Surface } }
    /** Sends card `id` to `target`. The worker builds the prompt again and sends it only when it is the
     * `prompt` the page previewed. The page's only text is `extra`, the person's own words from the
     * dialog's "Add to the prompt" field: the worker flattens it to one line and appends it after the
     * prompt, and refuses one that is not a string or is over 2000 characters.
     * `surface` is what a `new` target starts as (the one the page showed; required for `new`, ignored
     * otherwise). `terminalId` names the terminal it went to; null for a chat, which has none.
     * `started` says what a `new` target became: `terminal` also when a chat was asked for and Orca
     * fell back to a terminal, then `why` holds Orca's reason (else null); `delivery` says whether the
     * prompt is known to have arrived.
     * A `new` target's agent is remembered for the next preview once it started.
     * After the send the worker records the session on the card (`kanban session`) and, when the
     * prompt is delivered or pending, moves a pending, blocked or review card to progress in the same
     * write, then posts `kanban.changed`. `cardError` is set only when that write failed: the prompt
     * went out, but the card shows neither the session nor the move.
     * A `new` agent's tab is then named `<id> <title>` through Orca's CLI; the answer does not wait
     * for the rename, and a rename that fails goes to the worker's log. */
    'kanban.send': {
      input: {
        id: string
        board: string
        target: SendChoice
        prompt: string
        extra?: string
        surface?: Surface
      }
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
    /** The live state of the sessions on the active cards of `board` (a kanban board the worker
     * resolved) and on its archived cards named in `ids`: chats from one `orca agent list --json`
     * run, terminals from host `agents.list` for each workspace they name. */
    'kanban.sessions': { input: { board: string; ids?: string[] }; output: LiveSessions }
    /** Resumes the terminal session of card `id` whose agent session id is `resume`, in its own
     * workspace (host `agent.resume`), then records the new terminal on that same entry
     * (`kanban session`) and posts `kanban.changed`. `started` is false when an Orca terminal
     * already runs it; that terminal is recorded the same way. `cardError`: the session resumed,
     * but the card write failed. Refused for any session not recorded on the card. */
    'kanban.resume': {
      input: { id: string; board: string; resume: string }
      output: { terminalId: string; started: boolean; cardError?: string }
    }
    /** Whether agents know about the boards: Agent Kanban's agent skill is in place. `problem`: what
     * stands at the skill's path instead, which Agent Kanban never writes over or removes. */
    'kanban.agents': { input: undefined; output: AgentsState }
    /** Turn on (`on: true`: write the agent skill to each skills folder that can take it, then keep
     * the choice once one holds it) or off (keep the choice and remove the skill from each); a start
     * refreshes the skill only while the choice is on. Turning off while a copy is edited changes
     * nothing and answers with `edited`, unless `discard` is true. */
    'kanban.setAgents': { input: { on: boolean; discard?: boolean }; output: AgentsState }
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
