// The page glue both surfaces run: the sidebar list (ui/sidebar.html) and the kanban tab
// (ui/kanban.html). It owns the DOM, the person's choices (project, search, tab) and the
// keyboard; ui/store.ts owns the data and the writes, ui/view.ts the markup.
import {
  boardColumns,
  byId,
  filterCards,
  filtersInForce,
  friendlyDate,
  inProject,
  isFiltering,
  isPhaseChoices,
  isDefaultSort,
  DEFAULT_SORT,
  flipSort,
  naturalSort,
  parseSort,
  sortValue,
  isTab,
  matches,
  NO_FILTERS,
  neighbour,
  phaseChoice,
  phaseOf,
  phaseSteps,
  phasesInView,
  placed,
  placedRows,
  projectsOf,
  rowsIn,
  rememberPhase,
  sortCards,
  sortInForce,
  stepBeside,
  TABS,
  toggleAllPhases,
  toggled,
  whoChoices,
  ticketChoices,
  filterScope,
  isFilterSets,
  type Card,
  type CardSize,
  type Filters,
  type FilterSets,
  type PhaseChoice,
  type PhaseChoices,
  type PhasesInView,
  type Sort,
  type SortField,
  type Status,
  type Tab,
  type TallyRow,
} from './model'
import { copyText } from './clipboard'
import { createAllFolds, createFolds } from './folds'
import { createMenus } from './menu'
import {
  backdropCloses,
  dialogKey,
  dialogReturn,
  DONE_RADIO,
  imageKey,
  modalKey,
  pagingKey,
  returnTo,
  trapTab,
  type DialogKind,
} from './modal'
import { createPick, isFollow, type Follow } from './follow'
import { attachHScroll, attachVScroll } from './scrollcue'
import { externalUrl } from './markdown'
import { createHead } from './head'
import { createImages, imagesOf, stepImage } from './images'
import { createZoom } from './zoom'
import { clearFind, findLabel, findRanges, findStep, paintFind, scrollToRange } from './find'
import { createStore, type Api, type Sent } from './store'
import {
  cardMenuGroups,
  cardSizeFooter,
  chipKeys,
  chipsHtml,
  focusAfterDrop,
  displayActive,
  displayPanelHtml,
  closeDialogHtml,
  columnHtml,
  DESC_FOLD_PX,
  detailHtml,
  detailSkeletonHtml,
  emptyHtml,
  errorHtml,
  setupHtml,
  footFocus,
  footHtml,
  groupHtml,
  ICON,
  imageViewHtml,
  noBoardHtml,
  agentsOffered,
  noBoardSteps,
  noFollowHtml,
  projectMenuGroups,
  sendDialogHtml,
  skillOffDialogHtml,
  sentWarns,
  sendMenuFooter,
  TERMINALS_NOTE,
  sendMenuGroups,
  sizeMenuGroups,
  ALL_PROJECTS,
  phasesHtml,
  titleHtml,
  skeletonHtml,
  summaryHtml,
  tabsHtml,
  type ChipKey,
  type DisplayView,
} from './view'

export type Surface = 'sidebar' | 'tab'

const POLL_MS = 5000
/** How long a plain receipt stays up before it closes itself. */
const RECEIPT_CLOSE_MS = 4000
/** How often the live state of the board's sessions is read while one may be running. */
const LIVE_POLL_MS = 15_000
/** A press on a card that moves less than this many pixels is a click: it opens the card. */
const DRAG_START = 5
/** How near the board's edges a drag scrolls it, and how fast at the very edge, in px per frame. */
const EDGE = 48
const EDGE_SPEED = 16
const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  document.getElementById(id) as T | null
const message = (e: unknown) =>
  e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e)

async function stored<T>(key: string, ok: (v: unknown) => v is T, fallback: T): Promise<T> {
  try {
    const v = await orca.storage.get(key)
    return ok(v) ? v : fallback
  } catch {
    return fallback
  }
}
/** What clearing each filter sets. */
const NO_PICKS: Record<Exclude<ChipKey, 'sort'>, Partial<Filters>> = {
  size: { sizes: [] },
  who: { who: [] },
  ticket: { tickets: [] },
  ready: { ready: false },
}
/** Storage key of the list's sort, one for both surfaces (see `sortValue`). */
const SORT_KEY = 'sort'
const isSortValue = (v: unknown): v is string => parseSort(v) !== null
const save = (
  key: string,
  value: string | boolean | Open | PhaseChoices | FilterSets | Follow | null,
) => {
  orca.storage.set(key, value).catch(() => {})
}
const isBool = (v: unknown): v is boolean => typeof v === 'boolean'
type Open = { board: string; id: string }
/** Storage key of the project pick both surfaces show, and the workspace the panel set it for. */
const FOLLOW_KEY = 'sidebar.project'
const isOpen = (v: unknown): v is Open =>
  !!v && typeof (v as Open).board === 'string' && typeof (v as Open).id === 'string'

/** `bound`: the tab's placeholder names a root, and the tab shows that root's board only. */
export async function startApp(surface: Surface, bound: { root?: string } = {}): Promise<void> {
  const ui = {
    /** The phase each board last showed, by board file and project (see phasesInView). */
    phases: {} as PhaseChoices,
    query: '',
    tab: 'active' as Tab,
    archived: false,
    searchOpen: false,
    showAll: new Set<Status>(),
    listScroll: 0,
    /** The sort, one for every board, and the filters each board and project has (see filterScope),
     * both kept in storage. */
    sort: DEFAULT_SORT as Sort,
    filters: {} as FilterSets,
    /** The sort and filter panel is open. */
    displayOpen: false,
    /** The panel's Ticket field shows every ticket ("+N more" pressed), until the panel closes. */
    allTickets: false,
  }
  // The sidebar's header, or the open card's head, sticks to the top: its height, as --head-h, is the
  // root's scroll padding. The observer follows resizes at the next rendering step; closeCard reads it
  // at once, as the list comes back and a row is scrolled to in the same task. The detail is redrawn,
  // so its head is a new element each time: watchHead observes the current one.
  const { sync: syncHead, watch: watchHead } = createHead({
    list: surface === 'sidebar' ? document.querySelector<HTMLElement>('.list-head') : null,
    card: () => document.querySelector<HTMLElement>('#detail-view .d-head'),
    setHeight: (px) => document.documentElement.style.setProperty('--head-h', `${px}px`),
    Observer: ResizeObserver,
  })
  watchHead()
  const folds = createFolds(orca.storage, surface)
  // The All tab's folds live only for the visit and are never stored.
  const allFolds = createAllFolds(TABS.find((t) => t.id === 'all')!.statuses)
  const inAll = () => surface === 'sidebar' && ui.tab === 'all'
  const folded = () => (inAll() ? allFolds.folded(!!ui.query.trim()) : folds.of(state.board?.file))
  function toggleFold(status: Status) {
    if (!state.board) return
    if (inAll()) allFolds.toggle(status, !!ui.query.trim())
    else folds.toggle(state.board.file, status)
    render()
  }
  const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
  const openKey = `${surface}.open`

  let scheduled = false
  const store = createStore(
    orca.plugin as Api,
    () => {
      if (scheduled) return
      scheduled = true
      queueMicrotask(() => {
        scheduled = false
        render()
      })
    },
    // Another board is in focus: what was open or expanded belonged to the last one.
    () => {
      ui.showAll.clear()
      allFolds.reset()
      save(openKey, null)
    },
    bound,
  )
  const { state } = store
  /** The open card's images, and the one open over the page (its path). */
  const images = createImages(
    (path, part) => orca.plugin.request('kanban.image', { path, part }),
    () => render(),
  )
  let viewing: string | null = null
  const imageLayer = $('image-view')
  const zoom = imageLayer && createZoom(imageLayer)
  /** The note field, to focus once it is enabled again after its write. */
  let wantFocus: string | null = null
  /** A control a dialog step wants focused once it draws (a selector): the dialog's first control,
   * or what opened it when it shuts. */
  let wantControl: string | null = null
  /** What opened the dialog that is up (a selector), for focus to go back to. */
  let dialogFrom: string | null = null
  /** The agent session id just copied from the Agent row, whose icon shows a tick until the timer
   * runs out. */
  let copied: string | null = null
  let copiedTimer: ReturnType<typeof setTimeout> | undefined

  // Drag and drop on the tab: the card pressed, where the pointer is, and the column under it.
  type Drag = {
    id: string
    from: Status
    card: HTMLElement
    x0: number
    y0: number
    x: number
    y: number
    dx: number
    dy: number
    ghost: HTMLElement | null
    over: HTMLElement | null
    raf: number
  }
  let drag: Drag | null = null
  /** The board needs a redraw that waited for a drag to end. */
  let boardDirty = false
  /** Give focus back to this card after a keyboard move or a move from its menu. */
  let refocus: string | null = null
  /** The card whose right-click menu is open (or opening). */
  let cardMenuId: string | null = null
  /** What opened the send dialog (a selector): focus goes back to it when the dialog shuts. */
  let sendFrom: string | null = null
  /** The click that ends a drag lands on the card; it must not open it. */
  let swallowUntil = 0

  // Static icons in the page skeleton.
  for (const el of document.querySelectorAll<HTMLElement>('[data-icon]'))
    el.innerHTML = ICON[el.dataset.icon as keyof typeof ICON] ?? ''

  /** Replaces a container's markup only when it changed, so focus and hover survive a reload. */
  const last = new Map<HTMLElement, string>()
  function paint(el: HTMLElement | null, html: string): boolean {
    if (!el || last.get(el) === html) return false
    last.set(el, html)
    el.innerHTML = html
    for (const seg of el.querySelectorAll<HTMLElement>('.seg[data-n]'))
      seg.style.flexGrow = seg.dataset.n ?? '1'
    return true
  }

  /** The project in view (ui/follow.ts), one pick shared by the panel and the tab. */
  let pick = createPick(surface)
  /** After each answer: the panel picks again when the focused workspace changed. */
  function followFocus() {
    if (!state.cards) return
    const w = state.workspace
    if (
      pick.seen({
        root: w?.root ?? null,
        repo: w?.repo ?? null,
        folder: w?.folder ?? null,
        cards: state.cards,
        tally: state.archive,
        board: !!state.board,
      })
    )
      save(FOLLOW_KEY, pick.value)
  }
  const unpicked = () => pick.waiting(state.cards, !!state.board, state.archive)
  /** The picked project, while this board has it; else everything. */
  const project = () => pick.project(state.cards, state.archive)
  /** The board's projects: those of its active cards and of its archive's counts. */
  const projects = () => projectsOf(state.cards ?? [], state.archive)

  /** A card's row in the sidebar's list, or its card on the tab's board. */
  const CARD_ITEM = '#list .row[data-open], #board .card[data-open]'
  const cardSelector = (id: string) =>
    `${surface === 'tab' ? '#board .card' : '#list .row'}[data-open="${CSS.escape(id)}"]`

  // The menus (ui/menu.ts): each reads what it holds when it opens and after each render.
  const menus = createMenus()
  menus.define('project', () => {
    const all = projects()
    if (all.length < 2 && !unpicked()) return null
    return {
      label: 'Project',
      groups: projectMenuGroups(all),
      current: unpicked() ? null : project() || ALL_PROJECTS,
      pick(value) {
        pick.choose(value === ALL_PROJECTS ? '' : value)
        save(FOLLOW_KEY, pick.value)
        render()
      },
    }
  })
  menus.define('send-target', () => {
    const s = state.sending
    if (!s || s.loading || s.pending) return null
    if (s.targets.length < 2 && !s.targets.some((t) => t.kind === 'new')) return null
    return {
      label: 'Send to',
      groups: sendMenuGroups(s.targets, s.surface, state.detail?.sessions),
      current: s.choice,
      pick: (value) => store.pickTarget(value),
      footer: sendMenuFooter(s.targets, s.surface, (v) => store.pickSurface(v), s.canChat),
      ...(s.terminalsRunning ? { note: TERMINALS_NOTE } : {}),
    }
  })
  menus.define('size', () => {
    const c = state.detail
    if (!c || !state.sizes || store.busy) return null
    return {
      label: 'Size',
      groups: sizeMenuGroups(),
      current: c.size ?? '',
      pick: (value) => void store.setSize(value as CardSize | ''),
    }
  })
  // A card's right-click menu: its status, its size, Send to agent and its id. It stays open through
  // a size write (the store refuses a second write), and closes when its card leaves the page.
  menus.define('card', () => {
    const id = cardMenuId
    const c = id ? store.cardOf(id) : undefined
    if (!id || !c || dialogKind() || !document.querySelector(cardSelector(id))) return null
    return {
      label: `Actions for ${c.id}`,
      groups: cardMenuGroups(c, state.statuses, !!state.board),
      current: `move:${c.status}`,
      pick(value) {
        if (value.startsWith('move:')) void dropCard(id, value.slice(5) as Status, state.statuses)
        else if (value === 'send') startSend(cardSelector(id), id)
        else if (value === 'copy') void copyCardId(id)
      },
      ...(state.sizes
        ? {
            footer: cardSizeFooter(c, (size) => void store.setSize(size, id)),
            describe: 'Left and Right change the size.',
          }
        : {}),
    }
  })
  /** Once chip `key` is gone, focus moves to the chip after it, else Clear, else the sort and filter
   * button (see focusAfterDrop); `before` are the chips shown before the change. */
  function focusAfterChip(before: ChipKey[], key: ChipKey) {
    const after = chipKeys(display())
    if (after.includes(key)) return
    const to = focusAfterDrop(before, key, after)
    const el =
      to === 'toggle'
        ? $('display-toggle')
        : document.querySelector<HTMLElement>(
            to === 'clear'
              ? '#chips [data-action="reset-display"]'
              : `#chips [data-chip="${to}"] button`,
          )
    el?.focus({ preventScroll: true })
  }
  /** The sort and filters in force: while sizes are off, a size sort reads as ID and a size filter
   * is ignored, both kept for when sizes are back. */
  const sortNow = (): Sort => sortInForce(ui.sort, state.sizes)
  const filterKey = () => filterScope(state.board?.file ?? '', projects(), project())
  const filtersSet = (): Filters => ui.filters[filterKey()] ?? NO_FILTERS
  const filtersNow = (): Filters => filtersInForce(filtersSet(), state.sizes)
  const display = (): DisplayView => ({
    sort: sortNow(),
    filters: filtersNow(),
    sizes: state.sizes,
    models: whoChoices(store.everyCard(), filtersSet().who),
    tickets:
      projects().length > 1 && !project()
        ? null
        : ticketChoices(
            inProject(store.everyCard(), project()),
            filtersSet().tickets,
            ui.allTickets,
          ),
  })
  function setSort(sort: Sort) {
    ui.sort = sort
    save(SORT_KEY, sortValue(sort))
    render()
  }
  function setFilters(change: Partial<Filters>) {
    ui.filters = { ...ui.filters, [filterKey()]: { ...filtersSet(), ...change } }
    save('filters', ui.filters)
    render()
  }
  /** Reset and Clear: the sort back to ID and no filters. A size sort hidden while sizes are off
   * stays remembered. */
  function resetDisplay() {
    setFilters(NO_FILTERS)
    if (!isDefaultSort(sortNow())) setSort(DEFAULT_SORT)
  }
  function setDisplayOpen(open: boolean, refocus = false) {
    ui.displayOpen = open
    ui.allTickets = false
    render()
    if (open) document.querySelector<HTMLElement>('#display-panel button:not(:disabled)')?.focus()
    else if (refocus) $('display-toggle')?.focus()
  }

  /** The phases on show: those of the project in view (see phasesInView). */
  const inView = (): PhasesInView =>
    phasesInView(state, state.board?.file ?? '', state.cards ?? [], project(), state.archive)
  /** The phase on show: the remembered one, else the current phase; null without phases in view. */
  const phase = (): PhaseChoice | null => {
    const v = inView()
    return phaseChoice(v.phases, v.current, state.board ? ui.phases[v.key] : undefined)
  }
  /** `cards` in the project and phase on show. */
  const inScope = (cards: readonly Card[]): Card[] => {
    const choice = phase()
    const v = inView()
    return inProject(cards, project()).filter(
      (c) => typeof choice !== 'number' || phaseOf(c, v) === choice,
    )
  }
  /** The active cards in scope: with scopedRows, what the bars count. */
  const scoped = (): Card[] => inScope(state.cards ?? [])
  /** The archive's counts in the project and phase on show, each placed as its cards are. */
  const scopedRows = (): TallyRow[] => {
    const choice = phase()
    return placedRows(rowsIn(state.archive.counts, project()), inView()).filter(
      (r) => typeof choice !== 'number' || r[1] === choice,
    )
  }
  /** The cards the lists show, in the sort's order: every card the page holds in scope that matches
   * the search and the filters. */
  const visible = (): Card[] => {
    const all = store.everyCard()
    const found = inScope(all).filter((c) => matches(c, ui.query))
    return sortCards(filterCards(all, found, filtersNow()), sortNow())
  }
  /** Whether the done and archived lists are drawn from the loaded archive; until it loads their
   * counts come from the board's summary. */
  const archiveLoaded = () => state.archived !== null
  /** The number of cards of a done or archived list: the visible ones once the archive is loaded,
   * else the summary's count in scope (the search is empty then). */
  const finishedCount = (status: Status, cards: readonly Card[]): number =>
    archiveLoaded()
      ? cards.filter((c) => c.status === status).length
      : scopedRows().reduce((n, r) => n + (status === 'done' ? r[2] : r[3]), 0)
  const finished = (s: Status) => s === 'done' || s === 'archived'
  /** Whether the page shows done or archived cards: a list or an open column of them, or a search. */
  function showsArchive(): boolean {
    if (!state.board || !state.cards || unpicked()) return false
    if (ui.query.trim() || isFiltering(filtersNow())) return true
    if (surface === 'sidebar') return TABS.find((t) => t.id === ui.tab)!.statuses.some(finished)
    const shut = folded()
    return columns().some((s) => finished(s) && !shut.has(s))
  }
  /** Opts every list and column shares: the project tag only while more than one project is in view,
   * the phase tag only in the all-phases view. */
  const tags = () => ({
    project: projects().length > 1 && !project(),
    phases: phase() === 'all' ? inView().phases : undefined,
    live: state.live,
    sizes: state.sizes,
  })
  function pickPhase(choice: PhaseChoice) {
    if (!state.board) return
    ui.phases = rememberPhase(ui.phases, inView().key, choice)
    save('phases', ui.phases)
    render()
  }

  function renderHeader() {
    const all = projects()
    const choice = phase()
    paint(
      $('picker'),
      state.cards
        ? titleHtml(
            state.board,
            all,
            project(),
            choice === null ? undefined : { all: choice === 'all' },
            unpicked(),
          )
        : '<span class="sk sk-name"></span>',
    )
    const noBoard = !!state.cards && !state.board
    const waiting = unpicked()
    // A board with phases draws the step row and the picked phase's bar: in the sidebar where the
    // summary sits, in the tab under the header.
    const v = inView()
    const steps =
      choice !== null && state.cards
        ? phasesHtml(
            scoped(),
            phaseSteps(
              v.phases,
              v.current,
              placed(inProject(state.cards, v.project), v),
              placedRows(rowsIn(state.archive.counts, v.project), v),
            ),
            choice,
            surface === 'tab',
            scopedRows(),
          )
        : ''
    paint(
      $('summary'),
      noBoard || waiting || (steps && surface === 'tab')
        ? ''
        : steps ||
            (state.cards
              ? summaryHtml(scoped(), scopedRows())
              : '<div class="summary"><div class="bar"></div><div class="summary-line"><span class="sk sk-text"></span></div></div>'),
    )
    paint($('phases'), surface === 'tab' ? steps : '')
    renderDisplay(!!state.cards && !noBoard && !waiting)
    // With no board there is nothing to open: agents create boards.
    const openTab = $<HTMLButtonElement>('open-tab')
    if (openTab) openTab.disabled = noBoard
    const searchToggle = $<HTMLButtonElement>('search-toggle')
    if (searchToggle) searchToggle.disabled = noBoard || waiting
    const search = $<HTMLInputElement>('search')
    if (search) search.disabled = noBoard || waiting
    const updated = $('updated')
    if (updated) {
      const when = state.updated
        ? friendlyDate(state.updated).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase())
        : ''
      updated.textContent = when ? `Updated ${when}` : ''
      updated.title = state.updated ? `Board updated ${state.updated}` : ''
    }
    $('refresh')?.classList.toggle('is-spinning', state.loading)
    const err = $('error-slot')
    // With no cards yet the error takes the list's place instead.
    // Behind the tab's modal the error shows in the modal's own slot instead.
    // Under a dialog the error shows in the dialog instead.
    const alert =
      state.error && state.cards && !dialogKind() ? errorHtml(state.error, 'dismiss') : ''
    const behind = surface === 'tab' && !!state.openId
    paint(err, behind ? '' : alert)
    paint($('detail-alert'), behind ? alert : '')
  }

  /** The sort and filter button, its panel and the chips; `on` while there are cards to sort. A
   * repaint keeps focus on the control it was on, or on the button when that control is gone. */
  function renderDisplay(on: boolean) {
    if (!on) ui.displayOpen = false
    const d = display()
    const toggle = $<HTMLButtonElement>('display-toggle')
    if (toggle) {
      toggle.disabled = !on
      toggle.classList.toggle('is-on', on && displayActive(d))
      toggle.setAttribute('aria-expanded', String(ui.displayOpen))
    }
    const panel = $('display-panel')
    if (panel) panel.hidden = !ui.displayOpen
    keepFocus(panel, ui.displayOpen ? displayPanelHtml(d) : '')
    keepFocus($('chips'), on && displayActive(d) ? chipsHtml(d) : '')
  }
  /** Paints `el`, giving focus back to the control in it that had it (by id, action or menu). */
  function keepFocus(el: HTMLElement | null, html: string) {
    const a = document.activeElement as HTMLElement | null
    const inside = !!el && !!a && el.contains(a)
    const sel = !inside
      ? null
      : a.id
        ? `#${CSS.escape(a.id)}`
        : a.dataset.action
          ? `[data-action="${CSS.escape(a.dataset.action)}"]${a.dataset.value === undefined ? '' : `[data-value="${CSS.escape(a.dataset.value)}"]`}`
          : a.dataset.menu
            ? `[data-menu="${CSS.escape(a.dataset.menu)}"]`
            : null
    if (!paint(el, html) || !inside) return
    const again = sel ? el.querySelector<HTMLElement>(sel) : null
    if (again && !(again as HTMLButtonElement).disabled) again.focus({ preventScroll: true })
    else (el.querySelector<HTMLElement>('button:not(:disabled)') ?? $('display-toggle'))?.focus()
  }

  /** Whether the list shows cards, rather than an empty state: the footer's update line follows it. */
  let listed = false

  function renderList() {
    const list = $('list')
    listed = false
    if (!state.cards) {
      paint(list, state.error ? errorHtml(state.error, 'retry') : skeletonHtml('rows'))
      paint($('tabs'), '')
      return
    }
    if (!state.board) {
      paint($('tabs'), '')
      paint(list, noBoardHtml(state.workspace, state.agents, state.agentsBusy, state.agentsError))
      return
    }
    if (unpicked()) {
      paint($('tabs'), '')
      paint(list, noFollowHtml(pick.value.repo, pick.value.tied))
      return
    }
    const cards = visible()
    const all = store.everyCard()
    const count = (s: Status) =>
      finished(s) ? finishedCount(s, cards) : cards.filter((c) => c.status === s).length
    const counts = Object.fromEntries(
      TABS.map((t) => [t.id, t.statuses.reduce((n, s) => n + count(s), 0)]),
    ) as Record<Tab, number>
    paint($('tabs'), tabsHtml(ui.tab, counts))
    const statuses = TABS.find((t) => t.id === ui.tab)!.statuses
    const groups = statuses
      .map((s) => [s, cards.filter((c) => c.status === s)] as const)
      .filter(([, l]) => l.length)
      .map(([s, l]) =>
        groupHtml(all, s, l, {
          showAll: ui.showAll.has(s),
          ...tags(),
          collapsed: folded().has(s),
        }),
      )
    listed = groups.length > 0
    // Done and archived cards still loading: their rows are on the way.
    const loading = !archiveLoaded() && statuses.some((s) => finished(s) && count(s) > 0)
    const empty = state.cards.length || state.archive.counts.length ? ui.tab : null
    paint(
      list,
      listed || loading
        ? groups.join('') + (loading ? skeletonHtml('rows') : '')
        : emptyHtml(empty, ui.query, isFiltering(filtersNow())),
    )
    if (refocus) document.querySelector<HTMLElement>(cardSelector(refocus))?.focus()
  }

  function renderBoard() {
    const board = $('board')
    if (!state.cards) {
      paint(
        board,
        state.error
          ? `<div class="board-message">${errorHtml(state.error, 'retry')}</div>`
          : skeletonHtml('columns'),
      )
      return
    }
    if (!state.board) {
      paint(
        board,
        `<div class="board-message">${noBoardHtml(state.workspace, state.agents, state.agentsBusy, state.agentsError)}</div>`,
      )
      return
    }
    // A drag holds the card it started on: the board waits for the drop to redraw.
    if (drag?.ghost) {
      boardDirty = true
      return
    }
    // A dropped or closed card shows in its new column while its write runs.
    const { moving } = store
    const placed = (c: Card): Status => (moving?.id === c.id ? moving.to : c.status)
    const cards = visible()
    const all = store.everyCard()
    const shut = folded()
    const scroll = board?.scrollLeft ?? 0
    const changed = paint(
      board,
      `<div class="columns">${columns()
        .map((s) =>
          columnHtml(
            all,
            s,
            cards.filter((c) => placed(c) === s),
            {
              showAll: ui.showAll.has(s),
              ...tags(),
              openId: state.openId,
              pendingId: moving?.id,
              collapsed: shut.has(s),
              // Until the archive loads, a done or archived column counts from the summary.
              ...(finished(s) && !archiveLoaded()
                ? { count: finishedCount(s, cards), loading: !shut.has(s) }
                : {}),
            },
          ),
        )
        .join(
          '',
        )}</div>${!cards.length && (ui.query || isFiltering(filtersNow())) ? `<div class="board-message">${emptyHtml(null, ui.query, isFiltering(filtersNow()))}</div>` : ''}`,
    )
    if (changed && board) board.scrollLeft = scroll
    if (refocus) document.querySelector<HTMLElement>(cardSelector(refocus))?.focus()
  }
  /** The tab's columns: this board's statuses, archived while the toggle shows it. */
  const columns = () => boardColumns(state.statuses, ui.archived)

  /** The open card's description: whether it is taller than the fold, measured once drawn, and
   * whether it is shown in full. Neither is saved: both reset when the detail closes. */
  const desc = { id: '', long: false, open: false }
  /** The open card's earlier sessions are all listed ("N more" pressed), until the detail closes. */
  const history = { id: '', open: false }

  /** Re-measures the drawn description; redraws when it changed whether the card needs the fold. */
  function fitDesc(): boolean {
    const body = document.querySelector<HTMLElement>('#detail-view #desc-body')
    const long = !!body && body.scrollHeight > DESC_FOLD_PX
    if (long === desc.long) return false
    desc.long = long
    render()
    return true
  }

  /** The open tab detail's scroller; null in the sidebar, whose page scrolls. */
  const detailBody = () => document.querySelector<HTMLElement>('#detail-modal #detail-view .d-body')

  function renderDetail() {
    const view = $('detail-view')
    if (!view) return
    const open = !!state.openId
    images.show(open ? imagesOf(state.detail) : [])
    const modal = $('detail-modal')
    const opening = open && !!modal?.hidden
    ;(modal ?? view).hidden = !open
    // The tab's board and header stay put under the modal, or a dialog, and take no focus or clicks.
    if (modal)
      for (const el of document.querySelectorAll(
        '.head, #chips, #phases, #error-slot, #board-frame',
      ))
        el.toggleAttribute('inert', open || !!dialogKind())
    if (surface === 'sidebar') $('list-view')!.hidden = open
    if (find && (!open || find.id !== state.openId)) {
      find = null
      clearFind()
    }
    if (!open || desc.id !== state.openId) {
      Object.assign(desc, { id: state.openId ?? '', long: false, open: false })
    }
    if (!open || history.id !== state.openId)
      Object.assign(history, { id: state.openId ?? '', open: false })
    if (!open) {
      paint(view, '')
      watchHead()
      return
    }
    // A modal that just opened takes focus; Tab then starts at its first control.
    if (opening) view.focus({ preventScroll: true })
    // Keep the caret where it was across a redraw.
    const active = document.activeElement as HTMLTextAreaElement | null
    const draft = active?.dataset?.draft
    const finding = active?.id === 'find-input'
    const sel = draft || finding ? [active!.selectionStart, active!.selectionEnd] : null
    // A focused select or button of the detail keeps focus across the redraw too.
    const held =
      !draft && active && view.contains(active)
        ? active.id
          ? `#${CSS.escape(active.id)}`
          : active.dataset?.image
            ? thumbnail(active.dataset.image)
            : active.dataset?.action
              ? `[data-action="${active.dataset.action}"]`
              : null
        : null
    // The body is redrawn with the rest; the same card's scroll position carries over.
    const kept =
      state.detail && view.querySelector('.detail')?.getAttribute('data-id') === state.detail.id
        ? detailBody()?.scrollTop
        : undefined
    const html = state.detail
      ? detailHtml(store.everyCard(), state.detail, {
          busy: store.busy,
          pending: state.pending,
          noteDraft: state.noteDraft,
          mod,
          surface,
          statuses: state.statuses,
          sizes: state.sizes,
          phases: phasesInView(
            state,
            state.board?.file ?? '',
            state.cards ?? [],
            state.detail.project,
          ).phases,
          canSend: !!state.board,
          board: state.board?.file,
          find: find ? { query: find.query } : null,
          descLong: desc.long,
          descOpen: desc.open,
          live: state.live,
          sessionsOpen: history.open,
          resuming: state.resuming,
          copied,
          image: images.get,
        })
      : detailSkeletonHtml(state.openId!, surface)
    if (paint(view, html)) {
      for (const t of view.querySelectorAll<HTMLTextAreaElement>('textarea')) grow(t)
      const fresh = detailBody()
      if (fresh && kept !== undefined) fresh.scrollTop = kept
      const target =
        (draft && view.querySelector<HTMLTextAreaElement>(`[data-draft="${draft}"]`)) ||
        (wantFocus && view.querySelector<HTMLTextAreaElement>(`[data-draft="${wantFocus}"]`))
      if (target && !target.disabled) {
        target.focus({ preventScroll: true })
        if (sel && draft === target.dataset.draft) target.setSelectionRange(sel[0], sel[1])
        wantFocus = null
      }
      const control = !target && !wantControl && held && view.querySelector<HTMLElement>(held)
      if (control && !(control as HTMLButtonElement).disabled) {
        control.focus({ preventScroll: true })
        if (sel && finding) (control as HTMLInputElement).setSelectionRange(sel[0], sel[1])
      }
    }
    watchHead()
    if (state.detail && fitDesc()) return
    runFind(false)
  }

  /** The dialog that is up: Close card, Send to agent (its preview, then its receipt), or the question
   * before turning off an edited skill. */
  function dialogKind(): DialogKind | null {
    if (store.closingCard()) return 'close'
    if (state.agentsAsk && state.agents?.edited) return 'skill'
    return (state.sending || state.sent) && store.sendDialogCard() ? 'send' : null
  }
  /** A send or a close is in flight: its dialog stays up until the result shows. */
  const dialogBusy = () => state.pending === 'close' || !!state.sending?.pending

  /** A note's thumbnail in the open card, as a selector. */
  const thumbnail = (path: string) => `[data-image="${CSS.escape(path)}"]`

  /** The images of the note that holds this one, itself included. */
  const besideOf = (path: string | null) =>
    state.detail?.notes.find((n) => n.images?.includes(path ?? ''))?.images ?? []
  /** Shows the previous or next image of the note. Focus stays on the button pressed. */
  function stepTo(way: 'prev' | 'next') {
    if (!viewing) return
    const to = stepImage(
      besideOf(viewing),
      viewing,
      way === 'next' ? 1 : -1,
      (path) => images.get(path)?.state === 'ready',
    )
    if (to === viewing) return
    const pressed = (document.activeElement as HTMLElement | null)?.dataset?.action
    viewing = to
    render()
    const button =
      pressed === 'image-prev' || pressed === 'image-next'
        ? document.querySelector<HTMLElement>(`#image-view [data-action="${pressed}"]`)
        : null
    ;(button ?? $('image-scroll'))?.focus({ preventScroll: true })
  }

  /** The image open over the page; it closes with its card. renderDialog, which runs
   * after it, keeps what is under it from taking focus or clicks. */
  function renderImage() {
    const layer = $('image-view')
    if (!layer) return
    const image = viewing ? images.get(viewing) : undefined
    if (image?.state !== 'ready' || !state.detail) viewing = null
    layer.hidden = !viewing
    const beside = besideOf(viewing)
    const drawn = paint(
      layer,
      viewing && image?.state === 'ready' && state.detail
        ? imageViewHtml(state.detail.id, image.url, {
            at: beside.indexOf(viewing) + 1,
            of: beside.length,
          })
        : '',
    )
    if (drawn) zoom?.reset()
  }
  function openImage(path: string) {
    viewing = path
    render()
    // The scroller takes focus, so the arrow keys move a large image at once.
    $('image-scroll')?.focus({ preventScroll: true })
  }
  /** Closes the image; focus goes back to its thumbnail. */
  function closeImage() {
    const from = viewing
    viewing = null
    render()
    if (from) document.querySelector<HTMLElement>(thumbnail(from))?.focus({ preventScroll: true })
  }

  /** The dialog over the page: centered, on a dimmed backdrop; what is under it takes no focus or
   * clicks. The text and caret of the verdict and of the send dialog's added text, and a focused
   * control, survive a redraw. */
  function renderDialog() {
    const layer = $('card-dialog')
    const box = $('dialog-box')
    if (!layer || !box) return
    const kind = dialogKind()
    const c = kind === 'close' ? store.closingCard() : store.sendDialogCard()
    const html =
      kind === 'skill'
        ? skillOffDialogHtml(state.agents?.edited ?? [], state.agentsBusy)
        : kind === 'close' && c
          ? closeDialogHtml(c, {
              verdict: state.closing?.verdict ?? '',
              writing: state.pending === 'close',
              busy: store.busy,
              error: state.error,
              changed: state.closing?.changed ?? null,
              gone: !!state.closing?.gone,
            })
          : kind === 'send' && c
            ? sendDialogHtml(c, {
                sending: state.sending?.id === c.id ? state.sending : null,
                sent: state.sent?.id === c.id ? state.sent : null,
                mod,
                error: state.error,
                live: state.live,
              })
            : ''
    layer.hidden = !html
    for (const el of document.querySelectorAll(surface === 'tab' ? '#detail-modal' : '.app'))
      el.toggleAttribute('inert', !!html || !!viewing)
    const active = document.activeElement as HTMLTextAreaElement | null
    const typing = active?.id === 'verdict-draft' || active?.id === 'send-extra'
    const sel = typing ? [active.selectionStart, active.selectionEnd] : null
    const held =
      !typing && active && box.contains(active)
        ? active.id
          ? `#${CSS.escape(active.id)}`
          : active.dataset?.action
            ? `[data-action="${active.dataset.action}"]`
            : null
        : null
    if (!paint(box, html) || !html) return
    const field = $<HTMLTextAreaElement>(
      active?.id === 'send-extra' ? 'send-extra' : 'verdict-draft',
    )
    for (const id of ['verdict-draft', 'send-extra']) {
      const t = $<HTMLTextAreaElement>(id)
      if (t) grow(t)
    }
    if (typing && field && !field.disabled && sel) {
      field.focus({ preventScroll: true })
      field.setSelectionRange(sel[0], sel[1])
    }
    const control = !typing && !wantControl && held && box.querySelector<HTMLElement>(held)
    if (control && !(control as HTMLButtonElement).disabled) control.focus({ preventScroll: true })
  }

  /** Copies the agent session id of a session's icon in the Agent row, then shows a tick there for a
   * moment. */
  async function copySession(button: HTMLElement) {
    const id = button.dataset.resume ?? ''
    if (!id) return
    if (!(await copyText(id, button))) {
      state.error = 'Could not copy the session ID: Orca does not let this page use the clipboard.'
      return render()
    }
    copied = id
    clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copied = null
      render()
    }, 1500)
    render()
  }

  /** Focus after a render: the control a dialog step asked for once it can take it (with a dialog
   * up it waits for it to draw or be enabled; without one, a control not on screen is let go), else,
   * with a dialog up, the dialog itself when focus is not in it (its control was redrawn or disabled). */
  function placeFocus() {
    const layer = $('card-dialog')
    const up = !!layer && !layer.hidden
    const wanted = wantControl && document.querySelector<HTMLElement>(wantControl)
    if (wanted && !(wanted as HTMLButtonElement).disabled) {
      wanted.focus({ preventScroll: true })
      if (wanted instanceof HTMLTextAreaElement)
        wanted.setSelectionRange(wanted.value.length, wanted.value.length)
      wantControl = null
    } else if (!up) wantControl = null
    // The skill's question starts on Cancel, which keeps the edits.
    if (up && !layer.contains(document.activeElement))
      (dialogKind() === 'skill'
        ? document.querySelector<HTMLElement>('[data-action="cancel-skill-off"]')
        : $('dialog-box')
      )?.focus({ preventScroll: true })
  }
  let footFocusPending = false
  /** The buttons of the setup card and of the no-board screen's Turn on step. */
  const setupButton = (action?: string) => {
    const at = action === undefined ? '[data-action]' : `[data-action="${action}"]`
    return `.setup ${at}, .no-board .step ${at}`
  }
  /** The setup card's button (its `data-action`) that waits for focus after a repaint. */
  let setupFocusPending: string | null = null

  /** Find in the open card: the card it belongs to, the query, the current match and the element
   * that had focus when the bar opened. */
  let find: {
    id: string
    query: string
    index: number
    count: number
    from: Element | null
  } | null = null

  /** Marks the matches of the query in the drawn detail and writes the count. */
  function runFind(scroll: boolean) {
    const view = $('detail-view')
    if (!find || !view || !state.detail) return
    const ranges = findRanges(view, find.query)
    find.count = ranges.length
    if (find.index >= ranges.length) find.index = 0
    paintFind(ranges, find.index)
    const count = $('find-count')
    if (count) count.textContent = findLabel(ranges.length, find.index, find.query)
    for (const b of view.querySelectorAll<HTMLButtonElement>(
      '[data-action="find-prev"], [data-action="find-next"]',
    ))
      b.disabled = !ranges.length
    if (scroll && ranges.length) {
      // A match under the fold shows the whole description first.
      const at = ranges[find.index].startContainer.parentElement
      if (desc.long && !desc.open && at?.closest('.d-desc-body')) {
        desc.open = true
        render()
        return runFind(true)
      }
      // The element stuck over the page: the whole head, or on a short panel the find bar alone. In
      // the tab neither sticks, and the offset is 0.
      const stuck = [view.querySelector('.d-head'), view.querySelector('.find-wrap')].find(
        (e) => e && getComputedStyle(e).position === 'sticky',
      )
      scrollToRange(ranges[find.index], stuck ?? null)
    }
  }

  function openFind() {
    if (!state.openId || !state.detail) return
    if (!find || find.id !== state.openId) {
      find = { id: state.openId, query: '', index: 0, count: 0, from: document.activeElement }
      renderDetail()
    }
    const input = $<HTMLInputElement>('find-input')
    input?.focus()
    input?.select()
  }

  function stepFind(by: 1 | -1) {
    if (!find?.count) return
    find.index = findStep(find.count, find.index, by)
    runFind(true)
  }

  /** Closes the bar. Focus goes back to where it was, or to the detail's own button. */
  function closeFind(refocus = true) {
    if (!find) return
    const from = find.from
    find = null
    clearFind()
    renderDetail()
    if (!refocus) return
    const back = from?.isConnected
      ? from
      : document.querySelector('#detail-view [data-action="back"]')
    ;(back as HTMLElement | null)?.focus({ preventScroll: true })
  }
  function render() {
    // The setup buttons (the card's, or the no-board steps') that have focus, read before a repaint
    // drops it.
    const focused = document.activeElement
    const pressed = focused?.closest<HTMLElement>(setupButton())?.dataset.action
    const active = pressed ? 'button' : !focused || focused === document.body ? 'body' : 'other'
    followFocus()
    store.wantArchive(showsArchive())
    renderHeader()
    if (surface === 'sidebar') renderList()
    else renderBoard()
    renderDetail()
    renderImage()
    renderDialog()
    menus.sync()
    placeFocus()
    const setup = $('setup-slot')
    // While the no-board steps show, they offer the skill in the card's place.
    const steps = noBoardSteps(!!state.cards, !!state.board, state.workspace)
    const html = steps ? '' : setupHtml(state.agents, state.agentsBusy, state.agentsError)
    if (setup && setup.dataset.html !== html) {
      setup.innerHTML = html
      setup.dataset.html = html
    }
    // A press on one of these buttons repaints it; focus goes to its replacement, or once it is gone
    // to the footer's switch, or in the tab (no footer) to the no-board screen.
    const want = pressed ?? setupFocusPending
    if (want) {
      const btn = document.querySelector<HTMLButtonElement>(setupButton(want))
      const keep = footFocus(
        btn ? active : 'other',
        setupFocusPending !== null,
        !!btn && !btn.disabled,
      )
      setupFocusPending = keep.pending ? want : null
      if (keep.focus) btn?.focus({ preventScroll: true })
      else if (!btn && !document.querySelector(setupButton()) && active !== 'other') {
        if ($('foot')) footFocusPending = true
        else document.querySelector<HTMLElement>('.no-board')?.focus({ preventScroll: true })
      }
    }
    const foot = $('foot')
    if (foot) {
      const updated = state.updated
        ? `Board updated ${friendlyDate(state.updated).replace(/^(Today|Yesterday)/, (w) => w.toLowerCase())}`
        : ''
      // A failed press shows in the Turn on step while that step is there, not twice.
      const error = steps && agentsOffered(state.agents) ? '' : state.agentsError
      const html = footHtml(updated, listed, state.agents, state.agentsBusy, error)
      const a = document.activeElement
      const active = a?.closest('.foot-switch')
        ? 'button'
        : !a || a === document.body
          ? 'body'
          : 'other'
      if (foot.dataset.html !== html) {
        foot.innerHTML = html
        foot.dataset.html = html
      }
      // A press on the switch repaints it; focus goes to its replacement.
      const btn = foot.querySelector<HTMLButtonElement>('.foot-switch')
      const keep = footFocus(btn ? active : 'other', footFocusPending, !!btn && !btn.disabled)
      footFocusPending = keep.pending
      if (keep.focus) btn?.focus({ preventScroll: true })
    }
  }

  function grow(t: HTMLTextAreaElement) {
    t.style.height = 'auto'
    t.style.height = `${Math.min(t.scrollHeight + 2, 320)}px`
  }

  /** The card the detail was opened from: it gets focus back on close, though a dependency link
   * may have swapped the content since. */
  let openedFrom: string | null = null

  async function openCard(id: string) {
    if (surface === 'sidebar' && !state.openId) ui.listScroll = window.scrollY
    save(openKey, state.board ? { board: state.board.file, id } : null)
    if (!state.openId) openedFrom = id
    const opened = store.open(id)
    // After the paint of the list-backed card (a microtask queued by `open`), before the full read.
    queueMicrotask(() => detailBody()?.scrollTo?.(0, 0))
    await opened
    if (surface === 'sidebar') window.scrollTo(0, 0)
  }

  function closeCard() {
    const id = returnTo(openedFrom, state.openId)
    openedFrom = null
    find = null
    clearFind()
    store.closeDetail()
    save(openKey, null)
    render()
    syncHead()
    if (surface === 'sidebar') window.scrollTo(0, ui.listScroll)
    // Back to the row or card that was open, for the keyboard.
    if (id)
      document
        .querySelector<HTMLElement>(`[data-open="${CSS.escape(id)}"]:not(.dep)`)
        ?.focus({ preventScroll: surface === 'tab' })
  }

  function setSearchOpen(open: boolean) {
    const row = $('search-row')
    if (!row) return
    ui.searchOpen = open
    row.hidden = !open
    $('search-toggle')?.setAttribute('aria-pressed', String(open))
  }

  function focusSearch() {
    setSearchOpen(true)
    const input = $<HTMLInputElement>('search')
    input?.focus()
    input?.select()
  }

  async function addNote() {
    wantFocus = 'note'
    if (!(await store.note())) wantFocus = null
  }

  /** Shuts the dialog that is up without its action (Cancel, Esc, a click outside, the receipt's
   * Close); not while its send or close is in flight. Focus goes back to what opened it, or to the
   * detail's status row when a redraw removed that. */
  function cancelDialog() {
    const kind = dialogKind()
    if (kind === 'skill') {
      leaveForSwitch()
      return store.askAgentsOff(false)
    }
    const inDetail = !!state.detail && (kind !== 'close' || state.closing?.id === state.detail.id)
    const shut =
      kind === 'close'
        ? store.cancelClose()
        : state.sending
          ? store.cancelSend()
          : (store.dismissSent(), true)
    // A send dialog, its preview or its receipt, goes back to the open card's Send to agent, or
    // with no card open to what opened it (a card's menu).
    const from =
      kind === 'send' ? (state.detail ? '[data-action="start-send"]' : sendFrom) : dialogFrom
    if (shut)
      wantControl = from && dialogReturn(from, false, inDetail, !!document.querySelector(from))
  }
  /** Send to agent for card `id` (the open card by default), opened from `from` (a selector). Focus
   * starts on the target picker once the preview loads, and goes back to `from` when the dialog
   * shuts. */
  function startSend(from: string, id?: string) {
    sendFrom = from
    void store.startSend(id).then((current) => {
      // A dialog cancelled or replaced while its preview loaded leaves focus where it is.
      if (!current) return render()
      wantControl = state.sent
        ? state.sent.terminalId
          ? '[data-action="show-agent"]'
          : '[data-action="dismiss-sent"]'
        : !state.sending
          ? from
          : state.sending.targets.length
            ? '#send-target'
            : '[data-action="cancel-send"]'
      render()
    })
  }
  /** Copy ID in a card's menu: the card id on the clipboard; a refusal shows in the page error. */
  async function copyCardId(id: string) {
    const from = document.querySelector<HTMLElement>(cardSelector(id)) ?? document.body
    if (await copyText(id, from)) return
    state.error = 'Could not copy the card ID: Orca does not let this page use the clipboard.'
    render()
  }
  /** The Close card dialog just opened from `from` (a selector): focus starts in the verdict. */
  function closeOpened(from: string) {
    dialogFrom = from
    wantControl = '#verdict-draft'
  }
  /** Close card in the dialog: once written, focus goes where dialogReturn says; on a failure it
   * goes back to the verdict, for Enter to try again. */
  async function confirmClose() {
    const id = state.closing?.id
    const inDetail = !!id && state.detail?.id === id
    const ok = await store.close()
    wantControl = ok ? dialogReturn(dialogFrom ?? '', true, inDetail) : '#verdict-draft'
    render()
  }
  /** Shuts a plain receipt as if its Close were pressed, once `RECEIPT_CLOSE_MS` passes. A warning,
   * a note from Orca or an error stays up until the person closes it, and the pointer over the
   * dialog postpones it.
   * It does nothing when `sent` is no longer the receipt that is up. */
  let receiptTimer: ReturnType<typeof setTimeout> | undefined
  function closeReceiptSoon(sent: Sent) {
    clearTimeout(receiptTimer)
    if (sentWarns(sent) || sent.started?.why || sent.started?.warning) return
    receiptTimer = setTimeout(function fire() {
      if (state.sent !== sent || dialogKind() !== 'send' || state.error) return
      if ($('dialog-box')?.matches(':hover')) receiptTimer = setTimeout(fire, RECEIPT_CLOSE_MS)
      else {
        cancelDialog()
        render()
      }
    }, RECEIPT_CLOSE_MS)
  }
  async function sendCard() {
    // Focus goes to Show, or for a chat (no terminal to show) to the dialog's Close; after a failure,
    // to the refreshed target list.
    if (await store.send()) {
      wantControl = state.sent?.terminalId
        ? '[data-action="show-agent"]'
        : '[data-action="dismiss-sent"]'
      if (state.sent && !state.error) closeReceiptSoon(state.sent)
    } else if (state.sending)
      wantControl = state.sending.targets.length ? '#send-target' : '[data-action="cancel-send"]'
    render()
  }

  // A link in a check or note, or the open card's ref, opens in the default browser through Orca,
  // which asks first for a host it has not seen; the frame itself never navigates.
  const outLink = (e: Event) =>
    (e.target as Element).closest?.<HTMLAnchorElement>('.md a[href], a.ref-link[href]') ?? null
  document.addEventListener('auxclick', (e) => {
    if (outLink(e)) e.preventDefault()
  })

  // Clicks: one listener, by data attribute.
  // A narrower or wider panel reflows the description: the fold follows its height.
  window.addEventListener('resize', () => {
    if (state.detail) fitDesc()
    if (viewing) zoom?.resized()
  })
  document.addEventListener('click', (e) => {
    // Only Esc and the Close button close the open image; a click on it zooms.
    if (viewing) {
      const t = e.target as Element
      const act = t.closest<HTMLElement>('[data-action]')?.dataset.action
      if (act === 'close-image') closeImage()
      else if (act === 'image-prev') stepTo('prev')
      else if (act === 'image-next') stepTo('next')
      else if (act === 'zoom-in') zoom?.zoomIn()
      else if (act === 'zoom-out') zoom?.zoomOut()
      else if (act === 'zoom-fit') zoom?.fit()
      else if (t.closest('.image-scroll img')) zoom?.click(e)
      return
    }
    // A click's target is the nearest common ancestor of its press and release, so it is the
    // backdrop only when both landed there; a keyboard click never targets it. A dialog's backdrop
    // shuts the dialog only, over the card modal too.
    const onDialog = !!(e.target as Element).classList?.contains('dialog-backdrop')
    if (onDialog) {
      if (backdropCloses(onDialog, dialogBusy())) cancelDialog()
      return
    }
    const onBackdrop = !!(e.target as Element).classList?.contains('modal-backdrop')
    if (state.openId && onBackdrop) {
      if (backdropCloses(onBackdrop, dialogBusy())) closeCard()
      return
    }
    const link = outLink(e)
    if (link) {
      e.preventDefault()
      const url = externalUrl(link.getAttribute('href'))
      if (!url) return
      if (!orca.shell) {
        state.error = `Orca opens links only in its desktop app: ${url}`
        return render()
      }
      orca.shell.openExternal(url).catch((err: unknown) => {
        state.error = message(err)
        render()
      })
      return
    }
    const t = (e.target as HTMLElement).closest<HTMLElement>(
      '[data-open],[data-phase],[data-tab],[data-more],[data-move],[data-group],[data-fold],[data-action],#open-tab,#search-toggle,#display-toggle,#refresh',
    )
    if (!t) return
    if (t.dataset.open) return void openCard(t.dataset.open)
    const fold = t.dataset.group ?? t.dataset.fold
    if (fold) return toggleFold(fold as Status)
    if (t.dataset.tab && isTab(t.dataset.tab)) {
      if (ui.tab !== t.dataset.tab) allFolds.reset()
      ui.tab = t.dataset.tab
      save(`${surface}.tab`, ui.tab)
      return render()
    }
    if (t.dataset.more) {
      const s = t.dataset.more as Status
      if (ui.showAll.has(s)) ui.showAll.delete(s)
      else ui.showAll.add(s)
      return render()
    }
    if (t.dataset.phase) return pickPhase(Number(t.dataset.phase))
    if (t.dataset.move) {
      // Done opens the Close card dialog; any other status is the move.
      void store.move(t.dataset.move as Status)
      if (state.closing) closeOpened(DONE_RADIO)
      return
    }
    switch (t.dataset.action ?? t.id) {
      case 'back':
        return closeCard()
      case 'desc-toggle':
        desc.open = !desc.open
        return render()
      case 'all-phases': {
        const now = phase()
        const v = inView()
        return now === null ? undefined : pickPhase(toggleAllPhases(now, v.phases, v.current))
      }
      case 'dismiss':
        state.error = ''
        return render()
      // Turning off with an edited copy changes nothing and a dialog asks; Turn off there discards it.
      case 'agents-off':
      case 'agents-on':
        return void store.setAgents(t.dataset.action === 'agents-on')
      case 'agents-off-confirm':
        return confirmSkillOff()
      case 'cancel-skill-off':
        return cancelDialog()
      case 'agents-later':
        return void store.setAgents(false)
      case 'retry':
      case 'refresh':
        return void store.load()
      // The button goes with the empty state: focus moves to the search field, for a new query.
      case 'clear-search': {
        ui.query = ''
        const input = $<HTMLInputElement>('search')
        if (input) input.value = ''
        render()
        return input?.focus({ preventScroll: true })
      }
      case 'note':
        return void addNote()
      case 'start-close':
        if (state.detail && store.startClose(state.detail.id))
          closeOpened('[data-action="start-close"]')
        return
      case 'cancel-close':
      case 'cancel-send':
      case 'dismiss-sent':
        return cancelDialog()
      case 'close':
        return void confirmClose()
      case 'start-send':
        return startSend('[data-action="start-send"]')
      case 'find-prev':
      case 'find-next':
        return stepFind(t.dataset.action === 'find-next' ? 1 : -1)
      case 'find-close':
        return closeFind()
      case 'send':
        return void sendCard()
      case 'show-agent':
        return void store.showAgent()
      case 'show-session':
        return void store.showSession(t.dataset.terminal ?? '')
      case 'resume-session':
        return void store.resumeSession(t.dataset.resume ?? '')
      case 'copy-session':
        return void copySession(t)
      case 'open-image':
        return openImage(t.dataset.image ?? '')
      case 'more-sessions':
        history.open = true
        return render()
      case 'open-tab':
        orca.plugin.request('kanban.openTab').catch((err: unknown) => {
          state.error = message(err)
          render()
        })
        return
      case 'search-toggle':
        if (ui.searchOpen && !ui.query) return setSearchOpen(false)
        return focusSearch()
      case 'display-toggle':
        return setDisplayOpen(!ui.displayOpen)
      case 'ready':
        return setFilters({ ready: !filtersSet().ready })
      case 'open-display':
        return setDisplayOpen(true)
      // A field already in force stays as it is; another starts in its natural order.
      case 'sort-by': {
        const by = t.dataset.value as SortField
        return by === sortNow().by ? undefined : setSort(naturalSort(by))
      }
      case 'sort-flip':
        return setSort(flipSort(sortNow()))
      case 'toggle-size':
        return setFilters({ sizes: toggled(filtersSet().sizes, t.dataset.value as CardSize | '') })
      case 'toggle-who':
        return setFilters({ who: toggled(filtersSet().who, t.dataset.value ?? '') })
      // A ticket shown only for being picked goes once it is not: focus moves to the field's last
      // control.
      case 'toggle-ticket': {
        const ticket = t.dataset.value ?? ''
        setFilters({ tickets: toggled(filtersSet().tickets, ticket) })
        if (display().tickets?.shown.includes(ticket)) return
        return [
          ...document.querySelectorAll<HTMLElement>(
            '#display-panel :is([data-action="toggle-ticket"], [data-action="more-tickets"])',
          ),
        ]
          .at(-1)
          ?.focus({ preventScroll: true })
      }
      case 'more-tickets':
        ui.allTickets = !ui.allTickets
        return render()
      // The ref on a card: the list keeps that ticket only, and focus stays on the card.
      case 'filter-ticket':
        refocus = t.closest<HTMLElement>(CARD_ITEM)?.dataset.open ?? null
        setFilters({ tickets: [t.dataset.value ?? ''] })
        refocus = null
        return
      // A field's Clear goes with its picks: focus moves to the field's first toggle.
      case 'clear-size':
      case 'clear-who':
      case 'clear-ticket': {
        const key = t.dataset.action!.slice(6) as 'size' | 'who' | 'ticket'
        setFilters(NO_PICKS[key])
        return document
          .querySelector<HTMLElement>(`#display-panel [data-action="toggle-${key}"]`)
          ?.focus({ preventScroll: true })
      }
      case 'drop-sort':
      case 'drop-size':
      case 'drop-who':
      case 'drop-ticket':
      case 'drop-ready': {
        const key = t.dataset.action!.slice(5) as ChipKey
        const before = chipKeys(display())
        if (key === 'sort') setSort(DEFAULT_SORT)
        else setFilters(NO_PICKS[key])
        return focusAfterChip(before, key)
      }
      case 'reset-display':
        return resetDisplay()
      case 'clear-filters':
        setFilters(NO_FILTERS)
        return $('display-toggle')?.focus({ preventScroll: true })
    }
  })

  document.addEventListener('input', (e) => {
    const t = e.target as HTMLInputElement | HTMLTextAreaElement
    if (t.id === 'search') {
      ui.query = t.value
      return render()
    }
    if (t.id === 'find-input' && find) {
      find.query = t.value
      find.index = 0
      return runFind(true)
    }
    if (t.id === 'verdict-draft' && state.closing) {
      state.closing.verdict = t.value
      return grow(t as HTMLTextAreaElement)
    }
    if (t.id === 'send-extra' && state.sending && !state.sending.pending) {
      state.sending.extra = t.value
      return grow(t as HTMLTextAreaElement)
    }
    if ((t as HTMLElement).dataset?.draft === 'note') {
      state.noteDraft = t.value
      grow(t as HTMLTextAreaElement)
      // Only the Add note button depends on the draft; a full redraw per key is not needed.
      const add = document.querySelector<HTMLButtonElement>('[data-action="note"]')
      if (add) {
        add.disabled = store.busy || !t.value.trim()
        add.classList.toggle('has-draft', !!t.value.trim())
      }
    }
  })

  document.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement
    if (t.id === 'archived') {
      ui.archived = t.checked
      save('showArchived', ui.archived)
      render()
    }
  })

  const typing = (el: Element | null) =>
    !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')

  /** The tab's detail is a modal: the board's own shortcuts wait and Tab stays inside it. */
  const modalOpen = () => surface === 'tab' && !!state.openId
  const FOCUSABLE =
    'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"]), [contenteditable]'
  /** Keeps Tab within `scope`'s controls; with none, focus stays on `home`. */
  function trapFocus(e: KeyboardEvent, scope: HTMLElement, home: HTMLElement) {
    const items = [...scope.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
      (el) => !el.matches(':disabled') && el.getClientRects().length > 0,
    )
    // From the focused control: a Tab out of a closing menu has the menu's list as target, and it is gone.
    const to = trapTab(
      items.length,
      items.indexOf(document.activeElement as HTMLElement),
      e.shiftKey,
    )
    if (to === null) return
    e.preventDefault()
    ;(items[to] ?? home).focus({ preventScroll: true })
  }

  /** A key while a dialog is up: it keeps Tab, takes Esc and its action keys, and the page's own
   * shortcuts wait. */
  function dialogKeydown(e: KeyboardEvent, kind: DialogKind) {
    const t = e.target as HTMLElement
    const layer = $('card-dialog')
    const box = $('dialog-box')
    if (!layer || !box || e.isComposing) return
    const on = t.closest?.('button')
      ? 'button'
      : t.id === 'verdict-draft' || t.id === 'send-extra'
        ? 'field'
        : 'other'
    const mods = { shift: e.shiftKey, chord: e.ctrlKey || e.metaKey, repeat: e.repeat }
    const act = dialogKey(kind, e.key, mods, on)
    if (act === 'tab') return trapFocus(e, layer, box)
    if (act === 'pass') return
    e.preventDefault()
    if (act === 'hold') return
    if (act === 'cancel') {
      if (!dialogBusy()) cancelDialog()
      return
    }
    if (kind === 'close') return void confirmClose()
    if (kind === 'skill') return confirmSkillOff()
    if (state.sending) void sendCard()
  }

  /** Focus leaves the skill's dialog for the footer's switch, which takes it once it can. */
  function leaveForSwitch() {
    ;(document.activeElement as HTMLElement | null)?.blur()
    footFocusPending = true
  }
  /** Turn off in the skill's dialog: the edited copy goes too. */
  function confirmSkillOff() {
    leaveForSwitch()
    void store.setAgents(false, true)
  }

  // The sort and filter panel closes on a press or focus outside it, its button and its lists.
  const inDisplay = (el: Element | null) =>
    !!el?.closest?.('#display-panel, #display-toggle, .menu-pop')
  document.addEventListener(
    'pointerdown',
    (e) => {
      if (ui.displayOpen && !inDisplay(e.target as Element)) setDisplayOpen(false)
    },
    true,
  )
  document.addEventListener('focusout', (e) => {
    const next = (e as FocusEvent).relatedTarget as Element | null
    if (ui.displayOpen && next && !inDisplay(next)) setDisplayOpen(false)
  })

  /** Opens the card menu on card `id`: at the pointer's point, else under the card. */
  function openCardMenu(id: string, at?: { x: number; y: number }) {
    cardMenuId = id
    menus.openFor('card', cardSelector(id), at)
  }
  // A right-click on a row or card opens its menu at the pointer; the page's own context menu never
  // shows over a card or the menu. Not with a dialog up, the tab's detail open or a drag running.
  document.addEventListener('contextmenu', (e) => {
    const el = e.target as Element
    if (el.closest?.('.menu-pop')) return e.preventDefault()
    const card = el.closest?.<HTMLElement>(CARD_ITEM)
    if (!card) return
    e.preventDefault()
    if (dialogKind() || modalOpen() || drag) return
    openCardMenu(card.dataset.open!, { x: e.clientX, y: e.clientY })
  })
  // Shift+F10 and the ContextMenu key on a focused row or card open it under the card. (The
  // `contextmenu` event some browsers fire after the key targets the menu's list, ignored above.)
  document.addEventListener('keydown', (e) => {
    const key = e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)
    if (!key || e.ctrlKey || e.altKey || e.metaKey) return
    const card = (e.target as Element).closest?.<HTMLElement>(CARD_ITEM)
    if (!card) return
    e.preventDefault()
    if (dialogKind() || modalOpen() || drag) return
    openCardMenu(card.dataset.open!)
  })

  document.addEventListener('keydown', (e) => {
    const t = e.target as HTMLElement
    if (viewing) {
      const layer = $('image-view')
      const act = imageKey(e.key, {
        chord: e.ctrlKey || e.metaKey || e.altKey,
        onButton: !!t.closest?.('button'),
        shift: e.shiftKey,
      })
      if (act === 'tab' && layer) return trapFocus(e, layer, layer)
      if (act === 'pass') return
      e.preventDefault()
      if (act === 'close') return closeImage()
      if (act === 'prev' || act === 'next') return stepTo(act)
      if (act === 'left' || act === 'right')
        return $('image-scroll')?.scrollBy({ left: act === 'left' ? -40 : 40 })
      if (act === 'in') return zoom?.zoomIn()
      if (act === 'out') return zoom?.zoomOut()
      if (act === 'fit') return zoom?.fit()
      if (!e.repeat) zoom?.toggle()
      return
    }
    const kind = dialogKind()
    if (kind) return dialogKeydown(e, kind)
    if (modalOpen()) {
      const act = modalKey(
        e.key,
        e.ctrlKey || e.metaKey,
        !!t.closest?.('#detail-view, #detail-modal'),
      )
      if (act === 'ignore') return
      // The whole modal: the pane and the alert beside it, so the alert's Dismiss is in the Tab order.
      const view = $('detail-view')
      if (act === 'tab') return view ? trapFocus(e, $('detail-modal') ?? view, view) : undefined
    }
    // The pane itself holds focus when the modal opens: the paging keys scroll the body from there.
    if (modalOpen() && t.id === 'detail-view' && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const body = detailBody()
      const by = body && pagingKey(e.key, body.clientHeight)
      if (body && by) {
        e.preventDefault()
        return body.scrollBy({
          top: by === 'start' ? -body.scrollTop : by === 'end' ? body.scrollHeight : by,
        })
      }
    }
    if (drag?.ghost && e.key === 'Escape') {
      e.preventDefault()
      return endDrag(false)
    }
    // Ctrl+F (Cmd+F) finds in the open card; with none open it goes to the board search, like `/`.
    if (e.key.toLowerCase() === 'f' && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
      e.preventDefault()
      return state.openId ? openFind() : focusSearch()
    }
    // In the find bar, Enter and Shift+Enter step through the matches; Esc closes only the bar.
    if (t.closest?.('.find')) {
      if (e.key === 'Escape') {
        e.preventDefault()
        return closeFind()
      }
      if (e.key === 'Enter' && t.id === 'find-input') {
        e.preventDefault()
        return stepFind(e.shiftKey ? -1 : 1)
      }
    }
    // Shift+Left and Shift+Right move the focused card to the column beside it, like a drop.
    if (
      surface === 'tab' &&
      e.shiftKey &&
      (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
      t.matches?.('#board .card[data-open]')
    ) {
      e.preventDefault()
      const c = byId(store.everyCard(), t.dataset.open!)
      const to = c && neighbour(columns(), c.status, e.key === 'ArrowLeft' ? -1 : 1)
      if (c && to) void dropCard(c.id, to)
      return
    }
    if (t.dataset?.draft === 'note' && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      return void addNote()
    }
    if (e.key === 'Escape' && ui.displayOpen && t.closest?.('#display-panel, #display-toggle')) {
      e.preventDefault()
      return setDisplayOpen(false, true)
    }
    if (e.key === 'Escape') {
      if (state.openId) return closeCard()
      if (t.id === 'search') {
        if (ui.query) {
          ui.query = ''
          ;(t as HTMLInputElement).value = ''
          render()
        } else if (surface === 'sidebar') {
          setSearchOpen(false)
          $('search-toggle')?.focus()
        } else t.blur()
      }
      return
    }
    if (e.key === '/' && !typing(t) && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault()
      if (state.openId && surface === 'sidebar') closeCard()
      return focusSearch()
    }
    // Arrow keys move between the phase steps, and select the one they land on.
    if (t.matches?.('.ph') && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
      e.preventDefault()
      const to = stepBeside(inView().phases, Number(t.dataset.phase), e.key as 'ArrowLeft')
      pickPhase(to)
      document.querySelector<HTMLElement>(`.ph[data-phase="${to}"]`)?.focus()
      return
    }
    // Arrow keys walk the rows (sidebar) or the cards of a column (tab).
    if (
      !typing(t) &&
      t.matches?.('.row, .card') &&
      ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'].includes(e.key)
    ) {
      const scope = surface === 'tab' ? t.closest('.column') : $('list')
      if (surface === 'tab' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        const cols = [...document.querySelectorAll<HTMLElement>('#board .column')]
        const ci = cols.indexOf(scope as HTMLElement)
        const ri = [...(scope?.querySelectorAll('.card') ?? [])].indexOf(t)
        const next = cols[ci + (e.key === 'ArrowRight' ? 1 : -1)]
        const cards = next ? [...next.querySelectorAll<HTMLElement>('.card')] : []
        if (cards.length) {
          e.preventDefault()
          cards[Math.min(ri, cards.length - 1)].focus()
        }
        return
      }
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
      const items = [
        ...(scope?.querySelectorAll<HTMLElement>(surface === 'tab' ? '.card' : '.row') ?? []),
      ]
      const i = items.indexOf(t) + (e.key === 'ArrowDown' ? 1 : -1)
      if (items[i]) {
        e.preventDefault()
        items[i].focus()
      }
    }
  })

  /** A card let go over column `to`, moved there from the keyboard, or moved from its menu. Onto
   * Done it opens the Close card dialog, and focus comes back to the card when the dialog shuts. */
  async function dropCard(id: string, to: Status, into: readonly Status[] = columns()) {
    refocus = id
    const result = await store.drop(id, to, into)
    if (result === 'ask') {
      refocus = null
      closeOpened(cardSelector(id))
    }
    render()
    refocus = null
  }

  const columnAt = (x: number, y: number) =>
    document.elementFromPoint(x, y)?.closest<HTMLElement>('#board .column') ?? null
  function target(x: number, y: number) {
    if (!drag) return
    const col = columnAt(x, y)
    const over = col && col.dataset.status !== drag.from ? col : null
    if (over === drag.over) return
    drag.over?.classList.remove('is-drop-target')
    over?.classList.add('is-drop-target')
    drag.over = over
  }
  /** Scrolls the board while the pointer is near its edges, faster the nearer it is. */
  function autoScroll() {
    const board = $('board')
    if (!drag?.ghost || !board) return
    const r = board.getBoundingClientRect()
    const step = (d: number) => Math.ceil((Math.min(EDGE, Math.max(0, d)) / EDGE) * EDGE_SPEED)
    const dx =
      drag.x < r.left + EDGE
        ? -step(r.left + EDGE - drag.x)
        : drag.x > r.right - EDGE
          ? step(drag.x - (r.right - EDGE))
          : 0
    const dy =
      drag.y < r.top + EDGE
        ? -step(r.top + EDGE - drag.y)
        : drag.y > r.bottom - EDGE
          ? step(drag.y - (r.bottom - EDGE))
          : 0
    if (dx || dy) {
      board.scrollBy(dx, dy)
      target(drag.x, drag.y)
    }
    drag.raf = requestAnimationFrame(autoScroll)
  }
  function startDrag(e: PointerEvent) {
    const d = drag!
    const r = d.card.getBoundingClientRect()
    const ghost = d.card.cloneNode(true) as HTMLElement
    ghost.removeAttribute('data-open')
    ghost.classList.add('drag-ghost')
    ghost.setAttribute('aria-hidden', 'true')
    ghost.style.width = `${r.width}px`
    d.dx = d.x0 - r.left
    d.dy = d.y0 - r.top
    d.ghost = ghost
    document.body.append(ghost)
    document.body.classList.add('is-dragging')
    d.card.classList.add('is-dragging')
    try {
      d.card.setPointerCapture(e.pointerId)
    } catch {}
    d.raf = requestAnimationFrame(autoScroll)
  }
  function endDrag(dropIt: boolean) {
    const d = drag
    drag = null
    if (!d) return
    if (d.ghost) {
      cancelAnimationFrame(d.raf)
      d.ghost.remove()
      d.card.classList.remove('is-dragging')
      d.over?.classList.remove('is-drop-target')
      document.body.classList.remove('is-dragging')
      swallowUntil = performance.now() + 400
    }
    const to = dropIt && d.ghost ? (d.over?.dataset.status as Status | undefined) : undefined
    if (to) void dropCard(d.id, to)
    else if (boardDirty) render()
    boardDirty = false
  }

  if (surface === 'sidebar') {
    const frame = $('list-view')
    const toTop = $('scroll-top')
    const toBottom = $('scroll-bottom')
    if (frame && toTop && toBottom) attachVScroll(frame, toTop, toBottom)
  }

  if (surface === 'tab') {
    const frame = $('board-frame')
    const board = $('board')
    const toStart = $('scroll-start')
    const toEnd = $('scroll-end')
    if (frame && board && toStart && toEnd) attachHScroll(frame, board, toStart, toEnd)
    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || drag || store.busy || state.moving || state.closing) return
      const card = (e.target as HTMLElement).closest<HTMLElement>('#board .card[data-open]')
      const c = card ? byId(store.everyCard(), card.dataset.open!) : undefined
      if (!card || !c) return
      drag = {
        id: c.id,
        from: c.status,
        card,
        x0: e.clientX,
        y0: e.clientY,
        x: e.clientX,
        y: e.clientY,
        dx: 0,
        dy: 0,
        ghost: null,
        over: null,
        raf: 0,
      }
    })
    document.addEventListener('pointermove', (e) => {
      if (!drag) return
      drag.x = e.clientX
      drag.y = e.clientY
      if (!drag.ghost) {
        if (Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) < DRAG_START) return
        startDrag(e)
      }
      drag.ghost!.style.transform = `translate(${e.clientX - drag.dx}px, ${e.clientY - drag.dy}px)`
      target(e.clientX, e.clientY)
    })
    document.addEventListener('pointerup', () => endDrag(true))
    document.addEventListener('pointercancel', () => endDrag(false))
    // The click a drag ends with is not a click on the card.
    document.addEventListener(
      'click',
      (e) => {
        if (performance.now() < swallowUntil) {
          swallowUntil = 0
          e.preventDefault()
          e.stopPropagation()
        }
      },
      true,
    )
  }

  // The person's choices, kept for the next time the page opens.
  pick = createPick(surface, await stored<Follow | undefined>(FOLLOW_KEY, isFollow, undefined))
  ui.phases = await stored('phases', isPhaseChoices, {})
  ui.filters = await stored('filters', isFilterSets, {})
  ui.archived = await stored('showArchived', isBool, false)
  ui.tab = await stored(`${surface}.tab`, isTab, 'active')
  ui.sort = parseSort(await stored(SORT_KEY, isSortValue, '')) ?? DEFAULT_SORT
  await folds.load()
  const archivedBox = $<HTMLInputElement>('archived')
  if (archivedBox) archivedBox.checked = ui.archived
  try {
    orca.storage.onDidChange(async ({ key }) => {
      if (key === FOLLOW_KEY) pick.replace(await stored(FOLLOW_KEY, isFollow, pick.value))
      else if (key === 'phases') ui.phases = await stored('phases', isPhaseChoices, {})
      else if (key === 'filters') ui.filters = await stored('filters', isFilterSets, {})
      else if (key === SORT_KEY)
        ui.sort = parseSort(await stored(SORT_KEY, isSortValue, '')) ?? DEFAULT_SORT
      else if (key === folds.key) await folds.load()
      else if (key === 'showArchived') {
        ui.archived = await stored('showArchived', isBool, false)
        if (archivedBox) archivedBox.checked = ui.archived
      } else return
      render()
    })
  } catch {}

  orca.plugin.on('kanban.changed', (e) => void store.changed(e.mtime, e.board))
  orca.plugin.on('kanban.agents.changed', (e) => store.agentsChanged(e))
  // Another workspace in focus may show another board; a bound tab keeps its own.
  let workspaceId: string | undefined
  try {
    if (!store.bound)
      orca.on('workspace.changed', (e) => {
        const id = e.context?.workspaceId
        if (id !== undefined && id === workspaceId) return
        workspaceId = id
        void store.changed(-1)
      })
  } catch {}
  // The one place the board file is checked: each poll resolves the board again (a bound tab by its
  // root, else the focused workspace's), so a change of which board a folder belongs to shows too.
  const poll = () => {
    orca.plugin
      .request('kanban.mtime', store.bound ? { root: store.bound } : undefined)
      .then((a) => store.changed(a.mtime, a.board, true))
      .catch(() => {})
  }
  setInterval(() => {
    if (!document.hidden) poll()
  }, POLL_MS)
  // The live state of the board's sessions: read when the board loads or changes (ui/store.ts), and
  // while the page is visible and a session may be running. Between reads, a terminal agent's state
  // change shows at once.
  const pollLive = () => {
    if (!document.hidden && store.needsLive) void store.loadLive()
  }
  setInterval(pollLive, LIVE_POLL_MS)
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) poll()
    pollLive()
  })
  try {
    orca.on('agent.status.changed', (e) => store.agentStatus(e))
  } catch {}

  // The card that was open comes back with the first paint of the board, not after it, when the
  // same board is still in focus.
  const reopen = await stored(openKey, isOpen, null)
  if (reopen) state.openId = reopen.id
  render()
  // The panel's footer and setup card, and the no-board screen's steps, depend on it.
  void store.loadAgents()
  await store.load()
  if (reopen && state.cards && (!state.detail || state.board?.file !== reopen.board)) {
    store.closeDetail()
    save(openKey, null)
  }
}
