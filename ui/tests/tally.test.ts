// What counts every card, done and archived ones included, from the active cards and the archive's
// summary (its counts by project and phase, and its repos): progress, phase steps, the project list,
// following a workspace, deps and the done columns before the archive loads.
import { assert, test } from 'orca/testing'
import { createPick } from '../follow'
import {
  phaseSteps,
  placedRows,
  progress,
  projectForWorkspace,
  projectsOf,
  rowsIn,
  unmetDeps,
  type Card,
  type Status,
  type Tally,
} from '../model'
import { columnHtml, detailHtml, summaryHtml, type DetailState } from '../view'

const card = (id: string, status: Status, extra: Partial<Card> = {}): Card => ({
  id,
  project: id.replace(/-\d+$/, ''),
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

const tally: Tally = {
  counts: [
    ['web', null, 2, 1],
    ['web', 1, 3, 0],
    ['shop', null, 4, 0],
  ],
  repos: { shop: { 'shop-api': 4 }, web: { site: 2 } },
}

test('progress adds the archive rows: archived cards count in neither part', () => {
  const p = progress(
    [card('web-1', 'pending'), card('web-2', 'review')],
    rowsIn(tally.counts, 'web'),
  )
  assert.deepEqual([p.done, p.total, p.percent], [5, 7, 71])
  assert.equal(p.counts.archived, 1)
  assert.match(summaryHtml([card('web-1', 'pending')], rowsIn(tally.counts, 'web')), /5 of 6 done/)
})

test('phase steps count the archive in each phase; a row without a phase counts in the phase the project opens on', () => {
  const phases = [
    { n: 1, name: 'One' },
    { n: 2, name: 'Two' },
  ]
  const v = { phases, current: 2, key: 'f#web', project: 'web' }
  const rows = placedRows(rowsIn(tally.counts, 'web'), v)
  assert.deepEqual(rows, [
    ['web', 2, 2, 1],
    ['web', 1, 3, 0],
  ])
  const steps = phaseSteps(phases, 2, [card('web-9', 'pending', { phase: 2 })], rows)
  assert.deepEqual(
    steps.map((s) => [s.n, s.state, s.done, s.total]),
    [
      [1, 'done', 3, 3],
      [2, 'current', 2, 3],
    ],
  )
})

test('the projects and the project a workspace follows take the archive', () => {
  const active = [card('web-1', 'pending', { repo: 'site' })]
  assert.deepEqual(projectsOf(active), ['web'])
  assert.deepEqual(projectsOf(active, tally), ['shop', 'web'])
  assert.equal(
    projectForWorkspace(active, { folder: null, repo: 'shop-api' }, tally).project,
    'shop',
  )
  assert.equal(projectForWorkspace(active, { folder: null, repo: 'shop-ui' }, tally).by, 'family')
  assert.equal(projectForWorkspace(active, { folder: 'shop', repo: null }, tally).by, 'folder')
  // shop's cards are all in the archive, so a repo web's cards name wins over the folder.
  assert.equal(projectForWorkspace(active, { folder: 'shop', repo: 'site' }, tally).project, 'web')
  const pick = createPick('sidebar')
  pick.seen({ root: '/w', repo: 'shop-api', cards: active, tally, board: true })
  assert.equal(pick.project(active, tally), 'shop')
  assert.equal(pick.project(active), '')
})

test('deps follow what the CLI tells (unmet), else the cards at hand', () => {
  const c = card('web-2', 'pending', { deps: ['web-1', 'web-3'] })
  assert.deepEqual(unmetDeps([card('web-1', 'done')], c), ['web-3'])
  assert.deepEqual(unmetDeps([], { ...c, unmet: ['web-3'] }), ['web-3'])
})

test('a done column before the archive loads shows the summary count, folded or loading', () => {
  const opts = { showAll: false, project: false, openId: null }
  const folded = columnHtml([], 'done', [], { ...opts, collapsed: true, count: 12 })
  assert.match(folded, /<span class="n">12<\/span>/)
  assert.match(folded, /12 cards hidden/)
  const loading = columnHtml([], 'done', [], { ...opts, count: 12, loading: true })
  assert.match(loading, /aria-busy="true"/)
  assert.equal((loading.match(/class="sk-card"/g) ?? []).length, 3)
  assert.ok(!loading.includes('No cards'))
  assert.match(columnHtml([], 'done', [], { ...opts, count: 0, loading: true }), /No cards/)
})

test('the detail names a dep or parent in the archive from the cards it links', () => {
  const detail: DetailState = {
    busy: false,
    pending: null,
    noteDraft: '',
    mod: 'Ctrl',
    surface: 'sidebar',
    statuses: ['pending', 'progress', 'review', 'blocked', 'done', 'archived'],
    canSend: true,
  }
  const c = card('web-2', 'pending', {
    deps: ['web-1'],
    parent: 'web-3',
    unmet: [],
    linkCards: [
      { id: 'web-1', title: 'Shipped', status: 'done' },
      { id: 'web-3', title: 'Epic', status: 'archived' },
    ],
  })
  const html = detailHtml([c], c, detail)
  assert.match(html, /data-open="web-1" title="Shipped"/)
  assert.match(html, /data-open="web-3" title="Epic"/)
  assert.ok(!html.includes('Not on the board'))
  assert.match(html, /Deps <span class="n">1\/1<\/span>/)
})
