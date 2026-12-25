// Folded groups and columns, kept per surface and per board (ui/folds.ts).
import { assert, test } from 'orca/testing'
import { createAllFolds, createFolds, type Storage } from '../folds'
import { STATUSES } from '../model'

const memory = (): Storage & { data: Map<string, unknown> } => {
  const data = new Map<string, unknown>()
  return {
    data,
    get: async (k) => structuredClone(data.get(k)),
    set: async (k, v) => void data.set(k, structuredClone(v)),
  }
}
const STUDIO = '/work/studio/.kanban.json'
const ARCADE = '/work/arcade/.kanban.json'

test('a toggle folds and unfolds one status of one board', async () => {
  const folds = createFolds(memory(), 'sidebar')
  await folds.load()
  assert.equal(folds.of(STUDIO).size, 0)
  folds.toggle(STUDIO, 'review')
  assert.deepEqual([...folds.of(STUDIO)], ['review'])
  folds.toggle(STUDIO, 'review')
  assert.equal(folds.of(STUDIO).size, 0)
})

test('folds survive a reload, per board and per surface', async () => {
  const storage = memory()
  const tab = createFolds(storage, 'tab')
  await tab.load()
  tab.toggle(STUDIO, 'done')
  tab.toggle(ARCADE, 'pending')
  await new Promise((r) => setTimeout(r, 0))
  const again = createFolds(storage, 'tab')
  await again.load()
  assert.deepEqual([...again.of(STUDIO)], ['done'])
  assert.deepEqual([...again.of(ARCADE)], ['pending'])
  // The sidebar keeps its own.
  const sidebar = createFolds(storage, 'sidebar')
  await sidebar.load()
  assert.equal(sidebar.of(STUDIO).size, 0)
  // Something unreadable in storage counts as nothing folded.
  storage.data.set('tab.collapsed', { [STUDIO]: ['nope'] })
  await again.load()
  assert.equal(again.of(STUDIO).size, 0)
})

const sorted = (s: Set<string>) => [...s].sort()

test('the All tab starts with every status folded', () => {
  const all = createAllFolds(STATUSES)
  assert.deepEqual(sorted(all.folded(false)), sorted(new Set(STATUSES)))
})

test('a toggle in All holds for the visit, stores nothing and leaves the other tabs alone', async () => {
  const storage = memory()
  const folds = createFolds(storage, 'sidebar')
  await folds.load()
  folds.toggle(STUDIO, 'pending')
  await new Promise((r) => setTimeout(r, 0))
  const stored = structuredClone([...storage.data])
  const all = createAllFolds(STATUSES)
  all.toggle('done', false)
  all.toggle('pending', false)
  assert.ok(!all.folded(false).has('done'))
  assert.ok(!all.folded(false).has('pending'))
  assert.ok(all.folded(false).has('review'))
  await new Promise((r) => setTimeout(r, 0))
  assert.deepEqual([...storage.data], stored)
  assert.deepEqual([...folds.of(STUDIO)], ['pending'])
  // A toggle in the other tabs does not show in All.
  folds.toggle(STUDIO, 'review')
  assert.ok(all.folded(false).has('review'))
})

test('coming back to All starts folded again', () => {
  const all = createAllFolds(STATUSES)
  all.toggle('done', false)
  all.reset()
  assert.deepEqual(sorted(all.folded(false)), sorted(new Set(STATUSES)))
})

test('a search shows All unfolded, its toggles hold until it is cleared, and the next one starts unfolded', () => {
  const all = createAllFolds(STATUSES)
  all.toggle('review', false)
  assert.equal(all.folded(true).size, 0)
  all.toggle('done', true)
  assert.deepEqual([...all.folded(true)], ['done'])
  all.toggle('archived', true)
  assert.deepEqual(sorted(all.folded(true)), ['archived', 'done'])
  all.toggle('done', true)
  assert.deepEqual([...all.folded(true)], ['archived'])
  // Cleared: the visit's folds, with what was unfolded before the search.
  const back = all.folded(false)
  assert.ok(!back.has('review'))
  assert.ok(back.has('done') && back.has('archived'))
  assert.equal(all.folded(true).size, 0)
})

test('the other tabs keep storing and restoring their folds', async () => {
  const storage = memory()
  const folds = createFolds(storage, 'sidebar')
  await folds.load()
  const all = createAllFolds(STATUSES)
  folds.toggle(STUDIO, 'done')
  all.toggle('done', false)
  await new Promise((r) => setTimeout(r, 0))
  const again = createFolds(storage, 'sidebar')
  await again.load()
  assert.deepEqual([...again.of(STUDIO)], ['done'])
})
