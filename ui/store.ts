// The state both surfaces share and every call they make to the worker (src/worker.ts): load,
// open a card, the move, note and close writes, and a card dropped on another column of the tab.
// No DOM here, so the tests drive it in Node.
import { oneAtATime } from './gate'
import { byId, STATUSES, type Card, type Phase, type ProjectPhases, type Status } from './model'
import {
  applyStatus,
  mergeLive,
  needsLive,
  NO_LIVE,
  onCardFirst,
  type StatusEvent,
} from './sessions'
import type {
  AgentsState,
  BoardRef,
  Bound,
  CardField,
  LiveSessions,
  SendChoice,
  SendTarget,
  Started,
  Surface,
  Where,
  WriteResult,
} from '../src/protocol'

/** The worker bridge, `orca.plugin.request` on a page. The replies are the worker's JSON, read by
 * their callers as the types they expect. */
export type Api = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  request(name: string, input?: unknown, options?: { timeoutMs?: number }): Promise<any>
}

/** How long the page waits for `kanban.send` (Orca allows at most 120 s; its default is 30 s). It
 * must exceed the worker's longest path: the CLI read of the card (CLI_TIMEOUT_MS, 45 s), the target
 * recheck (the chat list, ORCA_TIMEOUTS.listMs 15 s, and agents.list) and the chat launch
 * (ORCA_TIMEOUTS.launchMs, 45 s). That is 105 s plus the host call, so the cap is used. A page that
 * gave up sooner would show a timeout while the worker went on, and a resend would start a second agent. */
export const SEND_TIMEOUT_MS = 120_000

export type WriteKind = 'move' | 'note' | 'close'

/** What one write did: `wrote` once the CLI took it, `reloaded` once the board was read after it. */
type Done = { wrote: boolean; reloaded: boolean }

/** Why a write, send or resume does not go out while the board on screen is unsure (a failed
 * list and board lookup, and no load since). */
export const UNSURE = 'The board could not be read, so nothing is saved until it loads again.'

/** What a drop did: nothing (`same` column, or `refused`: no such card or column, or a write already
 * running), opened the Close card dialog (`ask`, a drop on Done), or wrote (`moved`, `failed`). */
export type DropResult = 'same' | 'refused' | 'ask' | 'moved' | 'failed'

export type State = {
  /** The board on screen; null with `cards` set means the workspace has none. */
  board: BoardRef | null
  workspace: Where['workspace']
  cards: Card[] | null
  /** The board's own `updated` stamp, as `kanban list --json` prints it. */
  updated: string
  /** A roadmap's phases in order, and the current one; none on the personal board. */
  phases: Phase[]
  current: number | null
  /** A kanban board's phases, for each project that has them; none on a roadmap. */
  projects: Record<string, ProjectPhases>
  mtime: number
  loading: boolean
  error: string
  openId: string | null
  detail: Card | null
  pending: WriteKind | null
  /** The Close card dialog, opened by every way to Done: the detail's Close card, its status row's
   * Done, a card dropped (or moved from the keyboard) onto the Done column. */
  closing: Closing | null
  noteDraft: string
  /** The statuses this board takes, in column order (a roadmap has no blocked). */
  statuses: Status[]
  /** A dropped card, or one being closed, shown in its new column of its board while the write runs. */
  moving: { board: string; id: string; to: Status } | null
  sending: Sending | null
  sent: Sent | null
  /** Whether agents know about the boards (Agent Kanban's Claude skill); null until the worker answers. */
  agents: AgentsState | null
  /** Add or Remove is out. */
  agentsBusy: boolean
  /** Why the last Add or Remove, or the read of the state, failed. */
  agentsError: string
  /** Show roadmap is out, until the board it shows has loaded. */
  roadmapBusy: boolean
  /** Why the last Show roadmap failed; cleared when the page moves to another folder. */
  roadmapError: string
  /** What Orca says of the sessions on the board's cards now (`kanban.sessions`). */
  live: LiveSessions
  /** The agent session id of a Resume in flight. */
  resuming: string | null
}

/** The card the Close card dialog closes, and the verdict typed for it, which may stay blank.
 * `rev` is the revision of the card the dialog was opened on (null when the card carried none);
 * the worker refuses the close when the card has changed since. After a refusal `rev` is the
 * card's current one and `changed` the fields that differed, shown until the dialog closes.
 * `gone`: the card as last seen, once a reload no longer lists it; the dialog shows it, with
 * nothing left to close, until Cancel. */
export type Closing = {
  id: string
  verdict: string
  rev: string | null
  changed: CardField[] | null
  gone: Card | null
}

/** Send to agent on the open card: the prompt the worker built, its targets in order and the one
 * picked (`choice`, a target's key); `loading` until the preview answers, `pending` while it sends.
 * `surface` is what a new agent starts as (the Chat | CLI switch): the worker's remembered pick, then
 * the person's. */
export type Sending = {
  id: string
  loading: boolean
  pending: boolean
  prompt: string
  targets: SendTarget[]
  choice: string
  surface: Surface
  /** False when Orca's command-line tool was not found: a chat cannot start, so Terminal is used. */
  canChat: boolean
}
/** The receipt of a card's send, shown on that card: where it went. */
export type Sent = {
  id: string
  target: SendTarget
  terminalId: string | null
  /** What a new agent became, and Orca's reason when a chat fell back to a terminal. */
  started?: Started
  /** The prompt went out, but the card write that records the session failed: why. */
  cardError?: string
}

/** The target Send to agent picks first: a new agent when the preview offers one, else the first. */
const firstChoice = (targets: readonly SendTarget[]): string =>
  (targets.find((t) => t.kind === 'new') ?? targets[0])?.key ?? ''

/** What the page sends for a target: only its id, never its label or the prompt as the target. */
export const choiceOf = (t: SendTarget): SendChoice =>
  t.kind === 'chat'
    ? { kind: 'chat', sessionId: t.sessionId }
    : t.kind === 'agent'
      ? { kind: 'agent', terminalId: t.terminalId }
      : { kind: 'new', workspaceId: t.workspaceId }

export type Store = ReturnType<typeof createStore>

const message = (e: unknown) =>
  e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e)

/** `bound`: a tab bound to one board, the root its placeholder holds; it keeps that board whichever
 * workspace has focus. Without it the store follows the focused workspace (the sidebar). */
export function createStore(
  api: Api,
  onChange: () => void = () => {},
  onSwitch: () => void = () => {},
  bound: Bound = {},
) {
  /** Counts Add and Remove presses, so a slower read of the state started before one is dropped. */
  let agentsSeq = 0
  const where: Bound | undefined = bound.root ? { root: bound.root } : undefined
  const state: State = {
    board: null,
    workspace: null,
    cards: null,
    updated: '',
    phases: [],
    current: null,
    projects: {},
    mtime: 0,
    loading: false,
    error: '',
    openId: null,
    detail: null,
    pending: null,
    closing: null,
    noteDraft: '',
    statuses: STATUSES,
    moving: null,
    sending: null,
    sent: null,
    agents: null,
    agentsBusy: false,
    agentsError: '',
    roadmapBusy: false,
    roadmapError: '',
    live: NO_LIVE,
    resuming: null,
  }
  const emit = () => onChange()
  /** Sends still out, by board and card: they outlive the preview that started them. */
  const inFlight = new Set<string>()
  const sendKey = (board: string, id: string) => `${board}\n${id}`
  /** A send that settled while its card was not open on its board: its receipt or why it failed,
   * shown when that card opens again. */
  const settled = new Map<string, { sent: Sent } | { error: string }>()

  /** The open card's last full read failed: the next `changed()` reads it again, board moved or not. */
  let retry = false
  /** A list failed and so did the lookup of the board it should show: what is on screen may belong
   * to a board no longer in focus. It stays, but nothing is written, sent or resumed until a load
   * succeeds, and each `changed()` loads, board moved or not. */
  let unsure = false

  const resetDetail = () => {
    state.openId = null
    state.detail = null
    state.closing = null
    state.noteDraft = ''
    state.sending = null
    state.sent = null
    retry = false
  }

  let loads = 0
  /** `kanban list`; the open card is taken from the same answer. A slower, older answer is dropped. */
  async function load(opts: { quiet?: boolean } = {}): Promise<void> {
    const seq = ++loads
    if (!opts.quiet) {
      state.loading = true
      emit()
    }
    try {
      const answer = await api.request('kanban.list', where)
      if (seq !== loads) return
      unsure = false
      const file = answer.board?.file ?? null
      // The focused workspace now shows another board: the open card belonged to the last one.
      if (state.cards && file !== (state.board?.file ?? null)) {
        resetDetail()
        state.live = NO_LIVE
        onSwitch()
      }
      const k = state.closing
      const seen = k ? cardOf(k.id) : undefined
      state.board = answer.board ?? null
      if (answer.workspace?.root !== state.workspace?.root) state.roadmapError = ''
      state.workspace = answer.workspace ?? null
      state.cards = answer.cards
      state.statuses = answer.statuses?.length ? answer.statuses : STATUSES
      state.updated = String(answer.updated ?? '')
      state.phases = answer.phases ?? []
      state.current = answer.current ?? null
      state.projects = answer.projects ?? {}
      state.mtime = answer.mtime
      const fresh = state.openId ? byId(answer.cards, state.openId) : undefined
      if (fresh) {
        // The list never carries the long fields: the open card keeps its whole definition (title, what, check,
        // description and rev) from one revision, the one its own read answered, until the next read replaces it.
        // The rest (status, notes, sessions) comes from the list.
        const prev = state.detail?.id === fresh.id ? state.detail : null
        state.detail = prev
          ? {
              ...fresh,
              title: prev.title,
              what: prev.what,
              check: prev.check,
              description: prev.description,
              rev: prev.rev,
            }
          : { ...fresh, check: fresh.check ?? null, description: fresh.description ?? null }
        void read(fresh.id, false)
      }
      // The dialog's card left the board: the dialog stays, with nothing to close, until Cancel.
      if (k && state.closing === k) k.gone = byId(answer.cards, k.id) ? null : (seen ?? k.gone)
      void loadLive()
    } catch (e) {
      if (seq === loads) await dropIfSwitched(seq)
      throw e
    } finally {
      if (seq === loads) state.loading = false
      emit()
    }
  }

  /** A live-state read is out; `again`: the board changed meanwhile, so one more follows it. */
  let liveOut = false
  let liveAgain = false
  /** The live state of the sessions on the board's cards, one request at a time. A failed read
   * leaves what is on screen; the next poll asks again. */
  async function loadLive(): Promise<void> {
    const board = state.board
    if (!board || board.kind !== 'kanban' || !state.cards?.some((c) => c.sessions?.length)) return
    if (liveOut) {
      liveAgain = true
      return
    }
    liveOut = true
    try {
      const got = (await api.request('kanban.sessions', { board: board.file })) as LiveSessions
      if (state.board?.file !== board.file) return
      state.live = mergeLive(state.live, got)
      emit()
    } catch {
      // Kept as it is: the poll asks again.
    } finally {
      liveOut = false
      if (liveAgain) {
        liveAgain = false
        void loadLive()
      }
    }
  }

  /** A failed list after the focused workspace moved to another board: the cards on screen belong
   * to the last board, so they go, rather than stay on screen and writable. When the lookup fails
   * too, everything stays on screen, unwritable until a load succeeds. */
  async function dropIfSwitched(seq: number): Promise<void> {
    const w: Where | null = await api.request('kanban.where', where).catch(() => null)
    if (seq !== loads) return
    if (!w) unsure = true
    if (!w || (w.board?.file ?? null) === (state.board?.file ?? null)) return
    if (state.cards) onSwitch()
    resetDetail()
    state.board = w.board ?? null
    state.workspace = w.workspace ?? null
    state.live = NO_LIVE
    state.cards = null
    state.updated = ''
    state.phases = []
    state.current = null
    state.projects = {}
    state.mtime = 0
  }

  let reads = 0
  /** The open card in full (`kanban.show`), for `open` (`report`: show a failure) and after a reload
   * (silent). Reads may overlap; only the newest one's reply, for the card and board still open, counts. */
  async function read(id: string, report: boolean): Promise<void> {
    const seq = ++reads
    retry = false
    const board = state.board?.file
    const current = () => seq === reads && state.openId === id && state.board?.file === board
    try {
      const card = (await api.request('kanban.show', board ? { id, board } : { id })).card as Card
      if (!current()) return
      state.detail = card
    } catch (e) {
      if (!current()) return
      retry = true
      if (report) state.error = message(e)
    }
    emit()
  }

  /** Runs a read and shows its error; a failed read leaves what is on screen. */
  async function guard(fn: () => Promise<void>): Promise<void> {
    state.error = ''
    try {
      await fn()
    } catch (e) {
      state.error = message(e)
      emit()
    }
  }

  async function open(id: string): Promise<void> {
    if (state.openId !== id) {
      state.noteDraft = ''
      state.closing = null
      state.sending = null
      state.sent = null
      retry = false
      state.openId = id
      state.detail = (state.cards && byId(state.cards, id)) ?? null
      if (state.board) {
        const key = sendKey(state.board.file, id)
        const o = settled.get(key)
        if (o) {
          settled.delete(key)
          if ('sent' in o) state.sent = o.sent
          else state.error = o.error
        }
      }
    }
    emit()
    await read(id, true)
  }

  function closeDetail(): void {
    resetDetail()
    emit()
  }

  type Input = { id: string; board: string; [key: string]: unknown }
  const gate = oneAtATime(
    async (
      kind: WriteKind,
      name: string,
      input: Input,
      done: Done,
      after: () => void,
      refused: (answer: WriteResult) => void,
    ) => {
      state.pending = kind
      state.error = ''
      try {
        const answer = (await api.request(name, input)) as WriteResult
        // A refused write wrote nothing: the answer's card still goes to the board and the open detail.
        const refusal = !!answer.changed || !!answer.closedElsewhere
        done.wrote = !refusal
        if (refusal && answer.card && state.board?.file === input.board) {
          const fresh = answer.card
          state.cards = state.cards?.map((c) => (c.id === fresh.id ? fresh : c)) ?? null
        }
        // A null card means only the read-back failed: the reload below fills it in. A card from a
        // board no longer shown is dropped.
        if (answer.card && state.openId === answer.card.id && state.board?.file === input.board) {
          reads++ // a full read still out predates this card: its reply is dropped
          state.detail = answer.card
        }
        if (refusal) refused(answer)
        else after()
      } catch (e) {
        state.error = message(e)
        return
      } finally {
        state.pending = null
      }
      if (!done.wrote) {
        // Refused: show the board as it is now (this also drops older list answers still in flight); a
        // failed reload shows nothing, the poll catches up.
        await load({ quiet: true }).catch(() => {})
        return
      }
      // The write has happened. A failed reload must not read as a failed write, or a retry would
      // send the note twice.
      try {
        await load({ quiet: true })
        done.reloaded = true
      } catch (e) {
        state.error = `Saved. Reloading the board failed: ${message(e)}`
      }
    },
    emit,
  )

  /** One write through the worker: `wrote` once the CLI took it, and `reloaded` once the board was
   * read again after it. A second call while one runs is dropped, as is any while the board on
   * screen is unsure. */
  async function write(
    kind: WriteKind,
    name: string,
    input: Input,
    after: () => void = () => {},
    refused: (answer: WriteResult) => void = () => {},
  ): Promise<Done> {
    const done: Done = { wrote: false, reloaded: false }
    if (unsure) state.error = UNSURE
    else await gate.call(kind, name, input, done, after, refused)
    emit()
    return done
  }

  /** A dropped or closed card shows in its new column while the write runs, through the same gate
   * as the detail's writes; a failed write puts it back, with the error. `after` runs once the
   * write went through, before the reload. */
  async function settle(
    c: Card,
    to: Status,
    kind: 'move' | 'close',
    input: Input,
    after?: () => void,
    refused?: (answer: WriteResult) => void,
  ): Promise<DropResult> {
    state.moving = { board: input.board, id: c.id, to }
    emit()
    const done = await write(
      kind,
      kind === 'move' ? 'kanban.move' : 'kanban.close',
      input,
      after,
      refused,
    )
    state.moving = null
    // Saved, but the reload after it failed: show the card where the write put it.
    if (done.wrote && !done.reloaded && state.cards && state.board?.file === input.board)
      state.cards = state.cards.map((x) =>
        x.id === c.id && x.status === c.status ? { ...x, status: to } : x,
      )
    emit()
    return done.wrote ? 'moved' : 'failed'
  }

  /** The card `id`: the open card when it is that one (its write's answer can be newer than the
   * list), else the board's. */
  const cardOf = (id: string): Card | undefined =>
    state.detail?.id === id ? state.detail : state.cards ? byId(state.cards, id) : undefined

  /** Opens the Close card dialog on card `id`, which is not done yet: not while a write runs or
   * another dialog is up. Nothing is written until the dialog's Close card. */
  function startClose(id: string): boolean {
    const c = cardOf(id)
    if (!c || !state.board || c.status === 'done' || gate.busy || state.moving) return false
    if (state.closing || state.sending || state.sent) return false
    state.closing = { id, verdict: '', rev: c.rev ?? null, changed: null, gone: null }
    state.error = ''
    emit()
    return true
  }

  /** A card dropped on column `to`; `columns` are the ones on screen. A drop on Done opens the
   * Close card dialog, and the card stays where it was until the dialog closes it. */
  function drop(id: string, to: Status, columns: readonly Status[]): Promise<DropResult> {
    const c = state.cards ? byId(state.cards, id) : undefined
    const board = state.board?.file
    if (!c || !board) return Promise.resolve('refused')
    if (c.status === to) return Promise.resolve('same')
    if (
      !columns.includes(to) ||
      !state.statuses.includes(to) ||
      gate.busy ||
      state.moving ||
      state.closing
    )
      return Promise.resolve('refused')
    if (to === 'done') return Promise.resolve(startClose(id) ? 'ask' : 'refused')
    return settle(c, to, 'move', { id, status: to, board })
  }

  return {
    state,
    get busy() {
      return gate.busy
    },
    /** The card a write moves on the board on screen, and its new column; none for a write that
     * started on another board. */
    get moving(): { id: string; to: Status } | null {
      const m = state.moving
      return m && m.board === state.board?.file ? m : null
    },
    load: (opts?: { quiet?: boolean }) => guard(() => load(opts)),
    open,
    closeDetail,
    /** The root a bound tab shows, or null when the store follows the focused workspace. */
    bound: where?.root ?? null,
    /** Reload when the board file moved since the last load, or the focused workspace shows
     * another board; the event and the poll both come here. `own`: the answer to this store's own
     * poll, which for a bound tab names its root's board now. A bound tab ignores broadcasts about
     * other boards, but follows its own poll onto the board its root has now. */
    changed(mtime: number, board?: string | null, own: boolean = false): Promise<void> {
      if (where && !own && state.board && board !== undefined && board !== state.board.file)
        return Promise.resolve()
      const moved =
        mtime !== state.mtime || (board !== undefined && board !== (state.board?.file ?? null))
      if (moved || unsure) return guard(() => load({ quiet: true }))
      return retry && state.openId ? read(state.openId, false) : Promise.resolve()
    },
    /** Whether agents know about the boards, from the worker. */
    async loadAgents(): Promise<void> {
      const seq = agentsSeq
      try {
        const got = (await api.request('kanban.agents')) as AgentsState
        // An Add or Remove that started since this read began has the newer answer.
        if (seq !== agentsSeq) return
        state.agents = got
        state.agentsError = ''
      } catch (e) {
        if (seq !== agentsSeq) return
        state.agentsError = message(e)
      }
      emit()
    },
    /** The worker's word that the skill changed (from either page): it is the newest answer. */
    agentsChanged(a: AgentsState): void {
      agentsSeq++
      state.agents = a
      state.agentsError = ''
      emit()
    },
    /** Add (`on`) or Remove the skill that tells agents about the boards; one at a time. */
    async setAgents(on: boolean): Promise<void> {
      if (state.agentsBusy) return
      agentsSeq++
      state.agentsBusy = true
      state.agentsError = ''
      emit()
      try {
        state.agents = (await api.request('kanban.setAgents', { on })) as AgentsState
      } catch (e) {
        state.agentsError = message(e)
      } finally {
        state.agentsBusy = false
        emit()
      }
    },
    /** Show roadmap: the worker shows the focused workspace's roadmap from now on, then the board
     * loads; one press at a time. The press names the folder on screen (in a tab, the bound root),
     * so the worker refuses it while another workspace has focus. Nothing is sent unless the screen
     * shows a local roadmap not shown yet. */
    async showRoadmap(): Promise<void> {
      const w = state.workspace
      if (state.roadmapBusy || !w?.local || !w.roadmap) return
      state.roadmapBusy = true
      state.roadmapError = ''
      emit()
      try {
        await api.request('kanban.showRoadmap', { root: w.root })
        await guard(() => load({ quiet: true }))
      } catch (e) {
        state.roadmapError = message(e)
      } finally {
        state.roadmapBusy = false
        emit()
      }
    },
    /** The status row: moves the open card at once, except onto Done, which opens the Close card
     * dialog (resolves false: nothing written yet). */
    move(status: Status): Promise<boolean> {
      const c = state.detail
      const b = state.board?.file
      if (!c || !b || c.status === status || !state.statuses.includes(status) || gate.busy)
        return Promise.resolve(false)
      if (status === 'done') {
        startClose(c.id)
        return Promise.resolve(false)
      }
      return write('move', 'kanban.move', { id: c.id, status, board: b }).then((d) => d.wrote)
    },
    note(): Promise<boolean> {
      const c = state.detail
      const b = state.board?.file
      if (!c || !b || !state.noteDraft.trim() || gate.busy) return Promise.resolve(false)
      return write(
        'note',
        'kanban.note',
        { id: c.id, text: state.noteDraft, board: b },
        () => (state.noteDraft = ''),
      ).then((d) => d.wrote)
    },
    startClose,
    /** The Close card dialog's Close card: closes its card with the verdict typed, which may be
     * blank. The card shows in Done while the write runs; the dialog shuts once the write went
     * through, and stays open with the error when it failed. */
    async close(): Promise<boolean> {
      const k = state.closing
      const board = state.board?.file
      const c = k ? cardOf(k.id) : undefined
      if (!k || k.gone || !board || !c || c.status === 'done' || gate.busy || state.moving)
        return false
      const done = () => {
        if (state.closing === k) state.closing = null
      }
      // The card changed under the dialog: the next Close card closes it as it is now.
      const refused = (answer: WriteResult) => {
        if (state.closing !== k) return
        k.rev = answer.card?.rev ?? null
        k.changed = answer.changed ?? null
      }
      const input = { id: c.id, verdict: k.verdict, board, ...(k.rev ? { rev: k.rev } : {}) }
      return (await settle(c, 'done', 'close', input, done, refused)) === 'moved'
    },
    /** Shuts the Close card dialog, writing nothing, and the error it showed; not while its write
     * is in flight. */
    cancelClose(): boolean {
      if (!state.closing || state.pending === 'close') return false
      state.closing = null
      state.error = ''
      emit()
      return true
    },
    drop,
    cardOf,
    /** The card of the Close card dialog: the open card or the board's, else as it was before it
     * left the board. */
    closingCard(): Card | null {
      const k = state.closing
      return k ? (cardOf(k.id) ?? k.gone) : null
    },
    /** Send to agent: opens the send dialog on the open card's preview (the worker's prompt and
     * targets). A card whose send is still out opens it pending, so it cannot go out twice.
     * Resolves true when the dialog this call opened is still the one up (loaded) or was shut by
     * the preview's error; false when it was cancelled or replaced meanwhile, or none opened. */
    async startSend(): Promise<boolean> {
      const c = state.detail
      const board = state.board?.file
      if (!c || !board || state.sending || state.closing) return false
      state.sent = null
      state.error = ''
      const sending: Sending = {
        id: c.id,
        loading: true,
        pending: inFlight.has(sendKey(board, c.id)),
        prompt: '',
        targets: [],
        choice: '',
        surface: 'chat',
        canChat: true,
      }
      state.sending = sending
      emit()
      try {
        const answer = await api.request('kanban.sendPreview', { id: c.id, board })
        if (state.sending !== sending) return false
        sending.prompt = String(answer.prompt ?? '')
        sending.targets = onCardFirst(answer.targets ?? [], state.detail?.sessions)
        sending.choice = firstChoice(sending.targets)
        // Without Orca's command line a chat cannot start: the preview uses Terminal, unsaved.
        sending.canChat = answer.canChat !== false
        sending.surface = !sending.canChat || answer.surface === 'terminal' ? 'terminal' : 'chat'
        return true
      } catch (e) {
        if (state.sending !== sending) return false
        state.sending = null
        state.error = message(e)
        return true
      } finally {
        sending.loading = false
        // The send that was out may have settled while the preview loaded.
        sending.pending = inFlight.has(sendKey(board, c.id))
        emit()
      }
    },
    pickTarget(key: string): void {
      if (state.sending?.targets.some((t) => t.key === key)) state.sending.choice = key
      emit()
    },
    /** The Chat | CLI switch: applies to this send at once and asks the worker to remember it. A failed
     * save is not shown: the pick still goes with this send. */
    pickSurface(surface: Surface): void {
      const s = state.sending
      if (!s || s.pending || (surface !== 'chat' && surface !== 'terminal')) return
      if (surface === 'chat' && !s.canChat) return
      s.surface = surface
      emit()
      api.request('kanban.setSurface', { surface }).catch(() => {})
    },
    /** Shuts the send dialog, and the error it showed; not while its send is in flight, so the card
     * cannot go out twice. */
    cancelSend(): boolean {
      if (state.sending?.pending) return false
      state.sending = null
      state.error = ''
      emit()
      return true
    },
    /** Sends the open card to the picked target; resolves true once the worker sent it. The card
     * itself does not change: the agent that takes it moves it and notes on it. */
    async send(): Promise<boolean> {
      const s = state.sending
      const board = state.board?.file
      const target = s?.targets.find((t) => t.key === s.choice)
      if (!s || !board || !target || s.loading || s.pending) return false
      if (unsure) {
        state.error = UNSURE
        emit()
        return false
      }
      // Kept apart from the preview: closing the detail and opening the card again does not let a
      // second send of it out while the first is.
      const key = sendKey(board, s.id)
      if (inFlight.has(key)) return false
      inFlight.add(key)
      const here = () => state.openId === s.id && state.board?.file === board
      s.pending = true
      state.error = ''
      emit()
      try {
        const answer = await api.request(
          'kanban.send',
          {
            id: s.id,
            board,
            target: choiceOf(target),
            prompt: s.prompt,
            ...(target.kind === 'new' ? { surface: s.surface } : {}),
          },
          { timeoutMs: SEND_TIMEOUT_MS },
        )
        const receipt: Sent = {
          id: s.id,
          target: answer.target ?? target,
          terminalId: answer.terminalId ?? null,
          ...(answer.started ? { started: answer.started } : {}),
          ...(answer.cardError ? { cardError: String(answer.cardError) } : {}),
        }
        if (here()) {
          // Also replaces a preview of this card opened while the send was out.
          state.sending = null
          state.sent = receipt
        } else settled.set(key, { sent: receipt })
        return true
      } catch (e) {
        // The outcome goes to the card that was sent when it is open on that board, and else waits
        // for the card's next open.
        // The page gave up waiting, but the worker may have gone on: never Orca's bare timeout text.
        const lost =
          (e as { code?: unknown } | null)?.code === 'timeout' || /timed? ?out/i.test(message(e))
        const said = lost
          ? 'Orca did not hear back in time: the card may have been sent. Look at the target before sending it again.'
          : message(e)
        // Once its preview is gone the message names its card: the page's alert can outlast that card.
        const shown = state.sending === s ? said : `${s.id}: ${said}`
        if (here()) state.error = shown
        else settled.set(key, { error: shown })
        emit()
        // The worker refused or failed: show the targets as Orca lists them now, and the prompt as
        // the card reads now, for the person to pick again.
        try {
          const fresh = await api.request('kanban.sendPreview', { id: s.id, board })
          if (state.sending === s) {
            s.prompt = String(fresh.prompt ?? '')
            s.targets = onCardFirst(fresh.targets ?? [], state.detail?.sessions)
            if (!s.targets.some((t) => t.key === s.choice)) s.choice = firstChoice(s.targets)
            // Availability follows Orca now. Without a chat the screen shows Terminal (unsaved);
            // otherwise the pick on screen stays, never the stored one.
            s.canChat = fresh.canChat !== false
            if (!s.canChat && s.surface === 'chat') s.surface = 'terminal'
          }
        } catch {}
        return false
      } finally {
        inFlight.delete(key)
        s.pending = false
        // A preview of the same card opened while this one was out can send again now.
        if (
          state.sending &&
          state.sending !== s &&
          state.sending.id === s.id &&
          state.board?.file === board
        )
          state.sending.pending = false
        emit()
      }
    },
    /** Shows the terminal the last card went to. */
    showAgent(): Promise<void> {
      const t = state.sent?.terminalId
      return t ? guard(() => api.request('kanban.showAgent', { terminalId: t })) : Promise.resolve()
    },
    /** Reads the live state of the board's sessions again (the page's poll). */
    loadLive,
    /** Whether the page polls the live state: some session on the board is not known to be closed. */
    get needsLive(): boolean {
      return state.board?.kind === 'kanban' && needsLive(state.cards ?? [], state.live)
    },
    /** `agent.status.changed`: a terminal session on the board takes its new state at once. A read
     * out now may answer from before the change, so one more read follows it. */
    agentStatus(e: StatusEvent): void {
      const next = applyStatus(state.cards ?? [], state.live, e)
      if (!next) return
      if (
        liveOut &&
        Object.keys(next.sessions).some((k) => next.sessions[k] !== state.live.sessions[k])
      )
        liveAgain = true
      state.live = next
      emit()
    },
    /** Shows the terminal of a session recorded on the open card. */
    showSession(terminalId: string): Promise<void> {
      const c = state.detail
      const board = state.board?.file
      if (!c || !board || !terminalId) return Promise.resolve()
      return guard(() => api.request('kanban.showAgent', { terminalId, board, id: c.id }))
    },
    /** Resumes the open card's closed terminal session whose agent session id is `resume`; one at a
     * time. The worker records the new terminal on the card and posts `kanban.changed`. */
    async resumeSession(resume: string): Promise<void> {
      const c = state.detail
      const board = state.board?.file
      if (!c || !board || !resume || state.resuming) return
      if (unsure) {
        state.error = UNSURE
        emit()
        return
      }
      state.resuming = resume
      state.error = ''
      emit()
      // Its error belongs to the card it was pressed on: shown only while that card is still open.
      const here = () => state.openId === c.id && state.board?.file === board
      try {
        const answer = await api.request('kanban.resume', { id: c.id, board, resume })
        if (answer?.cardError && here()) state.error = String(answer.cardError)
      } catch (e) {
        if (here()) state.error = message(e)
      } finally {
        state.resuming = null
        emit()
      }
    },
    /** Shuts the send dialog's receipt. */
    dismissSent(): void {
      state.sent = null
      state.error = ''
      emit()
    },
  }
}
