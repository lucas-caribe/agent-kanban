// The worker on a board's two files, through the bundled CLI: the list carries the active cards and
// the archive's summary, kanban.archive answers the done and archived cards in chunks, and writes
// and sessions reach a card in the archive.
import './testenv'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from '../worker'

const STORE = mkdtempSync(join(tmpdir(), 'kanban-archive-store-'))
const real = {
  ...main,
  default: (orca: Parameters<typeof main.default>[0]) => main.default(orca, main.findCli(), STORE),
}

const card = (id: string, status: string, extra: object = {}) => ({
  id,
  project: id.replace(/-\d+$/, ''),
  title: `Card ${id}`,
  status,
  notes: [],
  ...extra,
})

/** A folder registered with a one-file board holding `cards`, and a worker on it. */
async function boardWith(cards: object[]) {
  const dir = mkdtempSync(join(tmpdir(), 'kanban-archive-'))
  writeFileSync(
    join(STORE, 'registry.json'),
    JSON.stringify({ [realpathSync(dir)]: basename(dir) }),
  )
  writeFileSync(join(STORE, `${basename(dir)}.json`), JSON.stringify({ updated: 'u', cards }))
  const host = mockHost({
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
      'agents.list': () => ({ agents: [] }),
    },
  })
  const worker = await mountWorker(real, { host })
  const list = async (): Promise<any> => worker.request('kanban.list')
  const file = (await list()).board.file as string
  /** Every archived card, loaded chunk by chunk as the pages do. */
  const archive = async () => {
    const out: any[] = []
    const stamps = new Set<string>()
    let offset: number | null = 0
    while (offset !== null) {
      const got: any = await worker.request('kanban.archive', { board: file, offset })
      stamps.add(got.stamp)
      out.push(...got.cards)
      offset = got.next
    }
    return { cards: out, stamps: [...stamps] }
  }
  return { worker, file, list, archive }
}

test('the list carries the active cards and the archive summary; kanban.archive the rest, slim', async () => {
  const b = await boardWith([
    card('web-1', 'done', {
      description: 'Why',
      check: 'How',
      repo: 'site',
      phase: 2,
      notes: ['2026-01-01 10:00 first', '2026-01-02 10:00 closed: ok'],
    }),
    card('web-2', 'pending', { deps: ['web-1'] }),
    card('web-3', 'archived'),
  ])
  const list = await b.list()
  assert.deepEqual(
    list.cards.map((c: any) => c.id),
    ['web-2'],
  )
  assert.deepEqual(list.cards[0].unmet, [])
  assert.deepEqual(list.archive.counts, [
    ['web', null, 0, 1],
    ['web', 2, 1, 0],
  ])
  assert.deepEqual(list.archive.repos, { web: { site: 1 } })
  assert.match(list.archive.stamp, /^\d+$/)
  const got = await b.archive()
  assert.deepEqual(got.stamps, [list.archive.stamp])
  assert.deepEqual(
    got.cards.map((c) => c.id),
    ['web-1', 'web-3'],
  )
  const done = got.cards[0]
  assert.equal('description' in done, false)
  assert.equal(done.check, null)
  assert.equal(done.verdict, 'ok')
  assert.deepEqual(done.notes, [{ at: '2026-01-02 10:00', text: 'closed: ok' }])
  // show reads a card in the archive in full.
  const shown: any = await b.worker.request('kanban.show', { id: 'web-1', board: b.file })
  assert.equal(shown.card.description, 'Why')
  assert.equal(shown.card.notes.length, 2)
  await b.worker.deactivate()
})

test('kanban.archive answers in chunks under the cap, and the stamp moves when the archive changes', async () => {
  const long = 'x'.repeat(3000)
  const cards = Array.from({ length: 400 }, (_, i) =>
    card(`web-${i + 1}`, 'done', { notes: [`2026-01-01 10:00 ${long}`] }),
  )
  const b = await boardWith([...cards, card('web-401', 'progress')])
  const first: any = await b.worker.request('kanban.archive', { board: b.file, offset: 0 })
  assert.ok(first.next > 0 && first.next < 400, String(first.next))
  assert.ok(JSON.stringify(first).length < 600 * 1024)
  assert.equal(first.total, 400)
  const all = await b.archive()
  assert.equal(all.cards.length, 400)
  assert.equal(new Set(all.cards.map((c) => c.id)).size, 400)
  await b.worker.request('kanban.close', { id: 'web-401', verdict: '', board: b.file })
  const after = await b.archive()
  assert.equal(after.cards.length, 401)
  assert.notEqual(after.stamps[0], all.stamps[0])
  assert.equal((await b.list()).archive.stamp, after.stamps[0])
  await assert.rejects(() => b.worker.request('kanban.archive', { board: b.file, offset: -1 }))
  await assert.rejects(() =>
    b.worker.request('kanban.archive', { board: join(STORE, 'other.json'), offset: 0 }),
  )
  await b.worker.deactivate()
})

test('kanban.archive counts a chunk in bytes: notes of multibyte text stay under the cap', async () => {
  const long = '\u6587'.repeat(3000)
  const cards = Array.from({ length: 400 }, (_, i) =>
    card(`web-${i + 1}`, 'done', { notes: [`2026-01-01 10:00 ${long}`] }),
  )
  const b = await boardWith(cards)
  const first: any = await b.worker.request('kanban.archive', { board: b.file, offset: 0 })
  assert.ok(first.next > 0 && first.next < 400, String(first.next))
  assert.ok(Buffer.byteLength(JSON.stringify(first)) < 600 * 1024)
  const all = await b.archive()
  assert.equal(all.cards.length, 400)
  assert.equal(all.cards[399].notes[0].text, long)
  await b.worker.deactivate()
})

test('writes reach a card in the archive: a note, a reopen, and a close of a done card answered as before', async () => {
  const b = await boardWith([
    card('web-1', 'done', { notes: ['2026-01-01 10:00 closed: ok'] }),
    card('web-2', 'pending'),
  ])
  const noted: any = await b.worker.request('kanban.note', {
    id: 'web-1',
    text: 'later',
    board: b.file,
  })
  assert.equal(noted.card.notes.at(-1).text, 'later')
  const again: any = await b.worker.request('kanban.close', {
    id: 'web-1',
    verdict: 'ok',
    board: b.file,
  })
  assert.equal(again.mtime, null)
  assert.equal(again.closedElsewhere, undefined)
  const other: any = await b.worker.request('kanban.close', {
    id: 'web-1',
    verdict: 'else',
    board: b.file,
  })
  assert.equal(other.closedElsewhere, true)
  const moved: any = await b.worker.request('kanban.move', {
    id: 'web-1',
    status: 'review',
    board: b.file,
  })
  assert.equal(moved.card.status, 'review')
  assert.deepEqual(
    (await b.list()).cards.map((c: any) => c.id),
    ['web-2', 'web-1'],
  )
  await assert.rejects(
    () => b.worker.request('kanban.note', { id: 'web-9', text: 'x', board: b.file }),
    /No card web-9/,
  )
  await b.worker.deactivate()
})

test('kanban.sessions reads the sessions of the archived cards it is given', async () => {
  const session = (terminal: string) => ({
    sessions: [{ kind: 'terminal', at: '2026-01-01 10:00', via: 'sent', terminal, workspace: 'w' }],
  })
  const b = await boardWith([
    card('web-1', 'done', session('t-done')),
    card('web-2', 'progress', session('t-live')),
  ])
  const keys = async (input: object) =>
    Object.keys(
      ((await b.worker.request('kanban.sessions', { board: b.file, ...input })) as any).sessions,
    ).sort()
  assert.deepEqual(await keys({}), ['terminal:t-live'])
  assert.deepEqual(await keys({ ids: ['web-1'] }), ['terminal:t-done', 'terminal:t-live'])
  await assert.rejects(() =>
    b.worker.request('kanban.sessions', { board: b.file, ids: 'web-1' as any }),
  )
  await b.worker.deactivate()
})
