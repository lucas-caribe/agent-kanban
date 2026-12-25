// What both surfaces compute from the cards: filters, tabs, groups, the done cap, dependencies and
// progress. Pure functions, so the tests run them in Node.
import type { ArchiveSummary, Card, CardSize, Phase, ProjectPhases, Status } from '../src/protocol'
import { refView } from './ref'

export type { Card, CardSize, Note, Phase, ProjectPhases, Status } from '../src/protocol'

/** The most characters the send dialog's "Add to the prompt" field takes. The worker refuses more
 * (`EXTRA_MAX` in src/send.ts); a test keeps the two equal. */
export const SEND_EXTRA_MAX = 2000

/** Board order: the kanban's columns, then archived. */
export const STATUSES: Status[] = ['pending', 'progress', 'review', 'blocked', 'done', 'archived']
export const COLUMNS: Status[] = ['pending', 'progress', 'review', 'blocked', 'done']

/** A card's sizes, smallest first (the CLI's SIZES, and the worker's). */
export const SIZES: CardSize[] = ['XS', 'S', 'M', 'L', 'XL']

export const STATUS_LABEL: Record<Status, string> = {
  pending: 'Pending',
  progress: 'In progress',
  review: 'In review',
  blocked: 'Blocked',
  done: 'Done',
  archived: 'Archived',
}

/** Short names for the detail's status control, where six choices share a narrow row. */
export const STATUS_SHORT: Record<Status, string> = {
  pending: 'Pending',
  progress: 'Progress',
  review: 'Review',
  blocked: 'Blocked',
  done: 'Done',
  archived: 'Archived',
}

/** Done and archived are long; a group or column shows this many until "show all". */
export const DONE_LIMIT = 20

export type Tab = 'active' | 'next' | 'done' | 'all'
export const TABS: { id: Tab; label: string; statuses: Status[] }[] = [
  { id: 'active', label: 'Active', statuses: ['progress', 'review', 'blocked'] },
  { id: 'next', label: 'Next', statuses: ['pending'] },
  { id: 'done', label: 'Done', statuses: ['done'] },
  { id: 'all', label: 'All', statuses: STATUSES },
]
export const isTab = (value: unknown): value is Tab => TABS.some((t) => t.id === value)

/** The date of a card's newest note, `YYYY-MM-DD HH:MM`, or '' without notes. */
export const lastAt = (c: Card): string => c.notes[c.notes.length - 1]?.at ?? ''

/** Newest last-note date first; cards with equal dates keep the newest file position first. */
export function newest(list: readonly Card[]): Card[] {
  return [...list]
    .reverse()
    .sort((a, b) => (lastAt(a) < lastAt(b) ? 1 : lastAt(a) > lastAt(b) ? -1 : 0))
}

/** What a done or archived group shows: the newest `DONE_LIMIT` by last-note date, or all of them. */
export function capped(
  status: Status,
  list: readonly Card[],
  showAll: boolean,
): { shown: Card[]; hidden: number } {
  if (status !== 'done' && status !== 'archived') return { shown: [...list], hidden: 0 }
  const ordered = newest(list)
  const shown = showAll ? ordered : ordered.slice(0, DONE_LIMIT)
  return { shown, hidden: ordered.length - shown.length }
}

export const byId = (all: readonly Card[], id: string): Card | undefined =>
  all.find((c) => c.id === id)

/** Dependencies not done yet, as the CLI tells (`unmet`), else as `all` shows them; an id the
 * board does not know counts as not done. */
export const unmetDeps = (all: readonly Card[], c: Card): string[] =>
  c.unmet ?? c.deps.filter((d) => byId(all, d)?.status !== 'done')

/** Whether a card's dependencies that are not done are all in review, and there is at least one. */
export function depsInReview(all: readonly Card[], c: Card): boolean {
  const open = unmetDeps(all, c)
  return open.length > 0 && open.every((d) => byId(all, d)?.status === 'review')
}

/** Whether a card can be started: every dependency done or in review. */
export const depsReady = (all: readonly Card[], c: Card): boolean =>
  unmetDeps(all, c).length === 0 || depsInReview(all, c)

/** What the board keeps about its archive, without the stamp: the done and archived cards counted by
 * project and phase, and the repos they name (see `ArchiveSummary`). Whatever counts every card (the
 * progress bars, the phase steps, the project menu and follow) takes the active cards and this. */
export type Tally = Omit<ArchiveSummary, 'stamp'>
export type TallyRow = Tally['counts'][number]
export const NO_TALLY: Tally = { counts: [], repos: {} }

/** The rows of `project`, or of every project for ''. */
export const rowsIn = (rows: readonly TallyRow[], project: string): TallyRow[] =>
  rows.filter((r) => !project || r[0] === project)

/** Whether a card's id, title, ref (as stored or as its label shows it), repo, model or project
 * holds the query. */
export function matches(c: Card, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [c.id, c.title, c.ref, ticketOf(c), c.repo, c.model, c.project].some((v) =>
    v?.toLowerCase().includes(q),
  )
}

/** The list's order: a field and its direction. `desc` puts the highest id, the largest size or
 * the newest note first. */
export type SortField = 'id' | 'size' | 'activity'
export type Sort = { by: SortField; desc: boolean }
export const SORT_FIELDS: { id: SortField; label: string }[] = [
  { id: 'id', label: 'ID' },
  { id: 'size', label: 'Size' },
  { id: 'activity', label: 'Activity' },
]
/** The fields on offer: Size only while sizes are on. */
export const sortFieldsFor = (sizes: boolean): typeof SORT_FIELDS =>
  SORT_FIELDS.filter((f) => sizes || f.id !== 'size')
/** A field in its natural order: ID ascending, smallest first, newest first. */
export const naturalSort = (by: SortField): Sort => ({ by, desc: by === 'activity' })
export const DEFAULT_SORT: Sort = naturalSort('id')
export const isDefaultSort = (s: Sort): boolean => s.by === 'id' && !s.desc
export const flipSort = (s: Sort): Sort => ({ by: s.by, desc: !s.desc })

/** A sort as storage keeps it, `size asc`; `parseSort` reads it back, null for any other value. */
export const sortValue = (s: Sort): string => `${s.by} ${s.desc ? 'desc' : 'asc'}`
export function parseSort(v: unknown): Sort | null {
  const m = typeof v === 'string' ? /^(id|size|activity) (asc|desc)$/.exec(v) : null
  return m ? { by: m[1] as SortField, desc: m[2] === 'desc' } : null
}

/** What the list keeps: the sizes checked ('' is No size), the models checked ('' is No model), the
 * tickets picked (see `ticketOf`), and only the cards ready to start. An empty list keeps every card. */
export type Filters = {
  sizes: (CardSize | '')[]
  who: string[]
  tickets: string[]
  ready: boolean
}
export const NO_FILTERS: Filters = { sizes: [], who: [], tickets: [], ready: false }

/** A card's ticket: its ref's label as the card shows it, so a URL and a key for one ticket are the
 * same; null without a ref. */
export const ticketOf = (c: Card): string | null => (c.ref ? refView(c.ref).label : null)

/** The sort in force: a size sort stays remembered while sizes are off, and the list goes by id. */
export const sortInForce = (sort: Sort, sizes: boolean): Sort =>
  !sizes && sort.by === 'size' ? DEFAULT_SORT : sort

/** The filters in force: while sizes are off a size filter is ignored. */
export const filtersInForce = (f: Filters, sizes: boolean): Filters =>
  sizes ? f : { ...f, sizes: [] }

export const isFiltering = (f: Filters): boolean =>
  f.sizes.length > 0 || f.who.length > 0 || f.tickets.length > 0 || f.ready

/** The cards of `list` the filters keep; `all` tells which dependencies are done or in review. */
export function filterCards(all: readonly Card[], list: readonly Card[], f: Filters): Card[] {
  if (!isFiltering(f)) return [...list]
  return list.filter(
    (c) =>
      (!f.sizes.length || f.sizes.includes(c.size && SIZES.includes(c.size) ? c.size : '')) &&
      (!f.who.length || f.who.includes(c.model ?? '')) &&
      (!f.tickets.length || f.tickets.includes(ticketOf(c) ?? '')) &&
      (!f.ready || depsReady(all, c)),
  )
}

/** An id's project part and number: `bac-86` is `bac` and 86; an id without a number has NaN. */
function idParts(id: string): [string, number] {
  const m = /^(.*)-(\d+)$/.exec(id)
  return m ? [m[1], Number(m[2])] : [id, Number.NaN]
}

/** By project, then card number: bac-86, bac-88, red-18, tct-1, vv-40. */
export function byIdOrder(a: Card, b: Card): number {
  const [pa, na] = idParts(a.id)
  const [pb, nb] = idParts(b.id)
  if (pa !== pb) return pa < pb ? -1 : 1
  if (na !== nb && !Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** A card's place among the sizes, smallest first; a card without one goes after every size. */
const sizeRank = (c: Card): number => {
  const i = c.size ? SIZES.indexOf(c.size) : -1
  return i < 0 ? SIZES.length : i
}

/** `list` in the order `sort` names. Done and archived cards keep their order: their lists show
 * newest first whatever the sort (see `capped`). Size ties go by id ascending, activity ties by file
 * position, and cards without a size go last both ways. */
export function sortCards(list: readonly Card[], sort: Sort): Card[] {
  const open = list.filter((c) => c.status !== 'done' && c.status !== 'archived')
  const shut = list.filter((c) => c.status === 'done' || c.status === 'archived')
  let sorted: Card[]
  if (sort.by === 'activity') sorted = sort.desc ? newest(open) : newest(open).reverse()
  else if (sort.by === 'id')
    sorted = [...open].sort((a, b) => byIdOrder(a, b) * (sort.desc ? -1 : 1))
  else {
    const dir = sort.desc ? -1 : 1
    sorted = [...open].sort((a, b) => {
      const ra = sizeRank(a)
      const rb = sizeRank(b)
      if (ra !== rb) {
        // Without a size goes last both ways.
        if (ra === SIZES.length || rb === SIZES.length) return ra - rb
        return (ra - rb) * dir
      }
      return byIdOrder(a, b)
    })
  }
  return [...sorted, ...shut]
}

/** The models the Who filter offers: those of `cards` and those already checked, `you` first, then
 * `main`, then the rest alphabetically; '' (No model) last, when a card has none or it is checked. */
export function whoChoices(cards: readonly Card[], checked: readonly string[] = []): string[] {
  const names = new Set([...cards.map((c) => c.model ?? ''), ...checked])
  const rank = (m: string) => (m === 'you' ? 0 : m === 'main' ? 1 : 2)
  const named = [...names]
    .filter(Boolean)
    .sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0))
  return names.has('') ? [...named, ''] : named
}

/** The filters set, by board and project (see `filterScope`). */
export type FilterSets = Record<string, Filters>
export const isFilterSets = (v: unknown): v is FilterSets =>
  !!v &&
  typeof v === 'object' &&
  Object.values(v).every(
    (f) =>
      !!f &&
      [f.sizes, f.who, f.tickets].every(
        (l) => Array.isArray(l) && l.every((x) => typeof x === 'string'),
      ) &&
      typeof f.ready === 'boolean',
  )

/** What a set of filters belongs to: the board and the project in view, `picked` or the board's only
 * one ('' for several). */
export const filterScope = (file: string, projects: readonly string[], picked: string): string =>
  `${file}#${picked || (projects.length === 1 ? projects[0] : '')}`

/** How many tickets the Ticket filter shows before `+N more`. */
export const TICKET_LIMIT = 6
/** The tickets the Ticket filter shows, how many it leaves out while folded, and whether the rest
 * are open in place. */
export type TicketChoices = { shown: string[]; more: number; open: boolean }

/** The tickets the Ticket filter offers: those on the open cards of `cards` (not done or archived),
 * the ones on the most cards first, ties by name. It shows the first few and any picked one, which
 * stays offered without an open card; `open` shows them all. */
export function ticketChoices(
  cards: readonly Card[],
  picked: readonly string[] = [],
  open = false,
): TicketChoices {
  const counts = new Map<string, number>(picked.map((t) => [t, 0]))
  for (const c of cards) {
    const t = c.status === 'done' || c.status === 'archived' ? null : ticketOf(c)
    if (t) counts.set(t, (counts.get(t) ?? 0) + 1)
  }
  const all = [...counts]
    .sort(([a, na], [b, nb]) => nb - na || a.localeCompare(b, 'en', { numeric: true }))
    .map(([t]) => t)
  const first = all.filter((t, i) => i < TICKET_LIMIT || picked.includes(t))
  return { shown: open ? all : first, more: all.length - first.length, open }
}

/** `values` with `value` added, or taken out when it is there. */
export const toggled = <T>(values: readonly T[], value: T): T[] =>
  values.includes(value) ? values.filter((v) => v !== value) : [...values, value]

export const inProject = (cards: readonly Card[], project: string): Card[] =>
  cards.filter((c) => !project || c.project === project)

/** The board's projects: those of `cards` and of the archive's counts. */
export const projectsOf = (cards: readonly Card[], tally: Tally = NO_TALLY): string[] =>
  [...new Set([...cards.map((c) => c.project), ...tally.counts.map((r) => r[0])])].sort()

/** The repos a card names: its `repo` field, comma separated, compared without case. */
export const reposOf = (c: Card): string[] =>
  (c.repo ?? '')
    .split(',')
    .map((r) => r.trim().toLowerCase())
    .filter(Boolean)

/** The project a workspace follows: the one whose cards name `repo` most often. `tied` lists the
 * projects that share the top count when no single one has it; no card naming the repo leaves both
 * empty. Every card counts: the active ones, and the done and archived ones through `tally`. */
export function projectForRepo(
  cards: readonly Card[],
  repo: string | null | undefined,
  tally: Tally = NO_TALLY,
): { project: string | null; tied: string[] } {
  const want = repo?.trim().toLowerCase()
  if (!want) return { project: null, tied: [] }
  const counts = new Map<string, number>()
  for (const c of cards)
    if (reposOf(c).includes(want)) counts.set(c.project, (counts.get(c.project) ?? 0) + 1)
  for (const [p, named] of Object.entries(tally.repos))
    if (Object.hasOwn(named, want)) counts.set(p, (counts.get(p) ?? 0) + named[want])
  const top = Math.max(0, ...counts.values())
  const best = [...counts]
    .filter(([, n]) => n === top && n > 0)
    .map(([p]) => p)
    .sort()
  return best.length === 1 ? { project: best[0], tied: [] } : { project: null, tied: best }
}

/** The family a repo name belongs to: the part before its first dash (`site` of site-backend). */
export const familyOf = (repo: string): string => repo.trim().toLowerCase().split('-')[0]

/** Which signal picked a workspace's project: the folder below the board's root, the repo the
 * workspace belongs to, or that repo's family. */
export type FollowSignal = 'folder' | 'repo' | 'family'

/** The project a focused workspace follows, from these signals, strongest first; the first that
 * names exactly one project picks it:
 * 1. `folder`: the workspace's first folder below the board's root (studio/projects/<pantry>/pantry-workspace)
 *    is the name of a project that has open cards (any status but done and archived);
 * 2. `repo`: the project whose cards name the workspace's repo most often (a tie names none);
 * 3. `family`: the repo's family (`pantry` of pantry-workspace) is a project's name, or the family of
 *    repos that project's cards name (web's site-backend makes site-workspace web's).
 * None of them: the folder's project, even with every card finished; else no pick, with `tied`
 * naming the projects the repo named equally often. */
export function projectForWorkspace(
  cards: readonly Card[],
  ws: { folder: string | null; repo: string | null },
  tally: Tally = NO_TALLY,
): { project: string | null; tied: string[]; by: FollowSignal | null } {
  const projects = projectsOf(cards, tally)
  const folder = ws.folder?.trim().toLowerCase()
  const named = folder ? projects.filter((p) => p.toLowerCase() === folder) : []
  const byFolder = named.length === 1 ? named[0] : null
  const open = (c: Card) => c.project === byFolder && c.status !== 'done' && c.status !== 'archived'
  if (byFolder && cards.some(open)) return { project: byFolder, tied: [], by: 'folder' }
  const byRepo = projectForRepo(cards, ws.repo, tally)
  if (byRepo.project) return { ...byRepo, by: 'repo' }
  const family = ws.repo ? familyOf(ws.repo) : ''
  if (family) {
    const kin = new Set(projects.filter((p) => p.toLowerCase() === family))
    for (const c of cards) if (reposOf(c).some((r) => familyOf(r) === family)) kin.add(c.project)
    for (const [p, named] of Object.entries(tally.repos))
      if (Object.keys(named).some((r) => familyOf(r) === family)) kin.add(p)
    if (kin.size === 1) return { project: [...kin][0], tied: [], by: 'family' }
  }
  if (byFolder) return { project: byFolder, tied: [], by: 'folder' }
  return { project: null, tied: byRepo.tied, by: null }
}

export function countBy(cards: readonly Card[]): Record<Status, number> {
  const n = { pending: 0, progress: 0, review: 0, blocked: 0, done: 0, archived: 0 }
  for (const c of cards) n[c.status]++
  return n
}

/** Progress of the cards in scope, with the archive's `rows` in scope: archived cards are shelved,
 * so they count in neither part. */
export function progress(
  cards: readonly Card[],
  rows: readonly TallyRow[] = [],
): {
  done: number
  total: number
  percent: number
  counts: Record<Status, number>
} {
  const counts = countBy(cards)
  for (const [, , done, archived] of rows) {
    counts.done += done
    counts.archived += archived
  }
  const total = cards.length + rows.reduce((n, r) => n + r[2] + r[3], 0) - counts.archived
  const done = counts.done
  return { done, total, percent: total ? Math.round((done / total) * 100) : 0, counts }
}

/** The status order of the progress bar and its legend: finished work first, waiting work last. */
export const BAR_ORDER: Status[] = ['done', 'review', 'progress', 'blocked', 'pending']

/** One of eight project colours, stable for a name. */
export function projectHue(name: string): number {
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  return h % 8
}

/** A note date as people read it: `Today 15:56`, `Yesterday 09:10`, `Dec 9 15:56`, `Dec 9 2025 15:56`. */
export function friendlyDate(at: string, now = new Date()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}:\d{2}))?/.exec(at)
  if (!m) return at
  const [, y, mo, d, time = ''] = m
  const date = new Date(Number(y), Number(mo) - 1, Number(d))
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const days = Math.round((today.getTime() - date.getTime()) / 86_400_000)
  const month = date.toLocaleString('en-US', { month: 'short' })
  const day =
    days === 0
      ? 'Today'
      : days === 1
        ? 'Yesterday'
        : `${month} ${Number(d)}${date.getFullYear() === now.getFullYear() ? '' : ` ${y}`}`
  return time ? `${day} ${time}` : day
}

/** The tab's columns: the board's own statuses in order, archived only while the toggle shows it. */
export const boardColumns = (statuses: readonly Status[], archived: boolean): Status[] =>
  statuses.filter((s) => s !== 'archived' || archived)

/** The column beside `from`, for Shift+Left and Shift+Right; null at either end or off the board. */
export function neighbour(columns: readonly Status[], from: Status, step: -1 | 1): Status | null {
  const i = columns.indexOf(from)
  return i < 0 ? null : (columns[i + step] ?? null)
}

/** The collapsed groups (sidebar) or columns (tab) of each board, by board file: what storage keeps
 * per surface. */
export type Collapsed = Record<string, Status[]>

export const isCollapsed = (value: unknown): value is Collapsed =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.values(value).every((v) => Array.isArray(v) && v.every((s) => STATUSES.includes(s)))

export const collapsedOf = (map: Collapsed, board: string | null | undefined): Set<Status> =>
  new Set(board ? (map[board] ?? []) : [])

/** `map` with `status` of `board` flipped; a board with nothing collapsed drops out. */
export function toggleCollapsed(map: Collapsed, board: string, status: Status): Collapsed {
  const now = collapsedOf(map, board)
  if (now.has(status)) now.delete(status)
  else now.add(status)
  const next = { ...map }
  if (now.size) next[board] = STATUSES.filter((s) => now.has(s))
  else delete next[board]
  return next
}

/** A phase step's state: every card done or archived, the project's current phase, or not started. */
export type PhaseState = 'done' | 'current' | 'todo'
export interface PhaseStep extends Phase {
  state: PhaseState
  done: number
  total: number
  percent: number
}

export const PHASE_STATE_LABEL: Record<PhaseState, string> = {
  done: 'Done',
  current: 'Current',
  todo: 'Not started',
}

export const inPhase = (cards: readonly Card[], n: number): Card[] =>
  cards.filter((c) => c.phase === n)

/** The archive's rows in phase `n`; rows already placed (see placedRows). */
export const rowsInPhase = (rows: readonly TallyRow[], n: number): TallyRow[] =>
  rows.filter((r) => r[1] === n)

/** The steps of the phase row, in the project's order, from the active `cards` and the archive's
 * `rows`, both placed. The current phase is current even when its cards are all done; any other
 * phase is done once it has cards and each is done or archived. */
export function phaseSteps(
  phases: readonly Phase[],
  current: number | null,
  cards: readonly Card[],
  rows: readonly TallyRow[] = [],
): PhaseStep[] {
  return phases.map((p) => {
    const mine = inPhase(cards, p.n)
    const theirs = rowsInPhase(rows, p.n)
    const { done, total, percent } = progress(mine, theirs)
    const finished =
      mine.length + theirs.length > 0 &&
      mine.every((c) => c.status === 'done' || c.status === 'archived')
    return {
      ...p,
      state: p.n === current ? 'current' : finished ? 'done' : 'todo',
      done,
      total,
      percent,
    }
  })
}

/** What a board shows: one phase (its number) or every phase. */
export type PhaseChoice = number | 'all'

/** The remembered choices, by board file. */
export type PhaseChoices = Record<string, PhaseChoice>

export const isPhaseChoices = (v: unknown): v is PhaseChoices =>
  !!v &&
  typeof v === 'object' &&
  !Array.isArray(v) &&
  Object.values(v).every((x) => x === 'all' || (typeof x === 'number' && Number.isInteger(x)))

/** The phase a board opens on: the current one, else the first; null when the board has no phases. */
export const defaultPhase = (phases: readonly Phase[], current: number | null): number | null =>
  phases.some((p) => p.n === current) ? current : (phases[0]?.n ?? null)

/** The choice in force: the remembered one while the board still has that phase, else the default.
 * Null when no phases are in view (no step row, no filter). */
export function phaseChoice(
  phases: readonly Phase[],
  current: number | null,
  remembered: PhaseChoice | undefined,
): PhaseChoice | null {
  if (!phases.length) return null
  if (remembered === 'all') return 'all'
  if (remembered !== undefined && phases.some((p) => p.n === remembered)) return remembered
  return defaultPhase(phases, current)
}

/** The board name's toggle: from a phase to every phase, from every phase back to the default. */
export const toggleAllPhases = (
  choice: PhaseChoice,
  phases: readonly Phase[],
  current: number | null,
): PhaseChoice => (choice === 'all' ? (defaultPhase(phases, current) ?? 'all') : 'all')

/** The step beside `from` for the arrow keys; stays at either end. */
export function stepBeside(
  phases: readonly Phase[],
  from: number,
  key: 'ArrowLeft' | 'ArrowRight' | 'Home' | 'End',
): number {
  const i = phases.findIndex((p) => p.n === from)
  const to =
    key === 'Home' ? 0 : key === 'End' ? phases.length - 1 : i + (key === 'ArrowLeft' ? -1 : 1)
  return phases[Math.max(0, Math.min(phases.length - 1, to))]?.n ?? from
}

/** The phases on show and the key their choice is remembered under: the phases of the project in
 * view (the picked one, or the board's only project), kept by file and project; with every project of
 * several in view, or a project without phases, there are none. `project` names whose cards the steps
 * count. */
export interface PhasesInView {
  phases: Phase[]
  current: number | null
  key: string
  project: string
}
export function phasesInView(
  board: { projects: Readonly<Record<string, ProjectPhases>> },
  file: string,
  cards: readonly Card[],
  picked: string,
  tally: Tally = NO_TALLY,
): PhasesInView {
  const all = projectsOf(cards, tally)
  const project = picked || (all.length === 1 ? all[0] : '')
  // Own keys only: a project named like an Object.prototype member (constructor) has no phases.
  const own =
    project && Object.hasOwn(board.projects, project) ? board.projects[project] : undefined
  if (!own?.phases.length) return { phases: [], current: null, key: file, project: '' }
  return { phases: [...own.phases], current: own.current, key: `${file}#${project}`, project }
}

/** The phase a card counts in: its own. On a project with phases a card without one counts in
 * the phase the project opens on (the current one, else the first), so no card drops out of view. */
export const phaseOf = (c: Card, v: PhasesInView): number | undefined =>
  c.phase ??
  (v.project && c.project === v.project
    ? (defaultPhase(v.phases, v.current) ?? undefined)
    : undefined)

/** `cards` with each one's phase as it counts (see phaseOf), for the steps' states and counts. */
export const placed = (cards: readonly Card[], v: PhasesInView): Card[] =>
  cards.map((c) => (c.phase != null ? c : { ...c, phase: phaseOf(c, v) }))

/** The archive's rows with each one's phase as it counts, as `placed` does for cards: a row without
 * a phase, of the project in view, counts in the phase that project opens on. */
export const placedRows = (rows: readonly TallyRow[], v: PhasesInView): TallyRow[] =>
  rows.map((r) =>
    r[1] != null || !v.project || r[0] !== v.project
      ? r
      : [r[0], defaultPhase(v.phases, v.current), r[2], r[3]],
  )

/** `choices` with `choice` remembered for `board`. */
export const rememberPhase = (
  choices: PhaseChoices,
  board: string,
  choice: PhaseChoice,
): PhaseChoices => ({ ...choices, [board]: choice })

/** An absolute path: `/...`, or on Windows `C:\...`, `C:/...` or a share's `\\server\...`. */
const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/

/** The root a tab placeholder names (`{ "root": "/abs/path" }`), or undefined for any other text. */
export function rootOfPlaceholder(text: string): string | undefined {
  try {
    const root = JSON.parse(text)?.root
    return typeof root === 'string' && ABSOLUTE.test(root) ? root : undefined
  } catch {
    return undefined
  }
}
