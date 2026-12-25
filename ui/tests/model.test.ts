// The list logic both surfaces share: the done cap, dependencies, search, progress and dates.
import { assert, test } from 'orca/testing'
import {
  byIdOrder,
  filterCards,
  filtersInForce,
  isFiltering,
  DEFAULT_SORT,
  flipSort,
  isDefaultSort,
  naturalSort,
  parseSort,
  sortValue,
  NO_FILTERS,
  sortCards,
  sortInForce,
  sortFieldsFor,
  toggled,
  ticketChoices,
  filterScope,
  isFilterSets,
  whoChoices,
  boardColumns,
  defaultPhase,
  projectForRepo,
  projectForWorkspace,
  familyOf,
  isPhaseChoices,
  type PhaseChoices,
  phaseChoice,
  phaseSteps,
  rememberPhase,
  stepBeside,
  toggleAllPhases,
  capped,
  collapsedOf,
  DONE_LIMIT,
  friendlyDate,
  isCollapsed,
  matches,
  neighbour,
  newest,
  progress,
  projectHue,
  STATUSES,
  toggleCollapsed,
  unmetDeps,
  type Card,
  type Collapsed,
  type Status,
  rootOfPlaceholder,
} from '../model'

const card = (id: string, status: Status, extra: Partial<Card> = {}): Card => ({
  id,
  project: 'web',
  title: `Card ${id}`,
  status,
  model: null,
  ref: null,
  repo: null,
  deps: [],
  check: null,
  parent: null,
  notes: [],
  verdict: null,
  ...extra,
})
const noted = (id: string, at: string) =>
  card(id, 'done', {
    notes: [
      { at: '2026-01-01 00:00', text: 'old' },
      { at, text: 'last' },
    ],
  })

test('done shows the newest 20 by last-note date, then all on request', () => {
  const list = Array.from({ length: 25 }, (_, i) =>
    noted(`web-${i}`, `2026-12-${String(i + 1).padStart(2, '0')} 10:00`),
  )
  const { shown, hidden } = capped('done', list, false)
  assert.equal(shown.length, DONE_LIMIT)
  assert.equal(hidden, 5)
  assert.equal(shown[0].id, 'web-24')
  assert.equal(shown[19].id, 'web-5')
  assert.equal(capped('done', list, true).shown.length, 25)
  // Other statuses are never capped and keep file order.
  const pending = list.map((c) => ({ ...c, status: 'pending' as Status }))
  assert.equal(capped('pending', pending, false).shown[0].id, 'web-0')
})

test('equal last-note dates keep the newest file position first; no notes go last', () => {
  const ids = newest([
    noted('a', '2026-12-01 10:00'),
    card('b', 'done'),
    noted('c', '2026-12-01 10:00'),
  ]).map((c) => c.id)
  assert.deepEqual(ids, ['c', 'a', 'b'])
})

test('a dependency counts as met only when the board has it done', () => {
  const all = [
    card('a', 'done'),
    card('b', 'review'),
    card('c', 'pending', { deps: ['a', 'b', 'zz-1'] }),
  ]
  assert.deepEqual(unmetDeps(all, all[2]), ['b', 'zz-1'])
})

test('search matches id, title, ref, repo and model, ignoring case', () => {
  const c = card('web-7', 'pending', {
    title: 'Switch production',
    ref: 'ACME-2310',
    repo: 'site-compose',
    model: 'sonnet',
  })
  for (const q of ['WEB-7', 'production', 'acme-2310', 'compose', 'SONNET', '  '])
    assert.ok(matches(c, q), q)
  assert.equal(matches(c, 'nothing'), false)
  // A ref matches as stored and as its label shows it.
  const pr = card('web-8', 'pending', { ref: 'https://github.com/acme/web/pull/56/files' })
  for (const q of ['pull/56', 'acme/web#56']) assert.ok(matches(pr, q), q)
})

test('progress leaves archived cards out of both parts', () => {
  const p = progress([
    card('a', 'done'),
    card('b', 'done'),
    card('c', 'pending'),
    card('d', 'archived'),
    card('e', 'review'),
  ])
  assert.deepEqual([p.done, p.total, p.percent], [2, 4, 50])
  assert.equal(progress([]).percent, 0)
})

test('a project keeps its colour', () => {
  assert.equal(projectHue('web'), projectHue('web'))
  assert.ok(projectHue('orca') >= 0 && projectHue('orca') < 8)
})

test('note dates read as today, yesterday or a short date', () => {
  const now = new Date(2026, 11, 10, 18, 0)
  assert.equal(friendlyDate('2026-12-10 15:56', now), 'Today 15:56')
  assert.equal(friendlyDate('2026-12-09 09:05', now), 'Yesterday 09:05')
  assert.equal(friendlyDate('2026-11-30 09:05', now), 'Nov 30 09:05')
  assert.equal(friendlyDate('2025-11-30 09:05', now), 'Nov 30 2025 09:05')
  assert.equal(friendlyDate('soon', now), 'soon')
})

test("the tab shows the board's own columns; Shift+arrow walks to the one beside", () => {
  const fewer: Status[] = ['pending', 'progress', 'review', 'done', 'archived']
  assert.deepEqual(boardColumns(fewer, false), ['pending', 'progress', 'review', 'done'])
  assert.deepEqual(boardColumns(fewer, true), fewer)
  const studio = boardColumns(STATUSES, false)
  assert.equal(neighbour(studio, 'review', 1), 'blocked')
  assert.equal(neighbour(boardColumns(fewer, false), 'review', 1), 'done')
  assert.equal(neighbour(studio, 'pending', -1), null)
  assert.equal(neighbour(studio, 'done', 1), null)
  assert.equal(neighbour(studio, 'archived', -1), null)
})

test('folded groups and columns are kept per board; a board with none folded drops out', () => {
  const studio = '/work/studio/.kanban.json'
  const arcade = '/work/arcade/.kanban.json'
  let map: Collapsed = {}
  map = toggleCollapsed(map, studio, 'done')
  map = toggleCollapsed(map, arcade, 'review')
  map = toggleCollapsed(map, studio, 'pending')
  assert.deepEqual(map, { [studio]: ['pending', 'done'], [arcade]: ['review'] })
  assert.deepEqual([...collapsedOf(map, studio)], ['pending', 'done'])
  assert.equal(collapsedOf(map, null).size, 0)
  map = toggleCollapsed(map, arcade, 'review')
  assert.deepEqual(map, { [studio]: ['pending', 'done'] })
  // What storage hands back is checked before use.
  assert.ok(isCollapsed(JSON.parse(JSON.stringify(map))))
  assert.equal(isCollapsed({ [studio]: ['nope'] }), false)
  assert.equal(isCollapsed(['done']), false)
})

const phs = [
  { n: 1, name: 'A' },
  { n: 2, name: 'B' },
  { n: 3, name: 'C' },
  { n: 4, name: 'D' },
]
const pc = (id: string, status: Status, phase: number) => ({ ...card(id, status), phase })

test('phase states: done when every card is done or archived, current beats done, the rest not started', () => {
  const cards = [
    pc('a', 'done', 1),
    pc('b', 'archived', 1),
    pc('c', 'done', 2),
    pc('d', 'pending', 2),
    pc('e', 'done', 3),
  ]
  assert.deepEqual(
    phaseSteps(phs, 3, cards).map((p) => p.state),
    ['done', 'todo', 'current', 'todo'],
  )
  const steps = phaseSteps(phs, 2, cards)
  assert.deepEqual(
    steps.map((p) => p.state),
    ['done', 'current', 'done', 'todo'],
  )
  assert.deepEqual([steps[0].done, steps[0].total, steps[0].percent], [1, 1, 100])
  assert.deepEqual([steps[1].done, steps[1].total, steps[1].percent], [1, 2, 50])
  // A phase with no cards is not done.
  assert.equal(steps[3].state, 'todo')
  assert.equal(
    phaseSteps(phs, null, cards).some((p) => p.state === 'current'),
    false,
  )
})

test('the phase on show defaults to the current one and follows the remembered choice', () => {
  assert.equal(defaultPhase(phs, 3), 3)
  assert.equal(defaultPhase(phs, null), 1)
  assert.equal(defaultPhase(phs, 9), 1)
  assert.equal(phaseChoice(phs, 3, undefined), 3)
  assert.equal(phaseChoice(phs, 3, 2), 2)
  assert.equal(phaseChoice(phs, 3, 'all'), 'all')
  // A remembered phase the board no longer has falls back to the default.
  assert.equal(phaseChoice(phs, 3, 9), 3)
  assert.equal(phaseChoice([], null, 2), null)
})

test('remembered choices are kept per board and read back only when well formed', () => {
  const a = rememberPhase({}, '/a/.kanban.json', 2)
  const b = rememberPhase(a, '/b/.kanban.json', 'all')
  assert.deepEqual<PhaseChoices>(b, { '/a/.kanban.json': 2, '/b/.kanban.json': 'all' })
  assert.equal(phaseChoice(phs, 3, b['/a/.kanban.json']), 2)
  assert.equal(phaseChoice(phs, 3, b['/b/.kanban.json']), 'all')
  assert.equal(phaseChoice(phs, 3, b['/c/.kanban.json']), 3)
  assert.ok(isPhaseChoices(b) && isPhaseChoices({}))
  assert.equal(isPhaseChoices({ x: 'nope' }), false)
  assert.equal(isPhaseChoices({ x: 1.5 }), false)
  assert.equal(isPhaseChoices([1]), false)
})

test('the board name toggles the all-phases view and back to the default phase; arrows stop at the ends', () => {
  assert.equal(toggleAllPhases(2, phs, 3), 'all')
  assert.equal(toggleAllPhases('all', phs, 3), 3)
  assert.equal(toggleAllPhases('all', [], null), 'all')
  assert.equal(stepBeside(phs, 2, 'ArrowRight'), 3)
  assert.equal(stepBeside(phs, 2, 'ArrowLeft'), 1)
  assert.equal(stepBeside(phs, 1, 'ArrowLeft'), 1)
  assert.equal(stepBeside(phs, 4, 'ArrowRight'), 4)
  assert.equal(stepBeside(phs, 2, 'Home'), 1)
  assert.equal(stepBeside(phs, 2, 'End'), 4)
})

test('a tab placeholder names its root only as an absolute path in JSON', () => {
  assert.equal(
    rootOfPlaceholder('{\n  "root": "/home/me/projects",\n  "about": "x"\n}\n'),
    '/home/me/projects',
  )
  for (const root of ['C:\\Users\\me\\app', 'd:/app', '\\\\server\\share\\app'])
    assert.equal(rootOfPlaceholder(JSON.stringify({ root })), root)
  for (const text of [
    '',
    '{"root": "C:app"}',
    '# Opens in the Agent Kanban tab',
    '{"root": "relative"}',
    '{"root": 3}',
    'null',
    '[]',
  ])
    assert.equal(rootOfPlaceholder(text), undefined)
})

test('a repo picks the project whose cards name it most often, comma-separated repos included', () => {
  const cards = [
    card('web-1', 'done', { repo: 'site-backend' }),
    card('web-2', 'pending', { repo: 'site-compose, site-backend' }),
    card('web-3', 'archived', { repo: 'SITE-Backend,acme-django' }),
    card('o-1', 'progress', { project: 'orca', repo: 'agent-kanban' }),
    card('o-2', 'pending', { project: 'orca', repo: 'site-backend' }),
    card('t-1', 'pending', { project: 'pantry', repo: null }),
  ]
  assert.deepEqual(projectForRepo(cards, 'site-backend'), { project: 'web', tied: [] })
  assert.deepEqual(projectForRepo(cards, 'acme-django'), { project: 'web', tied: [] })
  assert.deepEqual(projectForRepo(cards, 'agent-kanban'), { project: 'orca', tied: [] })
  // A repo named inside another one's name is not that repo.
  assert.deepEqual(projectForRepo(cards, 'site'), { project: null, tied: [] })
  assert.deepEqual(projectForRepo(cards, 'projects'), { project: null, tied: [] })
  assert.deepEqual(projectForRepo(cards, null), { project: null, tied: [] })
  assert.deepEqual(projectForRepo(cards, ''), { project: null, tied: [] })
})

test('a repo two projects name equally often picks neither and names both', () => {
  const cards = [
    card('web-1', 'pending', { repo: 'shared' }),
    card('o-1', 'pending', { project: 'orca', repo: 'shared,agent-kanban' }),
    card('t-1', 'pending', { project: 'pantry', repo: 'other' }),
  ]
  assert.deepEqual(projectForRepo(cards, 'shared'), { project: null, tied: ['orca', 'web'] })
  // One more card breaks the tie.
  assert.deepEqual(
    projectForRepo([...cards, card('web-2', 'done', { repo: 'shared' })], 'shared'),
    {
      project: 'web',
      tied: [],
    },
  )
})

// A board's shape: pantry's cards name pantry-webapp-nextjs, web's the site and acme repos, orca's agent-kanban.
const BOARD = [
  card('pantry-1', 'pending', { project: 'pantry', repo: 'pantry-webapp-nextjs' }),
  card('web-1', 'done', { repo: 'site-backend' }),
  card('web-2', 'done', { repo: 'site-backend, site-compose' }),
  card('web-3', 'done', { repo: 'acme-ansible,acme-django' }),
  card('orca-1', 'progress', { project: 'orca', repo: 'agent-kanban' }),
  card('orca-2', 'done', { project: 'orca', repo: 'orca-board-plugin' }),
]

test("signal 1, the folder below the board's root: pantry/pantry-workspace picks pantry, though no card names its repo", () => {
  assert.deepEqual(projectForWorkspace(BOARD, { folder: 'pantry', repo: 'pantry-workspace' }), {
    project: 'pantry',
    tied: [],
    by: 'folder',
  })
  // A folder that names no project goes on to the next signal.
  assert.deepEqual(projectForWorkspace(BOARD, { folder: 'acme', repo: 'site-backend' }), {
    project: 'web',
    tied: [],
    by: 'repo',
  })
})

test("signal 1 passes over a folder's project with no open cards: the repo or its family picks, and with neither the folder still does", () => {
  // shop's cards are all finished; web holds the open work in the shop-api and market-api repos.
  const board = [
    card('shop-1', 'done', { project: 'shop', repo: 'shop-api' }),
    card('shop-2', 'archived', { project: 'shop' }),
    card('web-1', 'progress', { repo: 'shop-api' }),
    card('web-2', 'pending', { repo: 'shop-api,market-api' }),
  ]
  assert.deepEqual(projectForWorkspace(board, { folder: 'shop', repo: 'shop-api' }), {
    project: 'web',
    tied: [],
    by: 'repo',
  })
  assert.deepEqual(projectForWorkspace(board, { folder: 'shop', repo: 'market-workspace' }), {
    project: 'web',
    tied: [],
    by: 'family',
  })
  for (const repo of ['notes', null])
    assert.deepEqual(projectForWorkspace(board, { folder: 'shop', repo }), {
      project: 'shop',
      tied: [],
      by: 'folder',
    })
  // An open card puts the folder's project first again, whatever the repo picks.
  for (const status of ['pending', 'progress', 'review', 'blocked'] as const)
    assert.deepEqual(
      projectForWorkspace([...board, card('shop-3', status, { project: 'shop' })], {
        folder: 'shop',
        repo: 'shop-api',
      }),
      { project: 'shop', tied: [], by: 'folder' },
    )
})

test('signal 2, the repo: a site-backend worktree picks web, the agent-kanban folder picks orca', () => {
  assert.deepEqual(projectForWorkspace(BOARD, { folder: null, repo: 'site-backend' }), {
    project: 'web',
    tied: [],
    by: 'repo',
  })
  assert.deepEqual(projectForWorkspace(BOARD, { folder: null, repo: 'agent-kanban' }), {
    project: 'orca',
    tied: [],
    by: 'repo',
  })
})

test("signal 3, the repo family: a new site-workspace no card names picks web from web's site-* repos", () => {
  assert.equal(familyOf('site-workspace'), 'site')
  assert.equal(familyOf('projects'), 'projects')
  assert.deepEqual(projectForWorkspace(BOARD, { folder: 'site', repo: 'site-workspace' }), {
    project: 'web',
    tied: [],
    by: 'family',
  })
  // A family that is a project's name picks it too.
  assert.deepEqual(projectForWorkspace(BOARD, { folder: null, repo: 'pantry-ansible' }), {
    project: 'pantry',
    tied: [],
    by: 'family',
  })
})

test('no signal names one project: studio/projects itself, and a repo two projects name equally whose family names both', () => {
  assert.deepEqual(projectForWorkspace(BOARD, { folder: null, repo: 'projects' }), {
    project: null,
    tied: [],
    by: null,
  })
  const tie = [
    ...BOARD,
    card('pantry-2', 'pending', { project: 'pantry', repo: 'shared-lib' }),
    card('web-9', 'pending', { repo: 'shared-lib' }),
  ]
  assert.deepEqual(projectForWorkspace(tie, { folder: null, repo: 'shared-lib' }), {
    project: null,
    tied: ['pantry', 'web'],
    by: null,
  })
  // A tie on the repo still lets a single-project family pick.
  const famTie = [...BOARD, card('orca-9', 'pending', { project: 'orca', repo: 'site-backend' })]
  assert.deepEqual(projectForRepo(famTie, 'site-backend'), { project: 'web', tied: [] })
})

// Sort and filter.
const ids = (list: readonly Card[]) => list.map((c) => c.id)
const at = (when: string) => [{ at: when, text: 'note' }]

const ASC = (by: 'id' | 'size' | 'activity') => ({ by, desc: false })
const DESC = (by: 'id' | 'size' | 'activity') => ({ by, desc: true })

test('ID orders by project, then card number numerically, either way', () => {
  const list = ['vv-40', 'tct-1', 'bac-88', 'red-18', 'bac-86', 'bac-9'].map((id) =>
    card(id, 'pending'),
  )
  const up = ['bac-9', 'bac-86', 'bac-88', 'red-18', 'tct-1', 'vv-40']
  assert.deepEqual(ids(sortCards(list, ASC('id'))), up)
  assert.deepEqual(ids(sortCards(list, DESC('id'))), [...up].reverse())
  assert.equal(byIdOrder(card('web-2', 'pending'), card('web-10', 'pending')) < 0, true)
})

test('Size goes smallest or largest first, with cards without a size last both ways', () => {
  const list = [
    card('web-1', 'pending', { size: 'M' }),
    card('web-2', 'pending'),
    card('web-3', 'pending', { size: 'XS' }),
    card('web-4', 'pending', { size: 'XL' }),
    card('web-5', 'pending', { size: 'M' }),
  ]
  assert.deepEqual(ids(sortCards(list, ASC('size'))), ['web-3', 'web-1', 'web-5', 'web-4', 'web-2'])
  assert.deepEqual(ids(sortCards(list, DESC('size'))), [
    'web-4',
    'web-1',
    'web-5',
    'web-3',
    'web-2',
  ])
})

test('Activity puts the newest or the oldest note first; done and archived keep their order whatever the sort', () => {
  const list = [
    card('web-1', 'pending', { notes: at('2026-12-01 10:00') }),
    card('web-2', 'progress', { notes: at('2026-12-03 10:00') }),
    card('web-3', 'done', { notes: at('2026-12-01 10:00'), size: 'XL' }),
    card('web-4', 'pending'),
    card('web-5', 'done', { notes: at('2026-12-05 10:00'), size: 'XS' }),
  ]
  assert.deepEqual(ids(sortCards(list, DESC('activity'))), [
    'web-2',
    'web-1',
    'web-4',
    'web-3',
    'web-5',
  ])
  assert.deepEqual(ids(sortCards(list, ASC('activity'))), [
    'web-4',
    'web-1',
    'web-2',
    'web-3',
    'web-5',
  ])
  for (const by of ['id', 'size', 'activity'] as const)
    for (const sort of [ASC(by), DESC(by)])
      assert.deepEqual(
        ids(sortCards(list, sort).filter((c) => c.status === 'done')),
        ['web-3', 'web-5'],
        sortValue(sort),
      )
})

test('a field starts in its natural order: ID ascending, smallest first, newest first', () => {
  assert.deepEqual(naturalSort('id'), ASC('id'))
  assert.deepEqual(naturalSort('size'), ASC('size'))
  assert.deepEqual(naturalSort('activity'), DESC('activity'))
  assert.deepEqual(DEFAULT_SORT, ASC('id'))
  assert.ok(isDefaultSort(ASC('id')) && !isDefaultSort(DESC('id')) && !isDefaultSort(ASC('size')))
  assert.deepEqual(flipSort(DESC('activity')), ASC('activity'))
})

test('storage keeps a sort as text and reads back only what it wrote', () => {
  for (const by of ['id', 'size', 'activity'] as const)
    for (const sort of [ASC(by), DESC(by)]) assert.deepEqual(parseSort(sortValue(sort)), sort)
  assert.equal(sortValue(DESC('size')), 'size desc')
  for (const old of ['id', 'small', 'large', 'recent', 'size up', null, 3, { by: 'id' }])
    assert.equal(parseSort(old), null, String(old))
})

test('with sizes off the Size sort reads as ID ascending and a size filter is ignored; both stay as set', () => {
  assert.deepEqual(sortInForce(DESC('size'), false), DEFAULT_SORT)
  assert.deepEqual(sortInForce(DESC('size'), true), DESC('size'))
  assert.deepEqual(sortInForce(ASC('activity'), false), ASC('activity'))
  const f = { ...NO_FILTERS, sizes: ['XS' as const], who: ['opus'] }
  assert.deepEqual(filtersInForce(f, false), { ...NO_FILTERS, who: ['opus'] })
  assert.equal(filtersInForce(f, true), f)
  assert.deepEqual(
    sortFieldsFor(false).map((s) => s.id),
    ['id', 'activity'],
  )
  assert.deepEqual(
    sortFieldsFor(true).map((s) => s.id),
    ['id', 'size', 'activity'],
  )
})

test('the filters keep the sizes and models checked, No size and No model included, and the ready cards', () => {
  const all = [
    card('web-1', 'done'),
    card('web-2', 'pending', { size: 'S', model: 'you', deps: ['web-1'] }),
    card('web-3', 'pending', { size: 'XL', model: 'opus', deps: ['web-2'] }),
    card('web-4', 'pending', { model: 'main' }),
    card('web-5', 'pending', { size: 'S', deps: ['web-99'] }),
    card('web-6', 'review', { deps: ['web-1'] }),
    card('web-7', 'pending', { deps: ['web-1', 'web-6'] }),
    card('web-8', 'pending', { deps: ['web-6', 'web-2'] }),
  ]
  const keep = (f: Partial<typeof NO_FILTERS>) =>
    ids(filterCards(all, all, { ...NO_FILTERS, ...f }))
  assert.deepEqual(keep({}), ids(all))
  assert.deepEqual(keep({ sizes: ['S'] }), ['web-2', 'web-5'])
  assert.deepEqual(keep({ sizes: ['XL', ''] }), [
    'web-1',
    'web-3',
    'web-4',
    'web-6',
    'web-7',
    'web-8',
  ])
  assert.deepEqual(keep({ who: ['you', 'main'] }), ['web-2', 'web-4'])
  assert.deepEqual(keep({ who: [''] }), ['web-1', 'web-5', 'web-6', 'web-7', 'web-8'])
  // Every dependency done or in review; an id the board does not know is neither.
  assert.deepEqual(keep({ ready: true }), ['web-1', 'web-2', 'web-4', 'web-6', 'web-7'])
  assert.deepEqual(keep({ sizes: ['S'], ready: true }), ['web-2'])
  assert.equal(isFiltering(NO_FILTERS), false)
  assert.equal(isFiltering({ ...NO_FILTERS, ready: true }), true)
})

test('the ticket filter keeps the cards whose ref shows that label, a URL and a key alike', () => {
  const all = [
    card('web-1', 'pending', { ref: 'ACME-1' }),
    card('web-2', 'done', { ref: 'https://acme.atlassian.net/browse/ACME-1' }),
    card('web-3', 'pending', { ref: 'ACME-12' }),
    card('web-4', 'pending'),
  ]
  const keep = (tickets: string[]) => ids(filterCards(all, all, { ...NO_FILTERS, tickets }))
  assert.deepEqual(keep(['ACME-1']), ['web-1', 'web-2'])
  assert.deepEqual(keep(['ACME-1', 'ACME-12']), ['web-1', 'web-2', 'web-3'])
  assert.equal(isFiltering({ ...NO_FILTERS, tickets: ['ACME-1'] }), true)
})

test('Ticket offers the open cards, most cards first, six and any picked one until the rest opens', () => {
  let n = 0
  const on = (ref: string | null, status: Card['status'] = 'pending') =>
    card(`web-${++n}`, status, { ref })
  const list = [
    ...['A-10', 'A-2', 'A-3', 'A-4', 'A-5', 'A-6', 'A-7'].map((r) => on(`A${r}`)),
    on('AA-7', 'blocked'),
    on('https://acme.atlassian.net/browse/AA-7'),
    on('AA-3', 'review'),
    // Done and archived cards count for nothing, and offer no ticket of their own.
    on('AA-2', 'done'),
    on('AA-2', 'archived'),
    on('AA-99', 'done'),
    on(null),
  ]
  const six = ['AA-7', 'AA-3', 'AA-2', 'AA-4', 'AA-5', 'AA-6']
  assert.deepEqual(ticketChoices(list), { shown: six, more: 1, open: false })
  assert.deepEqual(ticketChoices(list, [], true), { shown: [...six, 'AA-10'], more: 1, open: true })
  // A picked ticket past the six shows, on an open card or not.
  assert.deepEqual(ticketChoices(list, ['AA-10']), {
    shown: [...six, 'AA-10'],
    more: 0,
    open: false,
  })
  assert.deepEqual(ticketChoices(list, ['AA-99']), {
    shown: [...six, 'AA-99'],
    more: 1,
    open: false,
  })
  assert.deepEqual(ticketChoices([on('AA-1', 'done')]), { shown: [], more: 0, open: false })
})

test('a set of filters belongs to one board and one project of it', () => {
  const web = filterScope('/a', ['api', 'web'], 'web')
  assert.notEqual(web, filterScope('/b', ['api', 'web'], 'web'))
  assert.notEqual(web, filterScope('/a', ['api', 'web'], 'api'))
  assert.notEqual(web, filterScope('/a', ['api', 'web'], ''))
  // A board's only project is in view whether or not it is picked.
  assert.equal(filterScope('/a', ['web'], ''), filterScope('/a', ['web'], 'web'))
})

test('stored filters are read back only in their own shape', () => {
  assert.equal(isFilterSets({}), true)
  assert.equal(isFilterSets({ '/a#web': { ...NO_FILTERS, tickets: ['ACME-1'] } }), true)
  for (const bad of [null, 'x', { a: null }, { a: { sizes: [], who: [] } }])
    assert.equal(isFilterSets(bad), false, JSON.stringify(bad))
  assert.equal(isFilterSets({ a: { ...NO_FILTERS, who: [1] } }), false)
})

test('Who offers you, then main, then the rest alphabetically, then No model when a card has none', () => {
  const list = [
    card('web-1', 'pending', { model: 'sonnet' }),
    card('web-2', 'pending', { model: 'main' }),
    card('web-3', 'pending', { model: 'haiku' }),
    card('web-4', 'pending', { model: 'you' }),
    card('web-5', 'pending', { model: 'sonnet' }),
  ]
  assert.deepEqual(whoChoices(list), ['you', 'main', 'haiku', 'sonnet'])
  assert.deepEqual(whoChoices([...list, card('web-6', 'pending')]), [
    'you',
    'main',
    'haiku',
    'sonnet',
    '',
  ])
  // A model still checked stays offered after its last card changed.
  assert.deepEqual(whoChoices(list.slice(0, 1), ['opus']), ['opus', 'sonnet'])
  assert.deepEqual(toggled(['a', 'b'], 'a'), ['b'])
  assert.deepEqual(toggled(['b'], 'a'), ['b', 'a'])
})
