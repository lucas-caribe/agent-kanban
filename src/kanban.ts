// A kanban board's list (`kanban list --json`) as the pages read it: the cards, the phases of each
// project that has them, and what the board keeps about its archive.
import type { ArchiveSummary, Card, Phase, ProjectPhases } from './protocol'
import { withRev } from './rev'

/** What `kanban list --json` prints; `projects` only on a board where a project has phases. */
export interface KanbanJson {
  updated?: string | null
  /** Whether sizes are on for every board of the store. */
  sizes?: unknown
  cards: Card[]
  projects?: Record<string, { phases?: unknown; current?: unknown }>
  archive?: { counts?: unknown; repos?: unknown }
}

const count = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0

/** The archive's counts and repos, keeping only well-formed rows and numbers. */
export function mapSummary(json: KanbanJson['archive']): Omit<ArchiveSummary, 'stamp'> {
  const counts = (Array.isArray(json?.counts) ? json.counts : []).filter(
    (r): r is ArchiveSummary['counts'][number] =>
      Array.isArray(r) &&
      r.length === 4 &&
      typeof r[0] === 'string' &&
      (r[1] === null || Number.isInteger(r[1])) &&
      count(r[2]) &&
      count(r[3]),
  )
  const given = json?.repos && typeof json.repos === 'object' ? json.repos : {}
  const repos: [string, Record<string, number>][] = []
  for (const [project, named] of Object.entries(given)) {
    if (!named || typeof named !== 'object') continue
    const kept = Object.entries(named).filter((e): e is [string, number] => count(e[1]))
    if (kept.length) repos.push([project, Object.fromEntries(kept)])
  }
  // fromEntries defines own keys, so a name like __proto__ stays a key and never sets the prototype.
  return { counts, repos: Object.fromEntries(repos) }
}

const isPhase = (p: unknown): p is Phase =>
  !!p &&
  typeof p === 'object' &&
  Number.isInteger((p as Phase).n) &&
  typeof (p as Phase).name === 'string'

/** The cards with `phase` kept only as a whole number, and each project's well-formed phases; a
 * current phase the project does not have reads as none. A board without phases maps to no `projects`. */
export function mapKanban(json: KanbanJson): {
  updated: string
  cards: Card[]
  projects?: Record<string, ProjectPhases>
  sizes?: true
  archive: Omit<ArchiveSummary, 'stamp'>
} {
  const cards = json.cards.map((c): Card => {
    if (c.phase === undefined || Number.isInteger(c.phase)) return withRev(c)
    const { phase: _phase, ...rest } = c
    return withRev(rest)
  })
  const entries: [string, ProjectPhases][] = []
  for (const [name, p] of Object.entries(json.projects ?? {})) {
    const phases = Array.isArray(p?.phases)
      ? p.phases.filter(isPhase).map((x) => ({ n: x.n, name: x.name }))
      : []
    if (!phases.length) continue
    const current = phases.some((x) => x.n === p.current) ? (p.current as number) : null
    entries.push([name, { phases, current }])
  }
  // fromEntries defines own keys, so a project named __proto__ stays a key and never sets the prototype.
  const projects: Record<string, ProjectPhases> = Object.fromEntries(entries)
  const updated = String(json.updated ?? '')
  const archive = mapSummary(json.archive)
  // Only an explicit true turns sizes on, as in the CLI; off, the answer is as before sizes.
  const sizes = json.sizes === true ? { sizes: true as const } : {}
  return Object.keys(projects).length
    ? { updated, cards, projects, archive, ...sizes }
    : { updated, cards, archive, ...sizes }
}
