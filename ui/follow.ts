// The project both surfaces show, one pick shared by the panel and the tab. The panel follows the
// focused workspace: when the workspace changes, it picks the project the workspace's folder, repo or
// repo family names (ui/model.ts projectForWorkspace), or none, and a pick by hand holds until the
// workspace changes again. The tab never follows focus by itself: it shows what the panel or a pick
// by hand on either surface saved.
import {
  NO_TALLY,
  projectForWorkspace,
  projectsOf,
  type Card,
  type FollowSignal,
  type Tally,
} from './model'

/** The explicit "All projects" pick. */
export const ALL = '*'

/** A pick and the workspace it was set for. `project` is a project, `ALL`, or '' when the workspace
 * picked none (`repo` and `tied` say why); `by` names the signal that picked it. `root` is null
 * until the panel sets it. */
export type Follow = {
  root: string | null
  project: string
  repo: string | null
  tied: string[]
  by?: FollowSignal | null
}

const isText = (v: unknown): v is string => typeof v === 'string'
export const isFollow = (v: unknown): v is Follow => {
  const f = v as Follow
  return (
    !!f &&
    typeof f === 'object' &&
    (isText(f.root) || f.root === null) &&
    isText(f.project) &&
    (isText(f.repo) || f.repo === null) &&
    Array.isArray(f.tied) &&
    f.tied.every(isText)
  )
}

/** What a loaded answer says about focus: the focused workspace's root, repo and first folder below
 * the board's root, the active cards and the archive's tally, and whether the workspace has a board. */
export type Seen = {
  root: string | null
  repo: string | null
  folder?: string | null
  cards: readonly Card[]
  tally?: Tally
  board: boolean
}

/** `initial`: the pick kept from the last time the page was open. */
export function createPick(
  surface: 'sidebar' | 'tab',
  initial: Follow = { root: null, project: '', repo: null, tied: [] },
) {
  let pick: Follow = { ...initial }
  /** The workspace root the panel last set its pick for; undefined until the first answer. */
  let followed: string | null | undefined
  return {
    get value(): Follow {
      return pick
    },
    /** After each answer: on the panel, a workspace other than the last one picks again. Answers
     * whether the pick changed (and should be saved). The panel that opens again on the workspace
     * its kept pick was set for keeps it. */
    seen(s: Seen): boolean {
      if (surface !== 'sidebar') return false
      if (followed === undefined && s.root !== null && pick.root === s.root) {
        followed = s.root
        return false
      }
      if (s.root === followed) return false
      followed = s.root
      const tally = s.tally ?? NO_TALLY
      const several = s.board && projectsOf(s.cards, tally).length > 1
      const found = several
        ? projectForWorkspace(s.cards, { folder: s.folder ?? null, repo: s.repo }, tally)
        : { project: null, tied: [], by: null }
      pick = {
        root: s.root,
        project: several ? (found.project ?? '') : ALL,
        repo: s.repo,
        tied: found.tied,
        by: found.by,
      }
      return true
    },
    /** A pick by hand ('' is "All projects"): it holds until the focused workspace changes. */
    choose(value: string): void {
      pick = { ...pick, project: value || ALL, tied: [] }
    },
    /** The other surface, or another page, saved a pick. */
    replace(next: Follow): void {
      pick = { ...next }
    },
    /** The project in view: the pick while the board (these cards and the archive's tally) has it;
     * else every project. */
    project(cards: readonly Card[] | null, tally: Tally = NO_TALLY): string {
      if (pick.project === ALL) return ''
      return cards && projectsOf(cards, tally).includes(pick.project) ? pick.project : ''
    },
    /** The panel waits for a pick: its workspace's repo picked no project of a board with several. */
    waiting(cards: readonly Card[] | null, board: boolean, tally: Tally = NO_TALLY): boolean {
      return (
        surface === 'sidebar' &&
        board &&
        pick.project === '' &&
        projectsOf(cards ?? [], tally).length > 1
      )
    },
  }
}
