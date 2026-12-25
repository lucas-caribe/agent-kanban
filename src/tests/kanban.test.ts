// A kanban board's phases: the list mapping (src/kanban.ts), and the worker reading them through the
// bundled CLI from a board with phased projects and from one written before phases.
import './testenv'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import type { Card } from '../protocol'
import { mapKanban } from '../kanban'
import { command } from './testenv'
import * as main from '../worker'

const card = (id: string, extra: Partial<Card> = {}): Card => ({
  id,
  project: id.split('-')[0],
  title: id,
  status: 'pending',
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

test('a kanban list maps each phased project to its phases and current one; a board without phases has no projects', () => {
  const phases = [
    { n: 1, name: 'Rebuild' },
    { n: 2, name: 'Switch' },
  ]
  const r = mapKanban({
    updated: 'u',
    cards: [card('web-1', { phase: 2 }), card('orca-1')],
    projects: { web: { phases, current: 2 } },
  })
  assert.deepEqual(r.projects, { web: { phases, current: 2 } })
  assert.deepEqual(
    r.cards.map((c) => [c.id, c.phase]),
    [
      ['web-1', 2],
      ['orca-1', undefined],
    ],
  )
  const old = mapKanban({ updated: null, cards: [card('web-1')] })
  assert.equal('projects' in old, false)
  assert.equal(old.updated, '')
})

test('a kanban list carries sizes only when the CLI says true, and each card keeps its size', () => {
  const on = mapKanban({ updated: 'u', sizes: true, cards: [card('web-1', { size: 'M' })] })
  assert.equal(on.sizes, true)
  assert.equal(on.cards[0].size, 'M')
  for (const sizes of [false, 'true', 1, null, undefined])
    assert.equal('sizes' in mapKanban({ updated: 'u', sizes, cards: [] }), false, String(sizes))
})

test('projects named constructor and __proto__ map as plain keys', () => {
  const json = JSON.parse(
    '{"updated":"u","cards":[],"projects":{"constructor":{"phases":[{"n":1,"name":"A"}],"current":1},"__proto__":{"phases":[{"n":1,"name":"B"}],"current":1}}}',
  )
  const r = mapKanban(json)
  assert.deepEqual(Object.keys(r.projects ?? {}).sort(), ['__proto__', 'constructor'])
  assert.equal(Object.getPrototypeOf(r.projects), Object.prototype)
  assert.equal(Object.hasOwn(r.projects ?? {}, '__proto__'), true)
  assert.equal(Object.getOwnPropertyDescriptor(r.projects, '__proto__')?.value.phases[0].name, 'B')
})

test('malformed phases drop out: a phase without a name, an unknown current, a project left with none, a fractional card phase', () => {
  const r = mapKanban({
    updated: 'u',
    cards: [card('web-1', { phase: 1.5 }), card('web-2', { phase: 1 })],
    projects: {
      web: { phases: [{ n: 1, name: 'A' }, { n: 2 }, 'x'], current: 7 },
      orca: { phases: [] },
      bad: { phases: 'no' },
    },
  })
  assert.deepEqual(r.projects, { web: { phases: [{ n: 1, name: 'A' }], current: null } })
  assert.equal('phase' in r.cards[0], false)
  assert.equal(r.cards[1].phase, 1)
})

const STORE = mkdtempSync(join(tmpdir(), 'kanban-phase-store-'))
const real = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) => main.default(orca, main.findCli(), STORE),
}
function boardAt(board: object): string {
  const dir = mkdtempSync(join(tmpdir(), 'kanban-phase-'))
  writeFileSync(
    join(STORE, 'registry.json'),
    JSON.stringify({ [realpathSync(dir)]: basename(dir) }),
  )
  writeFileSync(join(STORE, `${basename(dir)}.json`), JSON.stringify(board))
  return dir
}
const hostAt = (dir: string) =>
  mockHost({
    results: {
      'workspace.readContext': () => ({
        workspaceId: 'w',
        branch: '',
        displayName: 'w',
        terminals: [],
      }),
      'workspace.list': () => ({
        workspaces: [
          { id: 'w', kind: 'folder', name: 'w', path: dir, branch: null, hostId: 'local' },
        ],
        truncated: false,
      }),
    },
  })

test("the worker lists a kanban board's project phases and each card's phase through the CLI", async () => {
  const dir = boardAt({
    updated: 'u',
    projects: {
      web: {
        phases: [
          { n: 1, name: 'Rebuild' },
          { n: 2, name: 'Switch' },
        ],
        current: 2,
      },
    },
    cards: [
      { id: 'web-1', project: 'web', title: 'A', status: 'done', phase: 1, notes: [] },
      { id: 'orca-1', project: 'orca', title: 'B', status: 'pending', notes: [] },
    ],
  })
  const worker = await mountWorker(real, { host: hostAt(dir) })
  const list: any = await worker.request('kanban.list')
  assert.deepEqual(list.projects, {
    web: {
      phases: [
        { n: 1, name: 'Rebuild' },
        { n: 2, name: 'Switch' },
      ],
      current: 2,
    },
  })
  assert.equal(list.phases, undefined)
  // The list holds the active cards; the done one is counted in the archive's summary.
  assert.deepEqual(
    list.cards.map((c: Card) => [c.id, c.phase]),
    [['orca-1', undefined]],
  )
  assert.deepEqual(list.archive.counts, [['web', 1, 1, 0]])
  assert.equal(((await worker.request('kanban.show', { id: 'web-1' })) as any).card.phase, 1)
  await worker.deactivate()
})

test('the list carries no description key and no check; show answers them in full', async () => {
  const dir = boardAt({
    updated: 'u',
    cards: [
      {
        id: 'web-1',
        project: 'web',
        title: 'A',
        description: 'Why',
        check: 'How',
        status: 'pending',
        notes: [],
      },
    ],
  })
  const worker = await mountWorker(real, { host: hostAt(dir) })
  const list: any = await worker.request('kanban.list')
  assert.equal('description' in list.cards[0], false)
  assert.equal(list.cards[0].check, null)
  const shown: any = await worker.request('kanban.show', { id: 'web-1' })
  assert.equal(shown.card.description, 'Why')
  await worker.deactivate()
})

test('a board written before phases lists as before: no projects, no card phase', async () => {
  const dir = boardAt({
    updated: 'u',
    cards: [{ id: 'web-1', project: 'web', title: 'A', status: 'pending', notes: [] }],
  })
  const worker = await mountWorker(real, { host: hostAt(dir) })
  const list: any = await worker.request('kanban.list')
  assert.equal(list.projects, undefined)
  assert.equal('phase' in list.cards[0], false)
  await worker.deactivate()
})

/** A board with one open card, a worker on it, and `set` running the real CLI on it as an agent would. */
async function revBoard() {
  const dir = boardAt({
    updated: 'u',
    cards: [
      {
        id: 'web-1',
        project: 'web',
        title: 'A',
        description: 'Why',
        check: 'How',
        status: 'progress',
        notes: [],
      },
    ],
  })
  const worker = await mountWorker(real, { host: hostAt(dir) })
  const file = ((await worker.request('kanban.list')) as any).board.file as string
  const set = (field: string, value: string) =>
    execFileSync(...command(main.findCli(), ['set', 'web-1', field, value]), {
      env: { ...process.env, KANBAN_FILE: file, KANBAN_HOME: STORE },
    })
  const shown = async () => ((await worker.request('kanban.show', { id: 'web-1' })) as any).card
  const closed = () => worker.posts.filter((p) => p.event === 'kanban.changed').length
  return { worker, file, set, shown, closed }
}

test('a card has the same rev in the list and in show, and the rev follows its definition', async () => {
  const { worker, set, shown } = await revBoard()
  const listed = async () => ((await worker.request('kanban.list')) as any).cards[0].rev
  const first = await listed()
  assert.match(first, /^[0-9a-f]{8}(\.[0-9a-f]{8}){2}$/)
  assert.equal((await shown()).rev, first)
  set('title', 'B')
  const next = await listed()
  assert.notEqual(next, first)
  assert.equal((await shown()).rev, next)
  await worker.deactivate()
})

test('a close with a stale rev writes nothing and answers the card as it is and the fields that changed', async () => {
  const { worker, file, set, shown, closed } = await revBoard()
  const rev = (await shown()).rev
  set('title', 'B')
  set('check', 'Else')
  const out: any = await worker.request('kanban.close', {
    id: 'web-1',
    verdict: 'ok',
    board: file,
    rev,
  })
  assert.deepEqual(out.changed, ['title', 'check'])
  assert.equal(out.mtime, null)
  assert.equal(out.card.title, 'B')
  assert.equal(out.card.rev, (await shown()).rev)
  const now = await shown()
  assert.equal(now.status, 'progress')
  assert.deepEqual(now.notes, [])
  assert.equal(closed(), 0)
  // With the current rev, or none, it closes.
  const ok: any = await worker.request('kanban.close', {
    id: 'web-1',
    verdict: 'ok',
    board: file,
    rev: out.card.rev,
  })
  assert.equal(ok.changed, undefined)
  assert.equal(ok.card.status, 'done')
  assert.equal(closed(), 1)
  await worker.deactivate()
})

test('a malformed rev reads as every field changed; a rev that is not a short string is refused', async () => {
  const { worker, file, closed } = await revBoard()
  const out: any = await worker.request('kanban.close', {
    id: 'web-1',
    verdict: '',
    board: file,
    rev: 'nope',
  })
  assert.deepEqual(out.changed, ['title', 'description', 'check'])
  for (const rev of [5, 'x'.repeat(65)])
    await assert.rejects(() =>
      worker.request('kanban.close', { id: 'web-1', verdict: '', board: file, rev: rev as any }),
    )
  assert.equal(closed(), 0)
  await worker.deactivate()
})
