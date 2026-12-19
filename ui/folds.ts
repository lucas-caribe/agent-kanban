// Folded groups (sidebar) and columns (tab), kept in the plugin's storage per surface and per
// board, so each board opens the way it was left. Everything starts unfolded, except the sidebar's
// All tab, whose folds (`createAllFolds`) are never stored: each visit starts with every group
// folded, and a search shows the groups unfolded.
import { collapsedOf, isCollapsed, toggleCollapsed, type Collapsed, type Status } from './model'

/** The part of `orca.storage` this needs. */
export type Storage = {
  get(key: string): Promise<unknown>
  set(key: string, value: Collapsed): Promise<unknown>
}

export function createFolds(storage: Storage, surface: 'sidebar' | 'tab') {
  const key = `${surface}.collapsed`
  let map: Collapsed = {}
  return {
    key,
    /** Reads what storage holds; anything unreadable counts as nothing folded. */
    async load(): Promise<void> {
      try {
        const v = await storage.get(key)
        map = isCollapsed(v) ? v : {}
      } catch {
        map = {}
      }
    },
    of: (board: string | null | undefined): Set<Status> => collapsedOf(map, board),
    toggle(board: string, status: Status): void {
      map = toggleCollapsed(map, board, status)
      storage.set(key, map).catch(() => {})
    },
  }
}

/**
 * The sidebar's All tab: every group starts folded on each visit, and what the person folds or
 * unfolds holds only until `reset` (leaving the tab, another board). While a search is typed the
 * groups start unfolded, and the person's toggles hold until the search is cleared. Nothing is
 * stored and the other tabs' folds are not touched.
 */
export function createAllFolds(statuses: readonly Status[]) {
  /** The statuses the person unfolded during this visit. */
  let unfolded = new Set<Status>()
  /** The statuses the person folded during the search that is typed. */
  let foldedInSearch = new Set<Status>()
  return {
    /** Starts a new visit: every group folded again. */
    reset(): void {
      unfolded = new Set()
      foldedInSearch = new Set()
    },
    /** The folded statuses, for whether a search is typed. A cleared search forgets its toggles. */
    folded(searching: boolean): Set<Status> {
      if (searching) return new Set(foldedInSearch)
      foldedInSearch = new Set()
      return new Set(statuses.filter((s) => !unfolded.has(s)))
    },
    toggle(status: Status, searching: boolean): void {
      const set = searching ? foldedInSearch : unfolded
      if (!set.delete(status)) set.add(status)
    },
  }
}
