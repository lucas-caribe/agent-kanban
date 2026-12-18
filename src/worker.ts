// The plugin's worker: finds the board of the focused workspace (or of the folder a tab is bound
// to), runs the `kanban` CLI for the pages (list, show, and the move, note and close writes),
// sends a card to an agent in Orca (Send to agent) and records that session on the card, reads the
// live state of the sessions on a board's cards, shows and resumes them, and posts `kanban.changed`
// after its own writes.
// Boards live in the CLI's central store; its registry maps each registered folder to its board.
// It runs in Node with the user's access, which the sandboxed pages do not have.
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import type {
  AgentsState,
  BoardRef,
  Card,
  LiveSessions,
  Phase,
  ProjectPhases,
  SendChoice,
  SendTarget,
  Started,
  Status,
  Surface,
  Where,
  WriteResult,
} from './protocol'
import { mapKanban, type KanbanJson } from './kanban'
import { changedFields, withRev } from './rev'
import { chatListIdOf, listIdOf, liveOf, resumable, type HostAgent } from './live'
import { folderBelow, repoNameFromPath } from './repo'
import {
  defaultSkillsDir,
  installSkill,
  launcherPath,
  removeSkill,
  skillsPlace,
  skillState,
  skillText,
  writeLauncher,
} from './agents'
import {
  buildPrompt,
  chatLaunchArgs,
  cliError,
  DEFAULT_SURFACE,
  findOrcaCli,
  NEW_AGENT,
  parseAgentList,
  parseLaunch,
  parseSurface,
  sessionArgs,
  shownPath,
  tabName,
  tabRenameArgs,
  targetsIn,
  withoutSession,
  wsLabel,
  type CliAgent,
  type Link,
  type Running,
  type Ws,
} from './send'
import {
  cardCommand,
  mapRoadmap,
  ROADMAP_STATUSES,
  roadmapFiles,
  roadmapMtime,
  writeArgs,
  type RoadmapJson,
} from './roadmap'

const run = promisify(execFile)
// A GUI-launched Orca hands plugins a thin PATH.
const searchPath = () => `/opt/homebrew/bin:/usr/local/bin:${nvmBins()}${process.env.PATH ?? ''}`
/** The newest node installed under nvm: a roadmap board runs `npm run card`, and a GUI-launched Orca does not source nvm. */
function nvmBins(): string {
  try {
    const root = join(homedir(), '.nvm', 'versions', 'node')
    const newest = readdirSync(root)
      .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
      .pop()
    return newest ? `${join(root, newest, 'bin')}:` : ''
  } catch {
    return ''
  }
}
/** What a failed child process or host call carries beyond an Error. */
type Failure = Error & {
  code?: string
  stderr?: string
  stdout?: string
  killed?: boolean
  signal?: string | null
  timedOut?: boolean
  /** Orca's error code and, for a launch it could not settle, the operation id (`orcaRun`). */
  orcaCode?: string
  /** Orca's own message of its JSON error, when it gave one. */
  orcaReason?: string
  /** The process started and ended by an exit code or a signal; false for a spawn error. */
  exited?: boolean
  /** The launch answered, but not in a way that says whether it started (`parseLaunch`). */
  unknownOutcome?: boolean
  operationId?: string
}

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/
const STATUSES: Status[] = ['pending', 'progress', 'review', 'blocked', 'done', 'archived']
const MAX_TEXT = 4000
const MAX_REV = 64
/** The CLI waits up to 30 s for the board lock; allow for that and its page rebuild. */
export const CLI_TIMEOUT_MS = 45_000
/** After a send, the same target takes no other for `ms`, timed by `now` (tests shorten the one and move the other). */
export const SEND_COOLDOWN = { ms: 5000, now: (): number => Date.now() }
/** How long the Orca CLI may take to list agents, to hand a chat a prompt, to start a new chat and to
 * name a new agent's tab (tests shorten them). A launch waits for the chat session to come up, which
 * takes longer than a send; a rename is a single change to a tab Orca already has. */
export const ORCA_TIMEOUTS = { listMs: 15_000, sendMs: 20_000, launchMs: 45_000, renameMs: 10_000 }
/** The tab renames still running (`nameTab`, which a send's answer does not wait for), so tests can
 * wait for them. */
export const RENAMES = new Set<Promise<void>>()

/** The CLI's central store: $KANBAN_HOME, else ~/.local/share/agent-kanban (cli/kanban `store()`).
 * A relative KANBAN_HOME is refused: the worker and the CLI run in different folders. */
export function defaultStore(env: Record<string, string | undefined> = process.env): string {
  const home = env.KANBAN_HOME
  if (!home) return join(homedir(), '.local', 'share', 'agent-kanban')
  if (!isAbsolute(home)) throw new Error(`KANBAN_HOME must be an absolute path, not ${home}`)
  return home
}

/** The tab placeholder: `<folder>/.agent-kanban/Agent Kanban` (the manifest's customEditors filename),
 * in a folder whose .gitignore keeps it out of git. It holds the root of a board, which binds the
 * tab. The folder is a registered root or a workspace folder below one. */
export const PLACEHOLDER_DIR = '.agent-kanban'
export const PLACEHOLDER = 'Agent Kanban'
export const placeholderText = (root: string): string =>
  `${JSON.stringify({ root, about: "Opens the Agent Kanban tab on this folder's board." }, null, 2)}\n`

/** A board the worker resolved: a registered folder's board in the store, or a roadmap repo. */
export type Resolved = { kind: 'kanban' | 'roadmap'; file: string; root: string; name: string }

const trimSlash = (p: string) => p.replace(/\/+$/, '') || '/'
/** The path with symlinks resolved, as the CLI registers it; the path itself when it does not exist. */
const real = (p: string): string => {
  try {
    return realpathSync(p)
  } catch {
    return trimSlash(p)
  }
}

/** The registry (registered folder -> board name), only well-formed entries. */
export function readRegistry(store: string): Record<string, string> {
  try {
    const data = JSON.parse(readFileSync(join(store, 'registry.json'), 'utf8'))
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
    return Object.fromEntries(
      Object.entries(data).filter(
        (e): e is [string, string] =>
          typeof e[1] === 'string' && ID.test(e[1]) && e[1] !== 'registry',
      ),
    )
  } catch {
    return {}
  }
}

/** A registered folder's board. */
const kanbanBoard = (store: string, root: string, name: string): Resolved => ({
  kind: 'kanban',
  file: join(store, `${name}.json`),
  root,
  name,
})
/** A roadmap repo's board: its identity is roadmap/board.js. */
const roadmapBoard = (root: string): Resolved => ({
  kind: 'roadmap',
  file: join(root, 'roadmap', 'board.js'),
  root,
  name: basename(root),
})

/** The board of a workspace folder: a registered folder's board when the folder is registered;
 * else, when it holds roadmap/board.js, its roadmap if the folder is one of `roadmaps` (the real
 * paths the person chose to show with Show roadmap) and no board if not; else the nearest
 * registered folder above. */
export function boardOf(
  store: string,
  dir: string,
  roadmaps: ReadonlySet<string>,
): Resolved | null {
  const registry = readRegistry(store)
  const root = real(dir)
  if (registry[root]) return kanbanBoard(store, root, registry[root])
  if (roadmapFiles(root)) return roadmaps.has(root) ? roadmapBoard(root) : null
  let d = root
  while (true) {
    const up = dirname(d)
    if (up === d) return null
    d = up
    if (registry[d]) return kanbanBoard(store, d, registry[d])
  }
}

const ref = (b: Resolved): BoardRef => ({ file: b.file, name: b.name, root: b.root, kind: b.kind })

/** The kanban CLI bundled in the plugin folder (cli/kanban), found from this file's own location. It
 * is never looked up on the PATH or taken from a setting or a page, which the pages could change. */
export function findCli(): string {
  return fileURLToPath(new URL('../cli/kanban', import.meta.url))
}

/** A workspace on this machine: `hostId` is `local`, or null for a folder Orca records no host for.
 * Boards are local files, so a remote workspace has none here. */
const isLocal = (w: { hostId: string | null }) => w.hostId === null || w.hostId === 'local'

/** `cli` is for tests only: Orca calls activate(orca), so the bundled CLI is what runs. */
/** Writes `<folder>/.agent-kanban/Agent Kanban` naming the board root `root` when it is missing or
 * names another root, and the folder's .gitignore (`*`) when missing; answers the placeholder's path. */
export function writePlaceholder(folder: string, root: string): string {
  // No write follows a symlink: the folder must be a real one, the .gitignore is created only when
  // nothing has its name (O_EXCL), and the placeholder replaces whatever has its name by a rename.
  const dir = join(folder, PLACEHOLDER_DIR)
  if (lstatOrNull(dir)?.isSymbolicLink())
    throw new Error(`${dir} is a symlink: remove it and try again`)
  mkdirSync(dir, { recursive: true })
  try {
    writeFileSync(join(dir, '.gitignore'), '*\n', { flag: 'wx' })
  } catch (raw) {
    const e = raw as Failure
    if (e?.code !== 'EEXIST') throw e
  }
  const file = join(dir, PLACEHOLDER)
  let named: unknown = null
  if (lstatOrNull(file)?.isFile()) {
    try {
      named = JSON.parse(readFileSync(file, 'utf8'))?.root
    } catch {}
  }
  if (named !== root) {
    const tmp = join(dir, `.placeholder.${process.pid}.${randomBytes(6).toString('hex')}`)
    writeFileSync(tmp, placeholderText(root), { flag: 'wx' })
    renameSync(tmp, file)
  }
  return file
}
const lstatOrNull = (p: string) => {
  try {
    return lstatSync(p)
  } catch {
    return null
  }
}

/** Storage key of the person's choice about the Claude skill: `on` or `off` (a stored `removed`, from
 * older installs, counts as `off`); absent while they have not been asked. */
export const AGENTS_KEY = 'agents.skill'
/** Storage key of what a new agent starts as, `chat` or `terminal` (absent or unknown: `chat`). */
export const SURFACE_KEY = 'send.surface'
/** Storage key of the folders whose roadmap the person chose to show (Show roadmap): a list of real
 * paths. Reading a roadmap runs its repo's `npm run card` script, so a roadmap shows only there. */
export const ROADMAPS_KEY = 'roadmaps.shown'

/** The folders a stored ROADMAPS_KEY value names: its absolute path strings, nothing else. */
export function parseRoadmaps(value: unknown): Set<string> {
  if (!Array.isArray(value)) return new Set()
  return new Set(
    value.filter((p): p is string => typeof p === 'string' && isAbsolute(p) && p.length <= 4096),
  )
}
/** The one Orca variable the CLI keeps: it selects this Orca's profile, and with it the local server. */
const ORCA_ENV_KEPT = 'ORCA_USER_DATA_PATH'

/** `cli`, `store`, `orcaCli` and `skillsDir` are for tests only: Orca calls activate(orca), so the
 * bundled CLI, the user's store, Orca's own CLI (found where Orca installs it, `findOrcaCli`) and
 * `~/.claude/skills` are what run. A test that names a store and no skills folder installs no skill. */
export default function activate(
  orca: OrcaWorkerApi,
  cli: string = findCli(),
  storeDir?: string,
  orcaCli?: string | null,
  skillsDir?: string | null,
): void {
  /** Read on each use, so a bad KANBAN_HOME fails the request that needs it, with its message. */
  const home = (): string => storeDir ?? defaultStore()
  const skills =
    skillsDir !== undefined ? skillsDir : storeDir === undefined ? defaultSkillsDir() : null

  // Agents find the boards through two files this worker keeps: the launcher, rewritten on every
  // start so it runs this copy of the CLI, and the Claude skill that sends them to `kanban prime`,
  // which is written and refreshed only while the person's stored choice is `on`.
  /** The CLI as agents call it: the launcher once it is written, else this plugin's own copy. */
  const agentCli = (): string => {
    const launcher = launcherPath(home())
    return lstatOrNull(launcher)?.isFile() ? launcher : cli
  }
  function installAgents(): string {
    const r = installSkill(skills!, skillText(shownPath(agentCli())))
    orca.log(`agent skill: ${r}`)
    return r
  }
  async function startAgents(): Promise<void> {
    try {
      const store = home()
      writeLauncher(store, cli, store === defaultStore({}))
    } catch (raw) {
      const e = raw as Failure
      orca.log(`launcher: ${e.message}`)
    }
    if (!skills) return
    try {
      if ((await orca.storage.get(AGENTS_KEY)) !== 'on') return
      installAgents()
    } catch (raw) {
      const e = raw as Failure
      orca.log(`agent skill: ${e.message}`)
    }
  }
  const agentsReady = startAgents()
  /** Why the skill cannot be in place, as the panel says it; null when nothing stands in the way. */
  function blocked(): string | null {
    if (!skills) return 'no skills folder'
    const place = skillsPlace(skills)
    if (place === 'no-claude')
      return `${shownPath(dirname(skills))} is missing, so Claude Code has not run here`
    if (place === 'outside-home') return `${shownPath(skills)} is outside your home folder`
    return skillState(skills).kind === 'other'
      ? `something else is at ${shownPath(join(skills, 'agent-kanban'))}`
      : null
  }
  /** Whether agents know about the boards: the skill is Agent Kanban's and in place. */
  async function agents(): Promise<AgentsState> {
    await agentsReady
    const problem = blocked()
    const choice = await orca.storage.get(AGENTS_KEY)
    const asked = choice === 'on' || choice === 'off' || choice === 'removed'
    return { on: !problem && skillState(skills!).kind === 'ours', problem, asked }
  }
  /** The folders whose roadmap shows (ROADMAPS_KEY), loaded once from storage: every lookup of a
   * board waits for the load, so none answers from the empty set it starts as. */
  let roadmaps: ReadonlySet<string> = new Set()
  const roadmapsReady = (async () => {
    try {
      roadmaps = parseRoadmaps(await orca.storage.get(ROADMAPS_KEY))
    } catch (raw) {
      const e = raw as Failure
      orca.log(`roadmaps: ${e.message}`)
    }
  })()

  /** Every board this worker has resolved, by file; a write may target only one of these. */
  const known = new Map<string, Resolved>()
  const remember = (b: Resolved | null) => {
    if (b) known.set(b.file, b)
    return b
  }

  /** The focused workspace, as `workspace.list` names it (it holds the path), with the name of its
   * repo when it is on this machine: the folder name of its Orca project's path (`project.list`, by
   * the row's `projectId`), else the workspace folder's own name. */
  async function focusedEntry(): Promise<{
    id: string
    workspace: NonNullable<Where['workspace']>
  } | null> {
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx?.workspaceId) return null
    const { workspaces } = await orca.host.call('workspace.list')
    const w = workspaces.find((x) => x.id === ctx.workspaceId)
    if (!w) return null
    const local = isLocal(w)
    let repo: string | null = null
    if (local) {
      repo = basename(w.path)
      if (w.projectId) {
        try {
          const { projects } = await orca.host.call('project.list')
          const p = projects.find((x) => x.id === w.projectId)
          repo = (p && repoNameFromPath(p.path)) || repo
        } catch (e) {
          orca.log(`project.list: ${e instanceof Error ? e.message : String(e)}`)
        }
      }
    }
    return {
      id: w.id,
      workspace: {
        name: w.name || ctx.displayName,
        root: w.path,
        local,
        repo,
      },
    }
  }
  const focused = async () => (await focusedEntry())?.workspace ?? null

  /** The focused workspace's board, when that workspace is on this machine. */
  async function focusedBoard(): Promise<{
    board: Resolved | null
    workspace: Where['workspace']
  }> {
    const workspace = await focused()
    await roadmapsReady
    return boardOfWorkspace(workspace)
  }
  /** Called once `roadmapsReady` has settled. */
  function boardOfWorkspace(workspace: Where['workspace']): {
    board: Resolved | null
    workspace: Where['workspace']
  } {
    if (!workspace?.local) return { board: null, workspace }
    const board = remember(boardOf(home(), workspace.root, roadmaps))
    // The folder below the board's root, which may name a project (ui/model.ts projectForWorkspace).
    if (board)
      return { board, workspace: { ...workspace, folder: folderBelow(board.root, workspace.root) } }
    // No board, and roadmap/board.js there: a roadmap the person has not chosen to show.
    return {
      board: null,
      workspace: roadmapFiles(real(workspace.root)) ? { ...workspace, roadmap: true } : workspace,
    }
  }

  /** The root a tab names, as sent: an absolute path of sane length; anything else is refused. */
  function tabRoot(root: unknown): string {
    if (typeof root !== 'string' || !isAbsolute(root) || root.length > 4096)
      throw new Error('This tab names no folder: open it again with Agent Kanban: Open')
    return root
  }

  /** The board of a folder a tab names (its placeholder's root): only a registered folder, or a
   * roadmap repo that is one of Orca's local workspaces; null for such a roadmap the person has not
   * chosen to show. Any other path is refused. */
  async function boundBoard(root: unknown): Promise<Resolved | null> {
    const r = real(tabRoot(root))
    const name = readRegistry(home())[r]
    if (name) return remember(kanbanBoard(home(), r, name))!
    if (roadmapFiles(r)) {
      const { workspaces } = await orca.host.call('workspace.list')
      await roadmapsReady
      if (workspaces.some((w) => isLocal(w) && real(w.path) === r))
        return roadmaps.has(r) ? remember(roadmapBoard(r))! : null
    }
    throw new Error(`No board is registered for ${root}: run kanban init there`)
  }

  /** The board to show: the one a tab is bound to (`root`), else the focused workspace's. */
  async function where(root?: unknown): Promise<Where> {
    if (root !== undefined && root !== null) {
      const b = await boundBoard(root)
      if (!b) {
        const r = real(root as string)
        return {
          board: null,
          workspace: { name: basename(r), root: r, local: true, repo: null, roadmap: true },
        }
      }
      return { board: ref(b), workspace: { name: b.name, root: b.root, local: true, repo: null } }
    }
    const f = await focusedBoard()
    return { board: f.board ? ref(f.board) : null, workspace: f.workspace }
  }
  const resolvedOf = (w: Where): Resolved | null =>
    w.board ? (known.get(w.board.file) ?? null) : null

  /** A board file from a page, accepted only when this worker resolved it itself. */
  function trusted(file: unknown): Resolved {
    const b = typeof file === 'string' ? known.get(file) : undefined
    if (!b) throw new Error('Unknown board: reload the board and try again')
    return b
  }

  // Always an argument array, never a shell string; the board is named per call. No Orca session
  // variable reaches the CLI, so it never records the worker's own write as a session's.
  async function boardRaw(file: string | null, args: string[], cwd?: string): Promise<string> {
    const env = withoutSession({ ...process.env, PATH: searchPath() })
    if (file) env.KANBAN_FILE = file
    else delete env.KANBAN_FILE
    env.KANBAN_HOME = home()
    try {
      return (await run(cli, args, { env, cwd, maxBuffer: 64 << 20, timeout: CLI_TIMEOUT_MS }))
        .stdout
    } catch (raw) {
      const e = raw as Failure
      throw new Error((e.stderr || e.message).trim(), { cause: raw })
    }
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the board's JSON, read by its callers as the types they expect
  async function board(file: string, args: string[]): Promise<any> {
    return JSON.parse(await boardRaw(file, args))
  }

  /** The card CLI of a roadmap board, run in the repo root that holds it. */
  async function cardRaw(root: string, args: string[]): Promise<string> {
    const c = cardCommand(args)
    try {
      return (
        await run(c.file, c.args, {
          env: withoutSession({ ...process.env, PATH: searchPath() }),
          cwd: root,
          maxBuffer: 64 << 20,
          timeout: CLI_TIMEOUT_MS,
        })
      ).stdout
    } catch (raw) {
      const e = raw as Failure
      throw new Error((e.stderr || e.message).trim(), { cause: raw })
    }
  }

  /** The statuses a board takes, in column order: a roadmap has no blocked. */
  const statusesOf = (b: Resolved): Status[] => (b.kind === 'roadmap' ? ROADMAP_STATUSES : STATUSES)

  type Listed = {
    updated: string
    cards: Card[]
    phases?: Phase[]
    current?: number | null
    projects?: Record<string, ProjectPhases>
  }
  /** What the board's files looked like at a read: the cache key. Nanosecond mtimes of the board file,
   * and of both roadmap files for a roadmap (src/roadmap.ts roadmapFiles), so a change is never
   * mistaken for the read already held. A missing file is its own stamp. */
  const stampOf = (b: Resolved): string => {
    const files = b.kind === 'roadmap' ? (roadmapFiles(b.root) ?? [b.file]) : [b.file]
    return files
      .map((f) => {
        try {
          return String(statSync(f, { bigint: true }).mtimeNs)
        } catch {
          return '-'
        }
      })
      .join(':')
  }
  /** One read per board file and stamp: concurrent and back-to-back lists (the panel and the tab, a
   * write's follow-up, a roadmap card opened) share its promise. A failed read is not kept. */
  const reads = new Map<string, { stamp: string; read: Promise<Listed> }>()
  async function readBoard(b: Resolved): Promise<Listed> {
    if (b.kind === 'roadmap')
      return mapRoadmap(JSON.parse(await cardRaw(b.root, ['json'])) as RoadmapJson, b.name)
    if (!existsSync(b.file))
      throw new Error(`Board ${b.name} for ${b.root} is missing; run kanban init there`)
    return mapKanban((await board(b.file, ['list', '--json', '-a'])) as KanbanJson)
  }
  /** Every card of a board, whichever kind it is. */
  function listOf(b: Resolved): Promise<Listed> {
    const stamp = stampOf(b)
    const held = reads.get(b.file)
    if (held && held.stamp === stamp) return held.read
    const read = readBoard(b)
    const entry = { stamp, read }
    reads.set(b.file, entry)
    read.catch(() => {
      if (reads.get(b.file) === entry) reads.delete(b.file)
    })
    return read
  }
  async function showOf(b: Resolved, id: string): Promise<Card> {
    if (b.kind === 'kanban') return withRev((await board(b.file, ['show', id, '--json'])) as Card)
    // A roadmap card comes from the list already read, not from another `card json` run.
    const card = (await listOf(b)).cards.find((c) => c.id === id)
    if (!card) throw new Error(`No card ${id}`)
    return card
  }

  const mtimeOf = (b: Resolved | null): number => {
    if (!b) return 0
    if (b.kind === 'roadmap') {
      const files = roadmapFiles(b.root)
      return files ? roadmapMtime(files) : 0
    }
    return existsSync(b.file) ? Math.floor(statSync(b.file).mtimeMs) : 0
  }

  const rootOf = (input: unknown): unknown =>
    input && typeof input === 'object' ? (input as { root?: unknown }).root : undefined

  orca.panels.handle('kanban.where', async (input) => {
    return where(rootOf(input))
  })

  orca.panels.handle('kanban.list', async (input) => {
    const root = rootOf(input)
    const w = await where(root)
    const b = resolvedOf(w)
    if (!b)
      return { updated: '', cards: [], mtime: 0, board: null, workspace: w.workspace, statuses: [] }
    const m = mtimeOf(b)
    const out = await listOf(b)
    // The list carries no long text (Orca caps an answer at 1 MiB); kanban.show answers the full card.
    const cards = out.cards.map((c) => {
      const {
        what: _what,
        description: _description,
        ...rest
      } = c as Card & {
        what?: unknown
      }
      return { ...rest, check: null }
    })
    return {
      ...out,
      cards,
      mtime: m,
      board: w.board,
      workspace: w.workspace,
      statuses: statusesOf(b),
    }
  })

  orca.panels.handle('kanban.show', async ({ id, board: b }) => {
    if (!ID.test(id)) throw new Error(`Invalid card id: ${id}`)
    const board = b === undefined ? (await focusedBoard()).board : trusted(b)
    if (!board) throw new Error('This workspace has no board')
    return { card: await showOf(board, id) }
  })

  // The only writes: move, note and close. Each names the board it targets, which must be one this
  // worker resolved; checks the card against what the CLI lists there now, runs the CLI with an
  // argument array, then tells every open surface to reload.
  async function write(
    b: unknown,
    id: string,
    kind: 'move' | 'note' | 'close',
    value: string,
    rev?: string,
  ): Promise<WriteResult> {
    const board = trusted(b)
    const file = board.file
    if (typeof id !== 'string' || !ID.test(id)) throw new Error(`Invalid card id: ${id}`)
    if (kind === 'move' && !statusesOf(board).includes(value as Status))
      throw new Error(`This board has no ${value} status`)
    const listed = await listOf(board)
    const current = listed.cards.find((c) => c.id === id)
    if (!current) throw new Error(`No card ${id}`)
    // A close of a card already Done writes nothing. With this close's verdict (trimmed; a blank close
    // matches a card without one) it is this close's own earlier attempt, whose answer was lost: the
    // answer is the card, as after a close. Otherwise it was closed elsewhere, and the close is refused.
    if (kind === 'close' && current.status === 'done')
      return (current.verdict ?? '').trim() === value.trim()
        ? { card: current, mtime: null }
        : { card: current, mtime: null, closedElsewhere: true }
    // A close that names the revision it reviewed is refused, writing nothing, when the card has changed.
    if (kind === 'close' && rev !== undefined && rev !== current.rev)
      return { card: current, mtime: null, changed: changedFields(rev, current) }
    // A blank verdict closes without text: the roadmap CLI's close expects text, so it moves to done instead.
    const bare = kind === 'close' && !value.trim()
    if (board.kind === 'roadmap')
      await cardRaw(board.root, bare ? writeArgs('move', id, 'done') : writeArgs(kind, id, value))
    else if (bare) await boardRaw(file, ['close', id])
    // A note or verdict goes after --, so one that reads as an option (-h, --help, --board) is saved as typed.
    else await boardRaw(file, kind === 'move' ? [kind, id, value] : [kind, id, '--', value])
    // The write has happened. Whatever fails from here on must not read as a failed write, or a retry
    // would append the note twice; the panels reload on their own from the event or their next poll.
    try {
      const m = mtimeOf(board)
      orca.panels.post('kanban.changed', { mtime: m, board: file })
      return { card: await showOf(board, id), mtime: m }
    } catch (raw) {
      const e = raw as Failure
      orca.log(`write done, follow-up failed: ${e.message}`)
      return { card: null, mtime: null }
    }
  }
  const text = (value: unknown, what: string, optional = false) => {
    if (typeof value !== 'string' || (!optional && !value.trim()))
      throw new Error(`${what} cannot be empty`)
    if (value.length > MAX_TEXT) throw new Error(`${what} is longer than ${MAX_TEXT} characters`)
    return value
  }

  orca.panels.handle('kanban.move', ({ id, status, board: b }) => {
    if (!STATUSES.includes(status)) throw new Error(`Status must be one of ${STATUSES.join(', ')}`)
    return write(b, id, 'move', status)
  })
  orca.panels.handle('kanban.note', ({ id, text: t, board: b }) =>
    write(b, id, 'note', text(t, 'Note')),
  )
  orca.panels.handle('kanban.close', ({ id, verdict, board: b, rev }) => {
    if (rev !== undefined && (typeof rev !== 'string' || rev.length > MAX_REV))
      throw new Error('Invalid revision')
    return write(b, id, 'close', text(verdict, 'Verdict', true), rev)
  })

  // The panel's poll: the board is resolved each time, then its file is checked.
  orca.panels.handle('kanban.mtime', async (input) => {
    const b = resolvedOf(await where(rootOf(input)))
    return { mtime: mtimeOf(b), board: b?.file ?? null }
  })

  // Agent Kanban: Open. Opens the board in a tab on the placeholder in the focused workspace's own
  // folder. With no board at or above the workspace nothing is created: boards are made by agents
  // (`kanban init`). The placeholder (and its folder's .gitignore) is written when it is missing or
  // names another board root, so the tab always opens inside the focused workspace, whether its folder
  // is the board's root or below it.
  async function openTab() {
    const focus = await focusedEntry()
    if (!focus) throw new Error('No workspace is focused')
    if (!focus.workspace.local)
      throw new Error('Boards are local only: this workspace is on another host')
    await roadmapsReady
    const { board: b, workspace } = boardOfWorkspace(focus.workspace)
    if (!b && workspace?.roadmap)
      throw new Error(
        `${focus.workspace.name} keeps its cards in roadmap/board.js: press Show roadmap in the panel first`,
      )
    if (!b)
      throw new Error(`${focus.workspace.name} has no board yet: ask an agent to track work there`)
    writePlaceholder(real(focus.workspace.root), b.root)
    await orca.host.call('editor.open', {
      workspaceId: focus.id,
      path: `${PLACEHOLDER_DIR}/${PLACEHOLDER}`,
    })
    return { opened: true as const, workspaceId: focus.id }
  }
  // Requests run one after another, each resolving the focused workspace when its turn comes, so a
  // request after focus moved opens its own workspace's board.
  let opening: Promise<unknown> = Promise.resolve()
  orca.panels.handle('kanban.openTab', () => {
    const run = opening.then(openTab, openTab)
    opening = run.catch(() => undefined)
    return run
  })

  // Show roadmap. The folder is always the focused workspace as Orca names it, and only a local,
  // unregistered folder that holds roadmap/board.js. A tab sends the root it is bound to: that root
  // can only narrow the press, never pick the folder, so the press is refused unless the focused
  // workspace is that very folder (the tab may be in view while another workspace has focus). Its
  // real path joins the stored list (read again before each write, so a list the start could not
  // load is kept), then every page is told its roadmap is a board now. Calls run one after another,
  // so none loses another's write.
  async function showRoadmap(input: unknown): Promise<{ board: BoardRef }> {
    // No input, or one without a root, is the sidebar's press. A root must be a tab's root, and any
    // other input is refused as one that names no folder.
    const given =
      input === undefined || input === null
        ? undefined
        : typeof input === 'object'
          ? (input as { root?: unknown }).root
          : false
    const tab = given === undefined ? null : real(tabRoot(given))
    const workspace = await focused()
    if (tab !== null && (!workspace || real(workspace.root) !== tab))
      throw new Error(
        `This tab shows ${basename(tab)}: focus its workspace, then press Show roadmap`,
      )
    if (!workspace) throw new Error('No workspace is focused')
    if (!workspace.local)
      throw new Error('Boards are local only: this workspace is on another host')
    const r = real(workspace.root)
    if (!roadmapFiles(r)) throw new Error(`${workspace.name} has no roadmap/board.js`)
    if (readRegistry(home())[r])
      throw new Error(`${workspace.name} has a registered board, which it shows instead`)
    await roadmapsReady
    if (!roadmaps.has(r)) {
      const stored = parseRoadmaps(await orca.storage.get(ROADMAPS_KEY))
      stored.add(r)
      await orca.storage.set(ROADMAPS_KEY, [...stored])
      roadmaps = new Set([...roadmaps, ...stored])
    }
    const b = remember(roadmapBoard(r))!
    orca.panels.post('kanban.changed', { mtime: mtimeOf(b), board: b.file })
    return { board: ref(b) }
  }
  let allowing: Promise<unknown> = Promise.resolve()
  orca.panels.handle('kanban.showRoadmap', (input) => {
    const press = () => showRoadmap(input)
    const run = allowing.then(press, press)
    allowing = run.catch(() => undefined)
    return run
  })

  // Send to agent. The page names a card, a board this worker resolved and a target; the worker reads
  // the card itself, builds the prompt, and sends only to a target in the focused workspace that Orca
  // lists now: an agent there at its prompt (agent:read lists it, terminal:send types the prompt) or a
  // new agent there (agent:launch). terminal.sendText is called here only, with that prompt only.
  // A new agent starts as the page's surface (the Chat | CLI switch it showed, remembered in storage
  // for the next preview). CLI is the host's agent.launch, which answers the terminal for Show. Chat
  // is Orca's CLI (`orca agent launch --surface chat`, the host API has no chat launch): its answer
  // says what started, and a fallback to a terminal still counts as sent.
  const granted = (...kinds: string[]) => kinds.every((k) => orca.grantedCapabilities.includes(k))
  /** Terminals this worker sent a card to: the only ones kanban.showAgent focuses. */
  const sentTo = new Set<string>()
  /** Per target (its key: a terminal, or a workspace for a new agent), when it takes a send again:
   * Infinity while one is in flight, then the end of its cooldown. */
  const busyUntil = new Map<string, number>()

  // Orca chats have no host API call that takes a prompt, so they are reached through Orca's CLI:
  // `orca agent list --json` lists them, `orca agent send` hands one the prompt (queued behind a
  // working chat's turn). Always an argument array, on this machine's Orca: a paired server named
  // in the environment is left out.
  const orcaBin = (): string | null => (orcaCli === undefined ? findOrcaCli() : orcaCli)
  async function orcaRun(args: string[], timeout: number): Promise<string> {
    const bin = orcaBin()
    if (!bin)
      throw new Error("Orca's command-line tool was not found, so its chats cannot be reached")
    const env: Record<string, string | undefined> = { ...process.env, PATH: searchPath() }
    // Orca's CLI reads its routing and the calling agent's identity from the environment: another
    // server (ORCA_ENVIRONMENT, ORCA_PAIRING_CODE, ORCA_REMOTE_PAIRING), a calling session or terminal
    // (ORCA_AGENT_SESSION_*, ORCA_TERMINAL_HANDLE), and a shared tool process that trades a token for
    // an identity and routing (ORCA_SHARED_TOOL_PROCESS_PROVIDER, ANTIGRAVITY_CONVERSATION_ID,
    // HERMES_SESSION_*). A launch from the plugin never goes to a paired server and is never
    // attributed to a session, so every such variable goes except the one that picks this Orca's
    // profile: ORCA_USER_DATA_PATH (the CLI's `getDefaultUserDataPath`).
    for (const name of Object.keys(env))
      if (/^(ORCA_|ANTIGRAVITY_|HERMES_SESSION_)/.test(name) && name !== ORCA_ENV_KEPT)
        delete env[name]
    try {
      return (await run(bin, args, { env, timeout, maxBuffer: 16 << 20 })).stdout
    } catch (raw) {
      const e = raw as Failure
      let why: string | null = null
      let orcaCode: string | undefined
      let operationId: string | undefined
      let reason: string | undefined
      try {
        const answer = JSON.parse(String(e.stdout))
        why = cliError(answer)
        reason = why ?? undefined
        if (typeof answer?.error?.code === 'string') orcaCode = answer.error.code
        if (typeof answer?.error?.data?.operationId === 'string')
          operationId = answer.error.data.operationId
      } catch {}
      why ??=
        String(e.stderr || '').trim() ||
        (e.killed ? `no answer in ${Math.round(timeout / 1000)} s` : e.message)
      // Killed on the timeout: the command may have done its work before it was stopped.
      throw Object.assign(new Error(`orca ${args.slice(0, 2).join(' ')} failed: ${why}`), {
        timedOut: !!e.killed,
        // The process ran and ended by an exit code or a signal (not a spawn error such as ENOENT).
        exited: typeof e.code === 'number' || !!e.signal,
        orcaCode,
        operationId,
        orcaReason: reason,
      })
    }
  }
  // A storage read that fails reads as chat: the preview does not depend on it.
  const surfaceNow = async (): Promise<Surface> => {
    try {
      return parseSurface(await orca.storage.get(SURFACE_KEY)) ?? DEFAULT_SURFACE
    } catch (e) {
      orca.log(`surface: could not read the remembered pick: ${(e as Error)?.message ?? e}`)
      return DEFAULT_SURFACE
    }
  }
  const chatsNow = async (): Promise<CliAgent[]> =>
    parseAgentList(await orcaRun(['agent', 'list', '--json'], ORCA_TIMEOUTS.listMs))

  async function sendable(id: unknown, b: unknown): Promise<{ card: Card; prompt: string }> {
    const board = trusted(b)
    if (typeof id !== 'string' || !ID.test(id)) throw new Error(`Invalid card id: ${id}`)
    if (board.kind !== 'kanban')
      throw new Error('Only a kanban board card goes to an agent: the prompt names the kanban CLI')
    const card = await showOf(board, id)
    if (card.id !== id) throw new Error(`No card ${id}`)
    // A store other than the CLI's default goes into the prompt, so the agent reads the same board.
    const store = home()
    return {
      card,
      prompt: buildPrompt(
        id,
        board.name,
        shownPath(agentCli()),
        store === defaultStore({}) ? undefined : store,
      ),
    }
  }

  /** The targets in the workspace focused now, a local one: read from Orca on every call. Chats come
   * with the same grants as terminal agents; `chatError` says why none could be read. `agents` and
   * `chats` are the rows they came from. */
  async function targets(): Promise<{
    targets: SendTarget[]
    workspace: string | null
    chatError: string | null
    agents: Running[]
    chats: CliAgent[]
  }> {
    const none = { targets: [], workspace: null, chatError: null, agents: [], chats: [] }
    const launch = granted('agent:launch')
    const running = granted('agent:read', 'terminal:send')
    const ctx = await orca.host.call('workspace.readContext')
    if (!ctx?.workspaceId || (!launch && !running)) return none
    const { workspaces } = await orca.host.call('workspace.list')
    const w = workspaces.find((x) => x.id === ctx.workspaceId && isLocal(x))
    if (!w) return none
    const ws: Ws = { id: w.id, name: w.name, path: w.path }
    let agents: Running[] = []
    let chats: CliAgent[] = []
    let chatError: string | null = null
    if (running) {
      try {
        chats = await chatsNow()
      } catch (raw) {
        const e = raw as Failure
        chatError = String(e?.message ?? e)
        orca.log(`chats: ${chatError}`)
      }
      // The terminal agents are listed after the chats, which may take seconds: their states are
      // the last read before a send types into one.
      try {
        agents = (await orca.host.call('agents.list', { workspaceId: ws.id })).agents.map((a) => ({
          ws,
          ...a,
        }))
      } catch (raw) {
        const e = raw as Failure
        orca.log(`agents.list for ${ws.id}: ${e.message}`)
      }
    }
    return {
      targets: targetsIn(ws, agents, launch, chats),
      workspace: wsLabel(ws),
      chatError,
      agents,
      chats,
    }
  }

  orca.panels.handle('kanban.sendPreview', async ({ id, board: b }) => {
    const { prompt } = await sendable(id, b)
    return {
      prompt,
      targets: (await targets()).targets,
      surface: await surfaceNow(),
      canChat: !!orcaBin(),
    }
  })

  orca.panels.handle('kanban.setSurface', async ({ surface }) => {
    const s = parseSurface(surface)
    if (!s) throw new Error('surface must be chat or terminal')
    await orca.storage.set(SURFACE_KEY, s)
    return { surface: s }
  })

  orca.panels.handle('kanban.send', async ({ id, board: b, target, prompt: seen, surface: sf }) => {
    const { card, prompt } = await sendable(id, b)
    if (seen !== prompt)
      throw new Error('The card changed since the preview: look at the prompt again before sending')
    const choice = target as SendChoice | undefined
    const key =
      choice?.kind === 'chat'
        ? `chat:${choice.sessionId}`
        : choice?.kind === 'agent'
          ? `agent:${choice.terminalId}`
          : choice?.kind === 'new'
            ? `new:${choice.workspaceId}`
            : ''
    const now = await targets()
    const t = now.targets.find((x) => x.key === key)
    if (!t) {
      const where = now.workspace ? `in ${now.workspace}` : 'in the focused workspace'
      const why =
        choice?.kind === 'chat'
          ? now.chatError
            ? `The chats ${where} could not be read: ${now.chatError}.`
            : `That chat is not one ${where} that is idle or working now.`
          : choice?.kind === 'agent'
            ? `That session is not an agent waiting at its prompt ${where} now.`
            : choice?.kind === 'new'
              ? `That workspace is not the one in focus in Orca now.`
              : `That target is not one Orca lists ${where}.`
      throw new Error(`${why} Nothing was sent: pick again from the refreshed list.`)
    }
    const surface = parseSurface(sf)
    if (t.kind === 'new' && !surface)
      throw new Error(
        'Say whether the new agent starts as a chat or in a terminal. Nothing was sent.',
      )
    if (t.kind === 'new' && surface === 'chat' && !orcaBin())
      throw new Error(
        `Orca's command-line tool was not found, so a chat cannot start here. Nothing was sent: pick Terminal under Open in.`,
      )
    // One send per target at a time, and a pause after each: a double press or a second page sends nothing.
    if ((busyUntil.get(t.key) ?? 0) > SEND_COOLDOWN.now())
      throw new Error(
        `A card just went to ${t.label} in ${t.workspace}. Nothing was sent: wait a few seconds and try again.`,
      )
    busyUntil.set(t.key, Infinity)
    let terminalId: string | null
    let started: Started | undefined
    // The new agent whose tab takes the card's name: a chat's session id, or a terminal's handle.
    let named: { chat?: string | null; terminal?: string | null } | null = null
    // The session the prompt went to, as far as Orca named it.
    let link: Link
    let cardError: string | null
    try {
      try {
        if (t.kind === 'chat') {
          const out = await orcaRun(
            ['agent', 'send', '--id', `orca_session_id:${t.sessionId}`, '--text', prompt, '--json'],
            ORCA_TIMEOUTS.sendMs,
          )
          let answer: { ok?: boolean; error?: unknown } | null = null
          try {
            answer = JSON.parse(out)
          } catch {}
          if (!answer || answer.ok === false)
            throw new Error(
              `${t.label} in ${t.workspace} did not take the prompt${cliError(answer) ? `: ${cliError(answer)}` : ''}`,
            )
          terminalId = null
          const row = now.chats.find((a) => a.orcaSessionId === t.sessionId)
          link = { chat: t.sessionId, workspace: t.workspaceId, agent: row?.agent }
        } else if (t.kind === 'agent') {
          const { accepted } = await orca.host.call('terminal.sendText', {
            terminalId: t.terminalId,
            text: prompt,
            enter: true,
          })
          if (!accepted) throw new Error(`${t.label} in ${t.workspace} did not take the prompt`)
          terminalId = t.terminalId
          const row = now.agents.find((a) => a.terminalId === t.terminalId)
          link = {
            terminal: t.terminalId,
            workspace: t.workspaceId,
            resume: row?.sessionId,
            agent: row?.agent,
          }
        } else if (surface === 'chat') {
          // The terminal handle of a fallback is Orca's CLI handle, not a host terminal id: no Show.
          const launched = parseLaunch(
            await orcaRun(chatLaunchArgs(t.workspaceId, prompt), ORCA_TIMEOUTS.launchMs),
          )
          started = launched.started
          terminalId = null
          named = launched
          link = {
            chat: launched.chat,
            terminal: launched.terminal,
            workspace: t.workspaceId,
            agent: NEW_AGENT.id,
          }
        } else {
          terminalId = (
            await orca.host.call('agent.launch', {
              workspaceId: t.workspaceId,
              agent: NEW_AGENT.id,
              prompt,
            })
          ).terminalId
          // The host answers when the terminal exists; Orca types the prompt later, and never confirms it.
          started = { surface: 'terminal', why: null, delivery: 'pending', warning: null }
          link = { terminal: terminalId, workspace: t.workspaceId, agent: NEW_AGENT.id }
          named = { terminal: terminalId }
        }
      } catch (raw) {
        const e = raw as Failure
        if (t.kind === 'new' && e?.orcaCode === 'agent_launch_surface_unavailable') {
          // Orca's own reason, unless it is only the code again.
          const reason = (e.orcaReason ?? '').trim().replace(/\.$/, '')
          throw new Error(
            `Orca cannot open ${NEW_AGENT.name} as a chat here${reason && !/^[a-z_]+$/.test(reason) ? `: ${reason}` : ''}. Nothing was sent: pick Terminal under Open in.`,
            { cause: raw },
          )
        }
        // A call that timed out after it started may have gone through: say so, never "not sent".
        if (e?.timedOut || e?.code === 'timeout') {
          orca.log(`send of ${card.id} to ${t.label} timed out: ${e.message}`)
          throw new Error(
            `${t.label} in ${t.workspace} did not answer in time: the card may have been sent. Look there before sending it again.`,
            { cause: raw },
          )
        }
        // A launch whose outcome Orca could not establish (an operation id, an agent that may already
        // be running, an answer that cannot be read, a process that ended with no readable error)
        // may have started the agent: say so, and never retry. A spawn error, or an error code Orca
        // raises before it starts anything, is a plain failure.
        if (
          t.kind === 'new' &&
          surface === 'chat' &&
          (e?.unknownOutcome ||
            e?.orcaCode === 'agent_session_operation_unknown' ||
            e?.operationId ||
            (e?.exited && !e.orcaCode))
        ) {
          orca.log(`send of ${card.id} to ${t.label}: launch outcome unknown: ${e.message}`)
          throw new Error(
            `Orca could not tell whether ${t.label} in ${t.workspace} started: the card may have been sent. Look there before sending it again.`,
            { cause: raw },
          )
        }
        throw e
      }
      if (terminalId) sentTo.add(terminalId)
      orca.log(`sent ${card.id} to ${t.label} in ${t.workspace}`)
      // The card moves to progress only when the prompt is known to be going: a send Orca accepted,
      // or a host launch that types it once the agent is ready. Either way the session is recorded.
      const going = !started || started.delivery === 'delivered' || started.delivery === 'pending'
      cardError = await recordSession(b, card.id, link, going, 'Sent')
    } finally {
      // The gate stays shut for the cooldown whatever happened, a timeout included.
      busyUntil.set(t.key, SEND_COOLDOWN.now() + SEND_COOLDOWN.ms)
    }
    // Best effort, and not awaited: a slow rename never holds up the answer, and nameTab never throws.
    if (named) {
      const renaming = nameTab(card, named)
      RENAMES.add(renaming)
      void renaming.finally(() => RENAMES.delete(renaming))
    }
    return {
      target: t,
      terminalId,
      ...(started ? { started } : {}),
      ...(cardError ? { cardError } : {}),
    }
  })

  /** Names a new agent's tab after `card` (`<id> <title>`, in place of the start of the prompt that
   * Orca names it after) through Orca's CLI: a chat by its session id, a terminal by its handle.
   * Never throws: a rename that fails, or one skipped because Orca's CLI is missing or the launch
   * named no session, goes to the log with the card's id. */
  async function nameTab(
    card: Card,
    session: { chat?: string | null; terminal?: string | null },
  ): Promise<void> {
    try {
      if (!orcaBin()) {
        orca.log(`tab of ${card.id} not named: Orca's command-line tool was not found`)
        return
      }
      const args = tabRenameArgs(
        session,
        tabName(card.id, typeof card.title === 'string' ? card.title : ''),
      )
      if (!args) {
        orca.log(`tab of ${card.id} not named: Orca's launch named no session`)
        return
      }
      const out = await orcaRun(args, ORCA_TIMEOUTS.renameMs)
      let answer: { ok?: boolean; error?: unknown } | null = null
      try {
        answer = JSON.parse(out)
      } catch {}
      if (!answer || answer.ok === false)
        throw new Error(
          `orca ${args[0]} rename refused: ${cliError(answer) ?? 'no readable answer'}`,
        )
    } catch (e) {
      orca.log(`tab of ${card.id} not named: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  /** Records a session on the card (a send's, or a resumed one's new terminal), and with `progress`
   * moves the card to progress, in one CLI write; answers why it failed, or null. What `done` names
   * (`Sent`, `Resumed`) has happened whatever this answers. */
  async function recordSession(
    b: unknown,
    id: string,
    link: Link,
    progress: boolean,
    done: string,
  ): Promise<string | null> {
    const args = sessionArgs(id, link, progress)
    if (!args) return null
    try {
      const board = trusted(b)
      await boardRaw(board.file, args)
      orca.panels.post('kanban.changed', { mtime: mtimeOf(board), board: board.file })
      return null
    } catch (raw) {
      const message = String((raw as Failure)?.message ?? raw)
      orca.log(`${done.toLowerCase()} ${id}, but the card was not updated: ${message}`)
      return `${done}, but the card could not be updated: ${message}`
    }
  }

  /** Card `id` of kanban board `b`, read by the worker, for a request about its sessions. */
  async function sessionCard(b: unknown, id: unknown): Promise<Card> {
    const board = trusted(b)
    if (board.kind !== 'kanban') throw new Error('Only a kanban board card records sessions')
    if (typeof id !== 'string' || !ID.test(id)) throw new Error(`Invalid card id: ${id}`)
    return showOf(board, id)
  }

  // Show: a terminal this worker sent a card to, or one recorded on the card the page names.
  orca.panels.handle('kanban.showAgent', async ({ terminalId, board: b, id }) => {
    if (typeof terminalId !== 'string' || !terminalId)
      throw new Error('Only an agent a card was sent to opens from here')
    if (b !== undefined || id !== undefined) {
      const card = await sessionCard(b, id)
      if (!card.sessions?.some((s) => s.kind === 'terminal' && s.terminal === terminalId))
        throw new Error(`That terminal is not one of the sessions recorded on ${card.id}`)
    } else if (!sentTo.has(terminalId))
      throw new Error('Only an agent a card was sent to opens from here')
    return { focused: (await orca.host.call('terminal.focus', { terminalId })).focused }
  })

  // The live state of every session on a board's cards: one `orca agent list --json` run for the
  // chats (and the terminal agents' panes and last replies), `workspace.list` for the names, and
  // host `agents.list` once for each workspace a terminal session names and each worktree of a
  // listed chat whose session names its conversation (the conversation each chat runs now).
  orca.panels.handle('kanban.sessions', async ({ board: b }): Promise<LiveSessions> => {
    const board = trusted(b)
    if (board.kind !== 'kanban') return { sessions: {}, workspaces: {} }
    const sessions = (await listOf(board)).cards.flatMap((c) => c.sessions ?? [])
    if (!sessions.length) return { sessions: {}, workspaces: {} }
    const failed = (what: string) => (raw: unknown) => {
      orca.log(`sessions: ${what}: ${(raw as Failure)?.message ?? raw}`)
      return null
    }
    // Without agent:read nothing is read of Orca's agents: every session is unknown. The workspace
    // list still names their workspaces.
    const read = granted('agent:read')
    const [chats, listed] = await Promise.all([
      read && sessions.some((s) => s.kind === 'chat' || s.pane)
        ? chatsNow().catch(failed('orca agent list'))
        : Promise.resolve(null),
      orca.host.call('workspace.list').catch(failed('workspace.list')),
    ])
    const workspaces: Ws[] | null =
      listed?.workspaces.map((w) => ({ id: w.id, name: w.name, path: w.path })) ?? null
    const ids = new Set(
      sessions
        .map((s) => (s.kind === 'terminal' ? listIdOf(s, workspaces) : chatListIdOf(s, chats)))
        .filter((id): id is string => !!id),
    )
    const agents = new Map<string, HostAgent[] | null>()
    if (read)
      await Promise.all(
        [...ids].map(async (workspaceId) =>
          agents.set(
            workspaceId,
            await orca.host
              .call('agents.list', { workspaceId })
              .then((r) => r.agents)
              .catch(failed(`agents.list for ${workspaceId}`)),
          ),
        ),
      )
    return liveOf(sessions, { workspaces, complete: read && !listed?.truncated, chats, agents })
  })

  // Resume: a closed terminal session recorded on the card, by its agent session id, in its own
  // workspace. The new terminal is recorded on the same entry; nothing else on the card changes.
  orca.panels.handle('kanban.resume', async ({ id, board: b, resume }) => {
    const card = await sessionCard(b, id)
    const s =
      typeof resume === 'string' && resume
        ? card.sessions?.find((x) => x.kind === 'terminal' && x.resume === resume)
        : undefined
    if (!s) throw new Error(`That session is not a terminal session recorded on ${card.id}`)
    if (!resumable(s.agent))
      throw new Error(
        `Orca cannot resume ${s.agent ? `${s.agent} sessions` : 'a session of an agent the card does not name'}`,
      )
    const workspaceId = s.workspace ?? s.worktree
    if (!workspaceId) throw new Error('The card does not say which workspace that session ran in')
    const { terminalId, started } = await orca.host.call('agent.resume', {
      workspaceId,
      agent: s.agent,
      sessionId: s.resume!,
    })
    orca.log(
      `resumed a session of ${card.id} in ${workspaceId}${started ? '' : ' (already running)'}`,
    )
    const cardError = await recordSession(
      b,
      card.id,
      { terminal: terminalId, resume: s.resume },
      false,
      'Resumed',
    )
    return { terminalId, started, ...(cardError ? { cardError } : {}) }
  })

  orca.panels.handle('kanban.agents', () => agents())
  // Turning on writes the skill, then stores `on`, so a failed write leaves the person unasked. Turning
  // off stores `off` and deletes only Agent Kanban's skill folder (when something else stands at the
  // path there is nothing of ours to delete); a start never writes under the skills folder after that.
  orca.panels.handle('kanban.setAgents', async ({ on }) => {
    await agentsReady
    if (on !== true && on !== false) throw new Error('on must be true or false')
    const problem = blocked()
    if (on) {
      if (problem) throw new Error(`Agent Kanban leaves the skill alone: ${problem}`)
      installAgents()
      await orca.storage.set(AGENTS_KEY, 'on')
    } else {
      await orca.storage.set(AGENTS_KEY, 'off')
      if (!problem) {
        removeSkill(skills!)
        orca.log('agent skill: removed')
      }
    }
    const state = await agents()
    orca.panels.post('kanban.agents.changed', state)
    return state
  })
}
