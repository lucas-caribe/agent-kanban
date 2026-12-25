// The shared state and writes (ui/store.ts) against a stand-in worker.
import { assert, test } from 'orca/testing'
import { neighbour, type Card, type Status } from '../model'
import { createStore, UNSURE, type Api, type Sent, type State } from '../store'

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
const B = { file: '/work/studio/.kanban.json', name: 'studio' }
const deferred = <T>() => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}

test("load reads cards, mtime and the board's updated stamp", async () => {
  const api: Api = {
    request: async () => ({
      updated: '2026-12-10 15:33',
      mtime: 7,
      cards: [card('web-1', 'pending')],
    }),
  }
  const store = createStore(api)
  await store.load()
  assert.equal(store.state.updated, '2026-12-10 15:33')
  assert.equal(store.state.mtime, 7)
  assert.equal(store.state.cards?.length, 1)
})

test('a slow show reply for a card no longer open is dropped', async () => {
  const replies = new Map<string, ReturnType<typeof deferred<{ card: Card }>>>()
  const api: Api = {
    request: (name, input: any) => {
      if (name === 'kanban.list')
        return Promise.resolve({
          updated: 'u',
          mtime: 1,
          cards: [card('web-1', 'pending'), card('web-2', 'pending')],
        })
      const d = deferred<{ card: Card }>()
      replies.set(input.id, d)
      return d.promise
    },
  }
  const store = createStore(api)
  await store.load()
  const first = store.open('web-1')
  const second = store.open('web-2')
  replies.get('web-2')!.resolve({ card: card('web-2', 'review') })
  await second
  replies.get('web-1')!.resolve({ card: card('web-1', 'blocked') })
  await first
  assert.equal(store.state.openId, 'web-2')
  assert.equal(store.state.detail?.id, 'web-2')
  assert.equal(store.state.detail?.status, 'review')
})

test('one write at a time: a second note while one runs is not sent', async () => {
  const sent: unknown[] = []
  const gate = deferred<void>()
  let c = card('web-1', 'pending')
  const api: Api = {
    request: async (name, input: any) => {
      if (name === 'kanban.list') return { updated: 'u', mtime: 1, cards: [c], board: B }
      if (name === 'kanban.show') return { card: c }
      sent.push([name, input])
      await gate.promise
      c = { ...c, notes: [{ at: 'a', text: input.text }] }
      return { card: c, mtime: 2 }
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  store.state.noteDraft = 'once'
  const first = store.note()
  assert.equal(store.busy, true)
  assert.equal(await store.note(), false)
  assert.equal(await store.move('review'), false)
  gate.resolve()
  assert.equal(await first, true)
  assert.deepEqual(sent, [['kanban.note', { id: 'web-1', text: 'once', board: B.file }]])
  assert.equal(store.state.noteDraft, '')
  assert.equal(store.busy, false)
})

test('Close card in the dialog sends a blank verdict', async () => {
  const sent: any[] = []
  const api: Api = {
    request: async (name, input) => {
      if (name === 'kanban.list')
        return { updated: 'u', mtime: 1, cards: [card('web-1', 'review')], board: B }
      if (name === 'kanban.show') return { card: card('web-1', 'review') }
      if (name === 'kanban.where') return { board: B, workspace: null }
      sent.push({ name, input })
      return { card: null, mtime: null }
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  assert.equal(store.startClose('web-1'), true)
  assert.equal(await store.close(), true)
  assert.deepEqual(sent, [
    { name: 'kanban.close', input: { id: 'web-1', verdict: '', board: B.file } },
  ])
  assert.equal(store.state.closing, null)
})

test('a write that went through stays done when the reload after it fails', async () => {
  let lists = 0
  const sent: string[] = []
  const api: Api = {
    request: async (name) => {
      if (name === 'kanban.list') {
        if (++lists > 1) throw new Error('board is locked')
        return { updated: 'u', mtime: 1, cards: [card('web-1', 'review')], board: B }
      }
      if (name === 'kanban.show') return { card: card('web-1', 'review') }
      if (name === 'kanban.where') return { board: B, workspace: null }
      sent.push(name)
      // The worker could not read the card back either.
      return { card: null, mtime: null }
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  store.startClose('web-1')
  store.state.closing!.verdict = 'held'
  assert.equal(await store.close(), true)
  assert.deepEqual(sent, ['kanban.close'])
  assert.equal(store.state.closing, null)
  assert.match(store.state.error, /^Saved\. Reloading the board failed: board is locked/)
})

test('a refused write keeps the draft and shows why', async () => {
  const api: Api = {
    request: async (name) => {
      if (name === 'kanban.list')
        return { updated: 'u', mtime: 1, cards: [card('web-1', 'review')], board: B }
      if (name === 'kanban.show') return { card: card('web-1', 'review') }
      throw new Error('Note is longer than 4000 characters')
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  store.state.noteDraft = 'long'
  assert.equal(await store.note(), false)
  assert.equal(store.state.noteDraft, 'long')
  assert.match(store.state.error, /4000/)
})

test('a change event reloads only when the mtime moved', async () => {
  let lists = 0
  const api: Api = { request: async () => (lists++, { updated: 'u', mtime: 5, cards: [] }) }
  const store = createStore(api)
  await store.load()
  await store.changed(5)
  assert.equal(lists, 1)
  await store.changed(6)
  assert.equal(lists, 2)
})

test('another board in focus closes the open card and reports the switch', async () => {
  let answer = {
    updated: 'u',
    mtime: 1,
    cards: [card('web-1', 'pending')],
    board: B as typeof B | null,
    workspace: null,
  }
  let switches = 0
  const store = createStore(
    {
      request: async (name) =>
        name === 'kanban.list' ? answer : { card: card('web-1', 'pending') },
    },
    () => {},
    () => switches++,
  )
  await store.load()
  await store.open('web-1')
  store.state.noteDraft = 'draft'
  answer = {
    updated: 'm',
    mtime: 2,
    cards: [card('arcade-1', 'pending')],
    board: { file: '/work/arcade/.kanban.json', name: 'arcade' },
    workspace: null,
  }
  await store.changed(1, '/work/arcade/.kanban.json')
  assert.equal(switches, 1)
  assert.equal(store.state.openId, null)
  assert.equal(store.state.noteDraft, '')
  assert.deepEqual(
    store.state.cards?.map((c) => c.id),
    ['arcade-1'],
  )
  // A workspace with no board: no cards, no board.
  answer = { updated: '', mtime: 0, cards: [], board: null, workspace: null }
  await store.changed(0, null)
  assert.equal(store.state.board, null)
  assert.deepEqual(store.state.cards, [])
})

test('an older list answer that arrives last is dropped', async () => {
  const replies: ReturnType<typeof deferred<any>>[] = []
  const store = createStore({
    request: () => {
      const d = deferred<any>()
      replies.push(d)
      return d.promise
    },
  })
  const first = store.load()
  const second = store.load()
  replies[1].resolve({ updated: 'new', mtime: 2, cards: [], board: B })
  await second
  replies[0].resolve({ updated: 'old', mtime: 1, cards: [], board: B })
  await first
  assert.equal(store.state.updated, 'new')
})

const M = { file: '/work/arcade/.kanban.json', name: 'arcade' }

test('a show reply from a board no longer shown is dropped, even for the same card id', async () => {
  let answer: any = { updated: 'u', mtime: 1, cards: [card('web-1', 'pending')], board: B }
  const shows: ReturnType<typeof deferred<{ card: Card }>>[] = []
  const store = createStore({
    request: (name) => {
      if (name === 'kanban.list') return Promise.resolve(answer)
      const d = deferred<{ card: Card }>()
      shows.push(d)
      return d.promise
    },
  })
  await store.load()
  const slow = store.open('web-1')
  answer = {
    updated: 'm',
    mtime: 2,
    cards: [card('web-1', 'review', { title: 'Other board' })],
    board: M,
  }
  await store.changed(2, M.file)
  void store.open('web-1')
  shows[0].resolve({ card: card('web-1', 'pending', { title: 'Studio card' }) })
  await slow
  assert.equal(store.state.detail?.title, 'Other board')
})

test('a write answer from a board no longer shown does not replace the open card', async () => {
  let answer: any = { updated: 'u', mtime: 1, cards: [card('web-1', 'pending')], board: B }
  const note = deferred<any>()
  const store = createStore({
    request: (name) => {
      if (name === 'kanban.list') return Promise.resolve(answer)
      if (name === 'kanban.show') return Promise.resolve({ card: answer.cards[0] })
      return note.promise
    },
  })
  await store.load()
  await store.open('web-1')
  store.state.noteDraft = 'hello'
  const writing = store.note()
  answer = {
    updated: 'm',
    mtime: 2,
    cards: [card('web-1', 'review', { title: 'Other board' })],
    board: M,
  }
  await store.changed(2, M.file)
  await store.open('web-1')
  note.resolve({
    card: card('web-1', 'pending', { title: 'Studio card', notes: [{ at: 'x', text: 'hello' }] }),
    mtime: 3,
  })
  assert.equal(await writing, true)
  assert.equal(store.state.detail?.title, 'Other board')
})

test("a failed list after a board switch clears the last board's cards and open card", async () => {
  let fail = false
  let switches = 0
  const store = createStore(
    {
      request: async (name) => {
        if (name === 'kanban.where')
          return {
            board: M,
            workspace: { name: 'arcade', root: '/work/arcade', local: true },
          }
        if (name === 'kanban.list') {
          if (fail) throw new Error('list failed')
          return { updated: 'u', mtime: 1, cards: [card('web-1', 'pending')], board: B }
        }
        return { card: card('web-1', 'pending') }
      },
    },
    () => {},
    () => switches++,
  )
  await store.load()
  await store.open('web-1')
  fail = true
  await store.changed(-1)
  assert.equal(store.state.error, 'list failed')
  assert.equal(store.state.cards, null)
  assert.equal(store.state.board?.file, M.file)
  assert.equal(store.state.openId, null)
  assert.equal(switches, 1)
  // Nothing left to write to: the last board's card is gone.
  assert.equal(await store.move('review'), false)
})

test('a failed list on the same board keeps the cards on screen', async () => {
  let fail = false
  const store = createStore({
    request: async (name) => {
      if (name === 'kanban.where') return { board: B, workspace: null }
      if (fail) throw new Error('list failed')
      return { updated: 'u', mtime: 1, cards: [card('web-1', 'pending')], board: B }
    },
  })
  await store.load()
  fail = true
  await store.changed(-1)
  assert.equal(store.state.error, 'list failed')
  assert.equal(store.state.cards?.length, 1)
})

// Drag and drop on the tab (ui/app.ts turns a drop or Shift+arrow into store.drop).
const STUDIO_COLUMNS: Status[] = ['pending', 'progress', 'review', 'blocked', 'done']
function dropStore(
  write: (name: string, input: any) => Promise<any> = async () => ({ card: null, mtime: 2 }),
) {
  const sent: { name: string; input: any }[] = []
  let cards = [card('web-1', 'pending'), card('web-2', 'review')]
  const store = createStore({
    request: async (name, input: any) => {
      if (name === 'kanban.list')
        return {
          updated: 'u',
          mtime: 1,
          cards,
          board: B,
          statuses: ['pending', 'progress', 'review', 'blocked', 'done', 'archived'],
        }
      if (name === 'kanban.where') return { board: B, workspace: null }
      if (name === 'kanban.show') return { card: cards.find((c) => c.id === input.id) }
      sent.push({ name, input })
      const answer = await write(name, input)
      cards = cards.map((c) =>
        c.id === input.id ? { ...c, status: name === 'kanban.close' ? 'done' : input.status } : c,
      )
      return answer
    },
  })
  return { store, sent }
}

test('a drop on another column moves the card there, shown in its new column while the write runs', async () => {
  const reply = deferred<any>()
  const { store, sent } = dropStore(() => reply.promise)
  await store.load()
  const dropped = store.drop('web-1', 'progress', STUDIO_COLUMNS)
  assert.deepEqual(store.state.moving, { board: B.file, id: 'web-1', to: 'progress' })
  reply.resolve({ card: null, mtime: 2 })
  assert.equal(await dropped, 'moved')
  assert.deepEqual(sent, [
    { name: 'kanban.move', input: { id: 'web-1', status: 'progress', board: B.file } },
  ])
  assert.equal(store.state.moving, null)
  assert.equal(store.state.cards?.find((c) => c.id === 'web-1')?.status, 'progress')
})

test("a drop with the board's statuses as the columns, as the card menu does in the sidebar", async () => {
  const { store, sent } = dropStore()
  await store.load()
  await store.drop('web-1', 'review', store.state.statuses)
  assert.deepEqual(sent, [
    { name: 'kanban.move', input: { id: 'web-1', status: 'review', board: B.file } },
  ])
  assert.equal(await store.drop('web-1', 'review', store.state.statuses), 'same')
  assert.equal(await store.drop('web-1', 'done', store.state.statuses), 'ask')
  assert.equal(store.state.closing?.id, 'web-1')
  assert.equal(await store.drop('web-1', 'nowhere' as Status, store.state.statuses), 'refused')
})

test('a drop on its own column, or on a column not on screen, does nothing', async () => {
  const { store, sent } = dropStore()
  await store.load()
  assert.equal(await store.drop('web-1', 'pending', STUDIO_COLUMNS), 'same')
  // Archived is a target only while the toggle shows its column.
  assert.equal(await store.drop('web-1', 'archived', STUDIO_COLUMNS), 'refused')
  assert.equal(await store.drop('nope-1', 'review', STUDIO_COLUMNS), 'refused')
  assert.deepEqual(sent, [])
  assert.equal(store.state.moving, null)
})

test('a board takes no drop on a status it does not list', async () => {
  const store = createStore({
    request: async () => ({
      updated: 'u',
      mtime: 1,
      cards: [card('x-1', 'pending')],
      board: B,
      statuses: ['pending', 'progress', 'review', 'done', 'archived'],
    }),
  })
  await store.load()
  assert.deepEqual(store.state.statuses, ['pending', 'progress', 'review', 'done', 'archived'])
  assert.equal(await store.drop('x-1', 'blocked', STUDIO_COLUMNS), 'refused')
})

test('a drop on Done opens the Close card dialog, the card staying put; Close card writes the verdict, the card showing in Done while it runs', async () => {
  const reply = deferred<any>()
  const { store, sent } = dropStore(() => reply.promise)
  await store.load()
  assert.equal(await store.drop('web-2', 'done', STUDIO_COLUMNS), 'ask')
  assert.deepEqual(store.state.closing, {
    id: 'web-2',
    verdict: '',
    rev: null,
    changed: null,
    gone: null,
    closed: null,
  })
  assert.equal(store.state.moving, null)
  assert.deepEqual(sent, [])
  store.state.closing!.verdict = 'Checked on staging.'
  const closing = store.close()
  assert.deepEqual(store.state.moving, { board: B.file, id: 'web-2', to: 'done' })
  assert.equal(store.state.pending, 'close')
  // The dialog stays up, and cannot be cancelled, while the write runs.
  assert.equal(store.cancelClose(), false)
  assert.ok(store.state.closing)
  reply.resolve({ card: null, mtime: 2 })
  assert.equal(await closing, true)
  assert.deepEqual(sent, [
    { name: 'kanban.close', input: { id: 'web-2', verdict: 'Checked on staging.', board: B.file } },
  ])
  assert.equal(store.state.closing, null)
  assert.equal(store.state.moving, null)
  assert.equal(store.state.cards?.find((c) => c.id === 'web-2')?.status, 'done')
})

test('a drop on Done closes the card with a blank verdict too', async () => {
  const { store, sent } = dropStore()
  await store.load()
  assert.equal(await store.drop('web-2', 'done', STUDIO_COLUMNS), 'ask')
  assert.equal(await store.close(), true)
  assert.deepEqual(sent, [
    { name: 'kanban.close', input: { id: 'web-2', verdict: '', board: B.file } },
  ])
  assert.equal(store.state.cards?.find((c) => c.id === 'web-2')?.status, 'done')
})

test('Cancel in the Close card dialog leaves the card where it was and writes nothing', async () => {
  const { store, sent } = dropStore()
  await store.load()
  await store.drop('web-2', 'done', STUDIO_COLUMNS)
  store.state.closing!.verdict = 'half typed'
  assert.equal(store.cancelClose(), true)
  assert.equal(store.state.closing, null)
  assert.equal(store.state.cards?.find((c) => c.id === 'web-2')?.status, 'review')
  assert.deepEqual(sent, [])
  assert.equal(store.cancelClose(), false)
  assert.equal(await store.close(), false)
})

test('a failed close puts the card back and keeps the dialog open with the verdict and the error', async () => {
  const { store } = dropStore(async () => {
    throw new Error('board: card web-2 is locked')
  })
  await store.load()
  await store.drop('web-2', 'done', STUDIO_COLUMNS)
  store.state.closing!.verdict = 'Checked on staging.'
  assert.equal(await store.close(), false)
  assert.deepEqual(store.state.closing, {
    id: 'web-2',
    verdict: 'Checked on staging.',
    rev: null,
    changed: null,
    gone: null,
    closed: null,
  })
  assert.equal(store.state.moving, null)
  assert.equal(store.state.cards?.find((c) => c.id === 'web-2')?.status, 'review')
  assert.equal(store.state.error, 'board: card web-2 is locked')
  // Cancel then drops the dialog and its error.
  assert.equal(store.cancelClose(), true)
  assert.equal(store.state.error, '')
})

/** A board whose card web-1 can be edited under an open dialog; the worker's close refuses a
 * request whose rev is not the card's current one. */
function revStore() {
  let c = card('web-1', 'review', { rev: 'r1' })
  const sent: any[] = []
  let lists = 0
  let failList = false
  let held: Promise<void> | null = null
  const store = createStore({
    request: async (name, input: any) => {
      if (name === 'kanban.list') {
        lists++
        if (failList) throw new Error('board is locked')
        const seen = c
        if (held) {
          const wait = held
          held = null
          await wait
        }
        return { updated: 'u', mtime: 1, cards: [seen], board: B }
      }
      if (name === 'kanban.where') return { board: B, workspace: null }
      if (name === 'kanban.show') return { card: c }
      sent.push({ name, input })
      if (input.rev !== undefined && input.rev !== c.rev)
        return { card: c, mtime: null, changed: ['title', 'check'] }
      c = { ...c, status: 'done' }
      return { card: c, mtime: 2 }
    },
  })
  return {
    store,
    sent,
    edit: () => (c = { ...c, title: 'Edited', rev: 'r2' }),
    lists: () => lists,
    failLists: () => (failList = true),
    /** The next kanban.list answers with the card as it is now, but only once released. */
    holdList: () => {
      let release = () => {}
      held = new Promise<void>((r) => (release = r))
      return release
    },
  }
}

test('a close whose card changed under the dialog is refused: the verdict stays, the next Close card closes the card as it is', async () => {
  const { store, sent, edit } = revStore()
  await store.load()
  await store.open('web-1')
  assert.equal(store.startClose('web-1'), true)
  assert.equal(store.state.closing?.rev, 'r1')
  store.state.closing!.verdict = 'Checked.'
  edit()
  assert.equal(await store.close(), false)
  assert.equal(sent[0].input.rev, 'r1')
  assert.equal(store.state.error, '')
  assert.equal(store.state.moving, null)
  assert.equal(store.state.closing?.verdict, 'Checked.')
  assert.equal(store.state.closing?.rev, 'r2')
  assert.deepEqual(store.state.closing?.changed, ['title', 'check'])
  assert.equal(store.state.detail?.title, 'Edited')
  assert.equal(store.state.cards?.[0].title, 'Edited')
  assert.equal(store.state.cards?.[0].status, 'review')
  assert.equal(await store.close(), true)
  assert.equal(sent[1].input.rev, 'r2')
  assert.equal(sent[1].input.verdict, 'Checked.')
  assert.equal(store.state.closing, null)
  assert.equal(store.state.cards?.[0].status, 'done')
})

test('a drop on Done takes its rev from the board, and a refused close puts the card back', async () => {
  const { store, sent, edit } = revStore()
  await store.load()
  assert.equal(await store.drop('web-1', 'done', STUDIO_COLUMNS), 'ask')
  assert.equal(store.state.closing?.rev, 'r1')
  edit()
  assert.equal(await store.close(), false)
  assert.equal(sent[0].input.rev, 'r1')
  assert.equal(store.state.closing?.rev, 'r2')
  assert.equal(store.state.cards?.[0].status, 'review')
  assert.equal(await store.close(), true)
  assert.equal(sent[1].input.rev, 'r2')
})

test('a card without a rev is closed with no rev in the request', async () => {
  const { store, sent } = dropStore()
  await store.load()
  await store.drop('web-2', 'done', STUDIO_COLUMNS)
  await store.close()
  assert.equal('rev' in sent[0].input, false)
})

test('a refused close puts the answer card on the board, and a failed reload shows no error', async () => {
  const { store, edit, failLists } = revStore()
  await store.load()
  await store.drop('web-1', 'done', STUDIO_COLUMNS)
  assert.equal(store.state.detail, null)
  edit()
  failLists()
  assert.equal(await store.close(), false)
  assert.equal(store.cardOf('web-1')?.title, 'Edited')
  assert.equal(store.cardOf('web-1')?.rev, 'r2')
  assert.equal(store.state.closing?.rev, 'r2')
  assert.equal(store.state.error, '')
})

test('a board read started before a refused close does not put the old card back', async () => {
  const { store, edit, holdList } = revStore()
  await store.load()
  await store.drop('web-1', 'done', STUDIO_COLUMNS)
  const release = holdList()
  const old = store.load()
  edit()
  assert.equal(await store.close(), false)
  release()
  await old
  assert.equal(store.cardOf('web-1')?.title, 'Edited')
  assert.equal(store.cardOf('web-1')?.rev, 'r2')
  assert.equal(store.state.closing?.rev, 'r2')
})

test("a list reload keeps the open card's linked cards until its own read answers", async () => {
  const dep = {
    id: 'web-9',
    title: 'Done dep',
    status: 'done' as Status,
    why: null,
    delivery: 'delivered' as const,
    warning: null,
  }
  const c = card('web-1', 'review', { deps: ['web-9'], linkCards: [dep] })
  const show = deferred<{ card: Card }>()
  let reads = 0
  const store = createStore({
    request: async (name) => {
      if (name === 'kanban.list') {
        const { linkCards: _links, ...listed } = c
        return { updated: 'u', mtime: 1, cards: [listed], board: B }
      }
      if (name === 'kanban.show') return reads++ ? show.promise : { card: c }
      throw new Error(name)
    },
  })
  await store.load()
  await store.open('web-1')
  assert.deepEqual(store.state.detail?.linkCards, [dep])
  // The reload answers before the card's own read: the dep stays as it was read.
  await store.load()
  assert.deepEqual(store.state.detail?.linkCards, [dep])
  show.resolve({ card: { ...c, linkCards: [{ ...dep, title: 'Renamed dep' }] } })
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(store.state.detail?.linkCards?.[0].title, 'Renamed dep')
})

test("a list reload keeps the open card's definition from one revision until a full read replaces it", async () => {
  let c = card('web-1', 'review', { rev: 'r1', check: 'Old check' })
  let failShow = false
  const store = createStore({
    request: async (name) => {
      if (name === 'kanban.list') {
        const { check: _check, ...short } = c
        return { updated: 'u', mtime: 1, cards: [short], board: B }
      }
      if (name === 'kanban.where') return { board: B, workspace: null }
      if (name === 'kanban.show') {
        if (failShow) throw new Error('read failed')
        return { card: c }
      }
      throw new Error(name)
    },
  })
  await store.load()
  await store.open('web-1')
  assert.equal(store.state.detail?.rev, 'r1')
  c = { ...c, title: 'New title', check: 'New check', rev: 'r2' }
  failShow = true
  await store.load()
  assert.equal(store.state.detail?.rev, 'r1')
  assert.equal(store.state.detail?.title, 'Card web-1')
  assert.equal(store.state.detail?.check, 'Old check')
  assert.equal(store.startClose('web-1'), true)
  assert.equal(store.state.closing?.rev, 'r1')
  assert.equal(store.cancelClose(), true)
  failShow = false
  await store.load()
  assert.equal(store.state.detail?.rev, 'r2')
  assert.equal(store.state.detail?.title, 'New title')
  assert.equal(store.state.detail?.check, 'New check')
})

test("one Close card dialog for the detail's button, its status row's Done and a drop", async () => {
  const { store, sent } = dropStore()
  await store.load()
  await store.open('web-1')
  // The status row's Done writes nothing: it opens the dialog on the open card.
  assert.equal(await store.move('done'), false)
  assert.deepEqual(store.state.closing, {
    id: 'web-1',
    verdict: '',
    rev: null,
    changed: null,
    gone: null,
    closed: null,
  })
  assert.equal(store.state.detail?.status, 'pending')
  // While it is up, no other way to Done, drop, send or other dialog starts.
  assert.equal(store.startClose('web-2'), false)
  assert.equal(await store.drop('web-2', 'progress', STUDIO_COLUMNS), 'refused')
  await store.startSend()
  assert.equal(store.state.sending, null)
  assert.equal(store.cancelClose(), true)
  // Close card, the button: the same dialog, and the same write.
  assert.equal(store.startClose('web-1'), true)
  assert.deepEqual(store.state.closing, {
    id: 'web-1',
    verdict: '',
    rev: null,
    changed: null,
    gone: null,
    closed: null,
  })
  assert.equal(await store.close(), true)
  assert.deepEqual(sent, [
    { name: 'kanban.close', input: { id: 'web-1', verdict: '', board: B.file } },
  ])
  assert.equal(store.state.cards?.find((c) => c.id === 'web-1')?.status, 'done')
  // A done card has nothing to close; moving it out of Done is instant.
  assert.equal(store.startClose('web-1'), false)
  assert.equal(await store.move('review'), true)
  assert.equal(store.state.closing, null)
  assert.deepEqual(sent[1], {
    name: 'kanban.move',
    input: { id: 'web-1', status: 'review', board: B.file },
  })
})

/** A board that changes from outside, as another agent or a hand edit would change it: `o.cards`
 * and `o.board` are what the next list, lookup and show read, `failList` and `failWhere` fail them.
 * A write answers `write(name, input)`, by default as the CLI would after taking it. */
function outside(write?: (name: string, input: any) => any) {
  const o = {
    cards: [card('web-1', 'review', { rev: 'r1' }), card('web-2', 'pending')],
    board: B,
    failList: false,
    failWhere: false,
    sent: [] as { name: string; input: any }[],
  }
  const set = (id: string, extra: Partial<Card>) =>
    (o.cards = o.cards.map((c) => (c.id === id ? { ...c, ...extra } : c)))
  const store = createStore({
    request: async (name, input: any) => {
      if (name === 'kanban.list') {
        if (o.failList) throw new Error('list failed')
        return { updated: 'u', mtime: 1, cards: o.cards, board: o.board }
      }
      if (name === 'kanban.where') {
        if (o.failWhere) throw new Error('lookup failed')
        return { board: o.board, workspace: null }
      }
      if (name === 'kanban.show') return { card: o.cards.find((c) => c.id === input.id) }
      if (name === 'kanban.sendPreview')
        return { prompt: 'p', targets: [], surface: 'chat', canChat: true }
      o.sent.push({ name, input })
      if (write) return write(name, input)
      const status = name === 'kanban.close' ? 'done' : input.status
      set(input.id, { status, ...(name === 'kanban.close' ? { verdict: input.verdict } : {}) })
      return { card: o.cards.find((c) => c.id === input.id), mtime: 2 }
    },
  })
  return { store, o, set }
}

test('a Close card dialog whose card leaves the board stays up with the card as last seen and nothing to close; Cancel frees drops, Send to agent and Close card', async () => {
  const { store, o } = outside()
  await store.load()
  assert.equal(await store.drop('web-1', 'done', STUDIO_COLUMNS), 'ask')
  store.state.closing!.verdict = 'Checked.'
  const was = o.cards
  o.cards = o.cards.filter((c) => c.id !== 'web-1')
  await store.changed(-1)
  assert.equal(store.state.closing?.gone?.id, 'web-1')
  assert.equal(store.closingCard()?.title, 'Card web-1')
  assert.equal(store.state.closing?.verdict, 'Checked.')
  assert.equal(await store.close(), false)
  assert.equal(o.sent.length, 0)
  // A later reload keeps the card as it was last seen; its return puts the dialog back on it.
  await store.changed(-1)
  assert.equal(store.closingCard()?.id, 'web-1')
  o.cards = was
  await store.changed(-1)
  assert.equal(store.state.closing?.gone, null)
  assert.equal(store.closingCard(), store.cardOf('web-1'))
  o.cards = o.cards.filter((c) => c.id !== 'web-1')
  await store.changed(-1)
  assert.equal(store.cancelClose(), true)
  assert.equal(store.closingCard(), null)
  assert.equal(await store.drop('web-2', 'progress', STUDIO_COLUMNS), 'moved')
  await store.open('web-2')
  assert.equal(await store.startSend(), true)
  assert.equal(store.cancelSend(), true)
  assert.equal(store.startClose('web-2'), true)
  assert.equal(await store.close(), true)
  assert.deepEqual(
    o.sent.map((x) => [x.name, x.input.id]),
    [
      ['kanban.move', 'web-2'],
      ['kanban.close', 'web-2'],
    ],
  )
})

test('the open card leaving the board leaves its Close card dialog with nothing to close too', async () => {
  const { store, o } = outside()
  await store.load()
  await store.open('web-1')
  store.startClose('web-1')
  o.cards = o.cards.filter((c) => c.id !== 'web-1')
  await store.changed(-1)
  assert.equal(store.state.closing?.gone?.id, 'web-1')
  assert.equal(store.closingCard(), store.state.detail)
  assert.equal(await store.close(), false)
  assert.equal(o.sent.length, 0)
})

test('a reload that shows the card closed elsewhere keeps the dialog and its verdict; Close card writes nothing', async () => {
  const { store, o, set } = outside()
  await store.load()
  await store.open('web-1')
  store.startClose('web-1')
  store.state.closing!.verdict = 'Checked.'
  set('web-1', { status: 'done', verdict: 'Closed by an agent.' })
  await store.changed(-1)
  assert.equal(store.closingCard()?.status, 'done')
  assert.equal(store.state.closing?.verdict, 'Checked.')
  assert.equal(await store.close(), false)
  assert.equal(o.sent.length, 0)
  assert.equal(store.state.closing?.verdict, 'Checked.')
  assert.equal(store.cancelClose(), true)
})

test('a close the worker refuses as closed elsewhere keeps the dialog and its verdict, the card in Done, and no error', async () => {
  const { store, o, set } = outside(() => ({
    card: o.cards[0],
    mtime: null,
    closedElsewhere: true,
  }))
  await store.load()
  assert.equal(await store.drop('web-1', 'done', STUDIO_COLUMNS), 'ask')
  store.state.closing!.verdict = 'Checked.'
  // Closed elsewhere before the page heard of it: the board on screen still shows it in review.
  set('web-1', { status: 'done', verdict: 'Closed by an agent.' })
  assert.equal(await store.close(), false)
  assert.equal(store.state.error, '')
  assert.equal(store.state.moving, null)
  assert.equal(store.state.closing?.verdict, 'Checked.')
  assert.equal(store.closingCard()?.status, 'done')
  assert.equal(store.cardOf('web-1')?.status, 'done')
  assert.equal(await store.close(), false)
  assert.equal(o.sent.length, 1)
})

test('a close retried after its answer was lost shuts the dialog when the worker answers with the card', async () => {
  let tries = 0
  const { store, o, set } = outside(() => {
    set('web-1', { status: 'done', verdict: 'Checked.' })
    if (++tries === 1) throw new Error('Orca timed out')
    return { card: o.cards[0], mtime: null }
  })
  await store.load()
  await store.open('web-1')
  store.startClose('web-1')
  store.state.closing!.verdict = 'Checked.'
  assert.equal(await store.close(), false)
  assert.equal(store.state.error, 'Orca timed out')
  assert.equal(store.state.closing?.verdict, 'Checked.')
  assert.equal(await store.close(), true)
  assert.equal(store.state.closing, null)
  assert.equal(o.sent.length, 2)
  assert.equal(store.cardOf('web-1')?.status, 'done')
})

test('a reload that succeeds after a write shows the card as it read it, even back in its old status', async () => {
  // Another writer puts the card back before the reload: the write answers, the board is unchanged.
  const { store } = outside(() => ({ card: null, mtime: 2 }))
  await store.load()
  assert.equal(await store.drop('web-2', 'progress', STUDIO_COLUMNS), 'moved')
  assert.equal(store.cardOf('web-2')?.status, 'pending')
  assert.equal(await store.drop('web-1', 'done', STUDIO_COLUMNS), 'ask')
  assert.equal(await store.close(), true)
  assert.equal(store.cardOf('web-1')?.status, 'review')
  assert.equal(store.state.error, '')
})

test('a write whose reload fails shows the card where the write put it', async () => {
  const { store, o } = outside(() => {
    o.failList = true
    return { card: null, mtime: 2 }
  })
  await store.load()
  assert.equal(await store.drop('web-2', 'progress', STUDIO_COLUMNS), 'moved')
  assert.equal(store.cardOf('web-2')?.status, 'progress')
  assert.match(store.state.error, /^Saved\. Reloading the board failed: list failed/)
})

test('a write still running when the page switches boards moves no card on the new board', async () => {
  const reply = deferred<any>()
  const { store, o } = outside(() => reply.promise)
  await store.load()
  const dropped = store.drop('web-2', 'progress', STUDIO_COLUMNS)
  assert.deepEqual(store.moving, { board: B.file, id: 'web-2', to: 'progress' })
  o.board = M
  o.cards = [card('web-2', 'pending')]
  await store.changed(-1)
  assert.equal(store.state.board?.file, M.file)
  assert.equal(store.moving, null)
  reply.resolve({ card: null, mtime: 2 })
  assert.equal(await dropped, 'moved')
  assert.equal(store.cardOf('web-2')?.status, 'pending')
})

test('a failed list and a failed board lookup keep the cards, the open card and the dialog with its verdict; writes wait for a load', async () => {
  const { store, o } = outside()
  await store.load()
  await store.open('web-1')
  store.startClose('web-1')
  store.state.closing!.verdict = 'Checked.'
  o.failList = true
  o.failWhere = true
  await store.changed(-1)
  assert.equal(store.state.error, 'list failed')
  assert.equal(store.state.board?.file, B.file)
  assert.equal(store.state.cards?.length, 2)
  assert.equal(store.state.openId, 'web-1')
  assert.equal(store.state.detail?.id, 'web-1')
  assert.equal(store.state.closing?.verdict, 'Checked.')
  assert.equal(await store.close(), false)
  assert.equal(store.state.error, UNSURE)
  assert.equal(store.state.closing?.verdict, 'Checked.')
  assert.equal(o.sent.length, 0)
  // A lookup that names the same board is not a load: writes still wait.
  o.failWhere = false
  await store.changed(1)
  assert.equal(await store.close(), false)
  assert.equal(store.state.error, UNSURE)
  // The next poll loads even though the board file did not move; once it reads, Close card writes.
  o.failList = false
  await store.changed(1)
  assert.equal(store.state.error, '')
  assert.equal(await store.close(), true)
  assert.deepEqual(
    o.sent.map((x) => x.name),
    ['kanban.close'],
  )
})

test('while the board is unsure, Send to agent and Resume wait for a load too', async () => {
  const { store, o } = outside()
  await store.load()
  await store.open('web-1')
  const target = { kind: 'new', key: 'new:w', workspaceId: 'w', workspace: 'w', label: 'New agent' }
  assert.equal(await store.startSend(), true)
  store.state.sending!.targets = [target as any]
  store.state.sending!.choice = target.key
  o.failList = true
  o.failWhere = true
  await store.changed(-1)
  assert.equal(await store.send(), false)
  assert.equal(store.state.error, UNSURE)
  assert.ok(store.state.sending)
  await store.resumeSession('session-1')
  assert.equal(store.state.error, UNSURE)
  assert.equal(store.state.resuming, null)
  assert.equal(o.sent.length, 0)
  o.failList = false
  o.failWhere = false
  await store.changed(1)
  await store.resumeSession('session-1')
  assert.deepEqual(
    o.sent.map((x) => x.name),
    ['kanban.resume'],
  )
})

test('closing the detail, or opening another card, drops its Close card dialog', async () => {
  const { store } = dropStore()
  await store.load()
  await store.open('web-1')
  store.startClose('web-1')
  store.closeDetail()
  assert.equal(store.state.closing, null)
  await store.open('web-1')
  store.startClose('web-1')
  await store.open('web-2')
  assert.equal(store.state.closing, null)
})

test('a failed drop puts the card back with the error', async () => {
  const { store } = dropStore(async () => {
    throw new Error('board: card web-1 is locked')
  })
  await store.load()
  assert.equal(await store.drop('web-1', 'review', STUDIO_COLUMNS), 'failed')
  assert.equal(store.state.moving, null)
  assert.equal(store.state.cards?.find((c) => c.id === 'web-1')?.status, 'pending')
  assert.equal(store.state.error, 'board: card web-1 is locked')
})

test('a second drop while one is writing is dropped, as is one during a detail write', async () => {
  const reply = deferred<any>()
  const { store, sent } = dropStore(() => reply.promise)
  await store.load()
  const first = store.drop('web-1', 'progress', STUDIO_COLUMNS)
  assert.equal(await store.drop('web-2', 'pending', STUDIO_COLUMNS), 'refused')
  assert.equal(await store.drop('web-2', 'done', STUDIO_COLUMNS), 'refused')
  reply.resolve({ card: null, mtime: 2 })
  await first
  assert.deepEqual(
    sent.map((s) => s.input.id),
    ['web-1'],
  )
  // And no drop while the Close card dialog is up.
  await store.drop('web-2', 'done', STUDIO_COLUMNS)
  assert.equal(await store.drop('web-1', 'pending', STUDIO_COLUMNS), 'refused')
})

test('the open card keeps its check across a reload whose list leaves it out, then takes the full card', async () => {
  const full = card('web-1', 'pending', { check: 'Tests pass.', description: 'Why it matters' })
  let shows = 0
  const store = createStore({
    request: async (name) => {
      if (name === 'kanban.list')
        return {
          updated: 'u',
          mtime: 1,
          cards: [{ ...full, check: null, description: undefined }],
          board: B,
        }
      shows++
      return { card: full }
    },
  })
  await store.load()
  await store.open('web-1')
  assert.equal(store.state.detail?.check, 'Tests pass.')
  await store.changed(9)
  assert.equal(store.state.detail?.check, 'Tests pass.')
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(shows, 2)
  assert.equal(store.state.detail?.description, 'Why it matters')
})

test('Shift+Right and Shift+Left move through the same drop path; into Done they open the dialog', async () => {
  const { store, sent } = dropStore()
  await store.load()
  // What ui/app.ts does for the focused card: the column beside it, then a drop there.
  const key = (id: string, step: -1 | 1) => {
    const c = store.state.cards!.find((x) => x.id === id)!
    const to = neighbour(STUDIO_COLUMNS, c.status, step)
    return to ? store.drop(id, to, STUDIO_COLUMNS) : Promise.resolve('refused')
  }
  assert.equal(await key('web-1', 1), 'moved')
  assert.equal(await key('web-1', -1), 'moved')
  assert.equal(await key('web-1', -1), 'refused')
  assert.deepEqual(
    sent.map((s) => s.input.status),
    ['progress', 'pending'],
  )
  // web-2 is in review; right of it is blocked, then Done, which asks.
  assert.equal(await key('web-2', 1), 'moved')
  assert.equal(await key('web-2', 1), 'ask')
  assert.equal(sent.length, 3)
})

test('a bound store asks for its root on every read and hears only its own board', async () => {
  const asked: [string, unknown][] = []
  const A = { file: '/store/a.json', name: 'a', root: '/work/a' }
  let mtime = 1
  const api: Api = {
    request: async (name, input) => {
      asked.push([name, input])
      return {
        updated: 'u',
        mtime,
        cards: [card('a-1', 'pending')],
        board: A,
        workspace: null,
        statuses: [],
      }
    },
  }
  const store = createStore(
    api,
    () => {},
    () => {},
    { root: '/work/a' },
  )
  assert.equal(store.bound, '/work/a')
  await store.load()
  assert.deepEqual(asked, [['kanban.list', { root: '/work/a' }]])
  // Another board's change, or a focus change (no board named), from the focused workspace: ignored.
  mtime = 2
  await store.changed(9, '/store/b.json')
  assert.equal(asked.length, 1)
  await store.changed(9, A.file)
  assert.deepEqual(asked[1], ['kanban.list', { root: '/work/a' }])
  assert.equal(store.state.mtime, 2)
  // Unbound, the store follows the focus and names no root.
  const free = createStore(api)
  assert.equal(free.bound, null)
  await free.load()
  assert.deepEqual(asked[2], ['kanban.list', undefined])
})

test('a bound store follows its own poll onto the board its root has now, and still ignores broadcasts', async () => {
  let board = { file: '/store/a.json', name: 'a', root: '/work/a' }
  let reads = 0
  const api: Api = {
    request: async () => {
      reads++
      return {
        updated: 'u',
        mtime: 1,
        cards: [card('a-1', 'pending')],
        board,
        workspace: null,
        statuses: [],
      }
    },
  }
  const store = createStore(
    api,
    () => {},
    () => {},
    { root: '/work/a' },
  )
  await store.load()
  // The root is registered again under another name: its board file changes.
  board = { file: '/store/a2.json', name: 'a2', root: '/work/a' }
  await store.changed(1, '/store/a2.json')
  assert.equal(reads, 1)
  await store.changed(1, '/store/a2.json', true)
  assert.equal(reads, 2)
  assert.equal(store.state.board?.file, '/store/a2.json')
  await store.changed(1, '/store/a.json')
  assert.equal(reads, 2)
})

test('agents: the state comes from the worker; Remove and Add go one at a time and a failure is kept for the footer', async () => {
  const calls: unknown[] = []
  let fail = false
  let edited = false
  const api: Api = {
    request: async (name: string, input?: unknown) => {
      calls.push([name, input])
      if (fail) throw new Error('EACCES')
      const { on, discard } = (input ?? {}) as { on: boolean; discard?: boolean }
      if (name === 'kanban.agents') return { on: true, problem: null, asked: true }
      return edited && !on && !discard
        ? { on: true, problem: null, edited: ['~/.claude/skills'], asked: true }
        : { on, problem: null, asked: true }
    },
  }
  const store = createStore(api)
  await store.loadAgents()
  assert.deepEqual(store.state.agents, { on: true, problem: null, asked: true })
  const first = store.setAgents(false)
  assert.equal(store.state.agentsBusy, true)
  await store.setAgents(true) // refused while the first is out
  await first
  assert.deepEqual(store.state.agents, { on: false, problem: null, asked: true })
  assert.deepEqual(calls, [
    ['kanban.agents', undefined],
    ['kanban.setAgents', { on: false }],
  ])
  // A Remove the worker answers with an edited copy changed nothing: the footer asks. Keep it ends
  // the question, and Turn off sends the Remove again with discard.
  edited = true
  await store.setAgents(false)
  assert.equal(store.state.agentsAsk, true)
  store.askAgentsOff(false)
  assert.equal(store.state.agentsAsk, false)
  await store.setAgents(false)
  await store.setAgents(false, true)
  assert.equal(store.state.agentsAsk, false)
  assert.deepEqual(calls.slice(-3), [
    ['kanban.setAgents', { on: false }],
    ['kanban.setAgents', { on: false }],
    ['kanban.setAgents', { on: false, discard: true }],
  ])
  await store.setAgents(false)
  assert.equal(store.state.agentsAsk, true)
  fail = true
  await store.setAgents(true)
  assert.equal(store.state.agentsAsk, false)
  assert.equal(store.state.agentsError, 'EACCES')
  assert.equal(store.state.agentsBusy, false)
  // A failed press keeps the last answer.
  assert.deepEqual(store.state.agents, {
    on: true,
    problem: null,
    edited: ['~/.claude/skills'],
    asked: true,
  })
})

test('agents: a slow read started before an Add or Remove does not undo its answer', async () => {
  const read = deferred<{ on: boolean; problem: null; asked: true }>()
  const api: Api = {
    request: (name: string, input?: unknown) =>
      name === 'kanban.agents'
        ? read.promise
        : Promise.resolve({ on: (input as { on: boolean }).on, problem: null, asked: true }),
  }
  const store = createStore(api)
  const slow = store.loadAgents()
  await store.setAgents(false)
  read.resolve({ on: true, problem: null, asked: true })
  await slow
  assert.deepEqual(store.state.agents, { on: false, problem: null, asked: true })
})

test("agents: the worker's agents-changed event is the newest answer, over a read still out and a failed press", async () => {
  const read = deferred<{ on: boolean; problem: null; asked: true }>()
  const store = createStore({ request: () => read.promise })
  const slow = store.loadAgents()
  store.state.agentsError = 'EACCES'
  store.agentsChanged({ on: true, problem: null, asked: true })
  read.resolve({ on: false, problem: null, asked: true })
  await slow
  assert.deepEqual(store.state.agents, { on: true, problem: null, asked: true })
  assert.equal(store.state.agentsError, '')
})

/** A store whose `kanban.show` replies are held: `shows[n]` is the n-th read, answered by hand. */
function readStore(file = B.file) {
  type Show = { id: string; ok: (c: Card) => void; no: (m: string) => void }
  const shows: Show[] = []
  let mtime = 1
  const store = createStore({
    request: (name, input: any) => {
      if (name === 'kanban.list')
        return Promise.resolve({
          updated: 'u',
          mtime,
          cards: [card('web-1', 'review'), card('web-2', 'review')],
          board: { ...B, file },
        })
      return new Promise((resolve, reject) => {
        shows.push({
          id: input.id,
          ok: (c) => resolve({ card: c }),
          no: (m) => reject(new Error(m)),
        })
      })
    },
  })
  return { store, shows, setMtime: (m: number) => (mtime = m) }
}
const full = (id: string, description: string) =>
  card(id, 'review', { description, check: `check ${description}` })
const tick = () => new Promise((r) => setTimeout(r, 0))

test('a failed read is retried by the next changed() on an unchanged board; a success clears the mark', async () => {
  const { store, shows } = readStore()
  await store.load()
  const opening = store.open('web-1')
  shows[0].no('busy')
  await opening
  assert.equal(store.state.error, 'busy')
  const retried = store.changed(1)
  assert.equal(shows.length, 2)
  shows[1].ok(full('web-1', 'two'))
  await retried
  assert.equal(store.state.detail?.description, 'two')
  await store.changed(1)
  assert.equal(shows.length, 2)
})

test('a silent refresh failure is retried too, and stays silent', async () => {
  const { store, shows, setMtime } = readStore()
  await store.load()
  const opening = store.open('web-1')
  shows[0].ok(full('web-1', 'one'))
  await opening
  setMtime(2)
  await store.changed(2)
  await tick()
  assert.equal(shows.length, 2)
  shows[1].no('busy')
  await tick()
  assert.equal(store.state.error, '')
  assert.equal(store.state.detail?.description, 'one')
  const retried = store.changed(2)
  assert.equal(shows.length, 3)
  shows[2].ok(full('web-1', 'three'))
  await retried
  assert.equal(store.state.detail?.description, 'three')
})

test('an older open reply arriving after a newer one is dropped', async () => {
  const { store, shows } = readStore()
  await store.load()
  const first = store.open('web-1')
  const second = store.open('web-1')
  shows[1].ok(full('web-1', 'new'))
  await second
  shows[0].ok(full('web-1', 'old'))
  await first
  assert.equal(store.state.detail?.description, 'new')
})

test('an older failure arriving after a newer success neither shows an error nor marks a retry', async () => {
  const { store, shows } = readStore()
  await store.load()
  const first = store.open('web-1')
  const second = store.open('web-1')
  shows[1].ok(full('web-1', 'new'))
  await second
  shows[0].no('late')
  await first
  assert.equal(store.state.error, '')
  await store.changed(1)
  assert.equal(shows.length, 2)
})

test('an older refresh reply arriving after a newer one is dropped', async () => {
  const { store, shows, setMtime } = readStore()
  await store.load()
  const opening = store.open('web-1')
  shows[0].ok(full('web-1', 'zero'))
  await opening
  setMtime(2)
  await store.changed(2)
  setMtime(3)
  await store.changed(3)
  await tick()
  assert.equal(shows.length, 3)
  shows[2].ok(full('web-1', 'newest'))
  await tick()
  shows[1].ok(full('web-1', 'older'))
  await tick()
  assert.equal(store.state.detail?.description, 'newest')
})

test('reopening the open card keeps its detail while the read runs', async () => {
  const { store, shows } = readStore()
  await store.load()
  const opening = store.open('web-1')
  shows[0].ok(full('web-1', 'one'))
  await opening
  const again = store.open('web-1')
  assert.equal(store.state.detail?.check, 'check one')
  assert.equal(store.state.detail?.description, 'one')
  shows[1].ok(full('web-1', 'two'))
  await again
  assert.equal(store.state.detail?.description, 'two')
})

test('reopening with a failing read keeps the detail and shows the error', async () => {
  const { store, shows } = readStore()
  await store.load()
  const opening = store.open('web-1')
  shows[0].ok(full('web-1', 'one'))
  await opening
  const again = store.open('web-1')
  shows[1].no('busy')
  await again
  assert.equal(store.state.detail?.description, 'one')
  assert.equal(store.state.error, 'busy')
})

test("a Show that succeeds after a failed one takes the failure's error off screen at once", async () => {
  let fail = true
  let renders = 0
  const store = createStore(
    {
      request: async (name) => {
        if (name === 'kanban.list')
          return { updated: 'u', mtime: 1, cards: [card('web-1', 'review')], board: B }
        if (name === 'kanban.show') return { card: full('web-1', 'one') }
        if (name === 'kanban.showAgent') {
          if (fail) throw new Error('No such terminal')
          return { focused: true }
        }
        throw new Error(`unexpected ${name}`)
      },
    },
    () => renders++,
  )
  await store.load()
  await store.open('web-1')
  await store.showSession('t1')
  assert.equal(store.state.error, 'No such terminal')
  fail = false
  const before = renders
  await store.showSession('t1')
  assert.equal(store.state.error, '')
  assert.equal(renders, before + 1)
  // A success with no error on screen renders nothing.
  await store.showSession('t1')
  assert.equal(renders, before + 1)
})

test('closing the card or opening another cancels a pending retry', async () => {
  const { store, shows } = readStore()
  await store.load()
  const a = store.open('web-1')
  shows[0].no('busy')
  await a
  store.closeDetail()
  await store.changed(1)
  assert.equal(shows.length, 1)
  const b = store.open('web-1')
  shows[1].no('busy')
  await b
  const c = store.open('web-2')
  shows[2].ok(full('web-2', 'two'))
  await c
  await store.changed(1)
  assert.equal(shows.length, 3)
})

test('the board switching cancels a pending retry', async () => {
  let file = B.file
  let shows = 0
  const store = createStore({
    request: async (name) => {
      if (name === 'kanban.list')
        return { updated: 'u', mtime: 1, cards: [card('web-1', 'review')], board: { ...B, file } }
      shows++
      throw new Error('busy')
    },
  })
  await store.load()
  await store.open('web-1')
  assert.equal(shows, 1)
  file = '/work/arcade/.kanban.json'
  await store.load({ quiet: true })
  await tick()
  assert.equal(store.state.openId, null)
  const before = shows
  await store.changed(1)
  assert.equal(shows, before)
})

test('a poll while a retry read is pending starts no second read; a failed retry marks the card again', async () => {
  const { store, shows } = readStore()
  await store.load()
  const opening = store.open('web-1')
  shows[0].no('busy')
  await opening
  const retried = store.changed(1)
  assert.equal(shows.length, 2)
  void store.changed(1)
  void store.changed(1)
  assert.equal(shows.length, 2)
  shows[1].no('still busy')
  await retried
  const again = store.changed(1)
  assert.equal(shows.length, 3)
  shows[2].ok(full('web-1', 'three'))
  await again
  assert.equal(store.state.detail?.description, 'three')
})

test('a reopen after a failure is not superseded by a poll while it is in flight', async () => {
  const { store, shows } = readStore()
  await store.load()
  const opening = store.open('web-1')
  shows[0].no('busy')
  await opening
  const again = store.open('web-1')
  void store.changed(1)
  assert.equal(shows.length, 2)
  shows[1].ok(full('web-1', 'two'))
  await again
  assert.equal(store.state.detail?.description, 'two')
})

test("a full read still out when a write's card is applied is dropped", async () => {
  let answer: (c: Card) => void = () => {}
  let lists = 0
  let reads = 0
  const store = createStore({
    request: (name) => {
      // The reload after the write fails, so no newer read hides the order of the two answers.
      if (name === 'kanban.list')
        return ++lists === 1
          ? Promise.resolve({ updated: 'u', mtime: 1, cards: [card('web-1', 'review')], board: B })
          : Promise.reject(new Error('busy'))
      if (name === 'kanban.note')
        return Promise.resolve({ card: full('web-1', 'written'), mtime: 2 })
      if (name === 'kanban.where') return Promise.resolve({ board: B, workspace: null })
      if (name !== 'kanban.show') return Promise.reject(new Error('busy'))
      if (++reads === 1) return Promise.reject(new Error('busy'))
      return new Promise((resolve) => (answer = (c) => resolve({ card: c })))
    },
  })
  await store.load()
  await store.open('web-1')
  const retried = store.changed(1)
  store.state.noteDraft = 'hello'
  await store.note()
  assert.equal(store.state.detail?.description, 'written')
  answer(full('web-1', 'older'))
  await retried
  assert.equal(store.state.detail?.description, 'written')
})

test('Close card works on the open card after a status row move whose reload failed', async () => {
  let lists = 0
  const sent: [string, unknown][] = []
  const api: Api = {
    request: async (name, input) => {
      if (name === 'kanban.list') {
        if (++lists > 1) throw new Error('board is locked')
        return { updated: 'u', mtime: 1, cards: [card('web-1', 'done')], board: B }
      }
      if (name === 'kanban.show') return { card: card('web-1', 'done') }
      if (name === 'kanban.where') return { board: B, workspace: null }
      sent.push([name, input])
      return { card: card('web-1', 'review'), mtime: 2 }
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  assert.equal(await store.move('review'), true)
  assert.match(store.state.error, /^Saved\. Reloading the board failed/)
  assert.equal(store.state.detail?.status, 'review')
  assert.equal(store.state.cards?.[0].status, 'done')
  assert.equal(await store.move('done'), false)
  assert.equal(store.state.closing?.id, 'web-1')
  assert.equal(await store.close(), true)
  assert.equal(sent[1][0], 'kanban.close')
  assert.equal((sent[1][1] as { id: string }).id, 'web-1')
})

// A send's outcome outlives the preview that started it.
const sentOf = (s: { state: { sent: Sent | null } }) => s.state.sent
const SEND_TARGET = {
  kind: 'new' as const,
  key: 'new:w1',
  workspaceId: 'w1',
  workspace: 'studio',
  label: 'Reviewing',
}
function sendApi(gate: Promise<void>, opts: { fail?: Error; boards?: { file: string }[] } = {}) {
  const calls: string[] = []
  let boardNow = 0
  const api: Api = {
    request: async (name, input: any) => {
      calls.push(name)
      if (name === 'kanban.list')
        return {
          updated: 'u',
          mtime: 1,
          cards: [card('web-1', 'pending'), card('web-2', 'pending')],
          board: opts.boards ? opts.boards[boardNow] : B,
        }
      if (name === 'kanban.show') return { card: card(input.id, 'pending') }
      if (name === 'kanban.sendPreview') return { prompt: 'p', targets: [SEND_TARGET] }
      if (name === 'kanban.send') {
        await gate
        if (opts.fail) throw opts.fail
        return { target: SEND_TARGET, terminalId: 't9' }
      }
      throw new Error(`unexpected ${name}`)
    },
  }
  return {
    api,
    calls,
    showBoard: (i: number) => {
      boardNow = i
    },
  }
}

test('a send that settles after its detail closed shows its receipt, once, when the card opens again', async () => {
  const gate = deferred<void>()
  const { api } = sendApi(gate.promise)
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const sending = store.send()
  store.closeDetail()
  await store.open('web-2')
  assert.equal(store.state.sent, null)
  gate.resolve()
  assert.equal(await sending, true)
  assert.equal(store.state.sent, null)
  await store.open('web-1')
  assert.equal(sentOf(store)?.id, 'web-1')
  assert.deepEqual(sentOf(store)?.target, SEND_TARGET)
  store.closeDetail()
  await store.open('web-1')
  assert.equal(store.state.sent, null)
})

test('a send that timed out after its detail closed warns when the card opens again', async () => {
  const gate = deferred<void>()
  const { api } = sendApi(gate.promise, {
    fail: Object.assign(new Error('Request timed out'), { code: 'timeout' }),
  })
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const sending = store.send()
  store.closeDetail()
  gate.resolve()
  assert.equal(await sending, false)
  assert.equal(store.state.error, '')
  await store.open('web-1')
  assert.match(store.state.error, /^web-1: Orca did not hear back in time/)
  assert.match(store.state.error, /Look at the target before sending it again/)
})

test('a failed send is emitted before the preview refresh answers', async () => {
  const gate = deferred<void>()
  const refresh = deferred<void>()
  const { api } = sendApi(gate.promise, { fail: new Error('That target is gone') })
  let failed = false
  const errors: string[] = []
  const store = createStore(
    {
      request: async (name, input) => {
        if (name === 'kanban.sendPreview' && failed) await refresh.promise
        return api.request(name, input).catch((e) => {
          if (name === 'kanban.send') failed = true
          throw e
        })
      },
    },
    () => errors.push(store.state.error),
  )
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const sending = store.send()
  store.closeDetail()
  await store.open('web-1')
  await store.startSend()
  gate.resolve()
  await new Promise((r) => setTimeout(r, 0))
  assert.ok(errors.includes('web-1: That target is gone'))
  refresh.resolve()
  assert.equal(await sending, false)
})

test('a send that settles while its card is open again shows its receipt at once, over a new preview', async () => {
  const gate = deferred<void>()
  const { api, calls } = sendApi(gate.promise)
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const first = store.send()
  store.closeDetail()
  await store.open('web-1')
  gate.resolve()
  assert.equal(await first, true)
  assert.equal(sentOf(store)?.id, 'web-1')

  const gate2 = deferred<void>()
  const second = sendApi(gate2.promise)
  const again = createStore(second.api)
  await again.load()
  await again.open('web-1')
  await again.startSend()
  const out = again.send()
  again.closeDetail()
  await again.open('web-1')
  await again.startSend()
  assert.equal(again.state.sending?.pending, true)
  gate2.resolve()
  assert.equal(await out, true)
  assert.equal(again.state.sending, null)
  assert.equal(again.state.sent?.id, 'web-1')
  assert.equal(second.calls.filter((n) => n === 'kanban.send').length, 1)
  assert.equal(calls.filter((n) => n === 'kanban.send').length, 1)
})

test('a send outcome belongs to its board: another board with the same card id does not show it', async () => {
  const gate = deferred<void>()
  const other = { file: '/work/other/.kanban.json', name: 'other' }
  const { api, showBoard } = sendApi(gate.promise, { boards: [B, other] })
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const sending = store.send()
  showBoard(1)
  await store.changed(1, other.file)
  assert.equal(store.state.board?.file, other.file)
  assert.equal(store.state.openId, null)
  gate.resolve()
  assert.equal(await sending, true)
  await store.open('web-1')
  assert.equal(store.state.sent, null)
  store.closeDetail()
  showBoard(0)
  await store.changed(1, B.file)
  assert.equal(store.state.board?.file, B.file)
  await store.open('web-1')
  assert.equal(sentOf(store)?.id, 'web-1')
})

test('Send to agent on a card that is not open: its receipt goes to its dialog, not to the card', async () => {
  const gate = deferred<void>()
  const { api, calls } = sendApi(gate.promise)
  const store = createStore(api)
  await store.load()
  assert.equal(store.state.openId, null)
  assert.equal(await store.startSend('web-2'), true)
  assert.equal(store.state.sending?.id, 'web-2')
  assert.equal(store.state.sending?.loading, false)
  assert.equal(store.sendDialogCard()?.id, 'web-2')
  assert.equal(await store.startSend('nope-1'), false)
  const sending = store.send()
  assert.equal(store.state.sending?.pending, true)
  // The dialog cannot be shut, nor the card sent again, while it is out.
  assert.equal(store.cancelSend(), false)
  assert.equal(await store.send(), false)
  gate.resolve()
  assert.equal(await sending, true)
  assert.equal(store.state.sending, null)
  assert.equal(sentOf(store)?.id, 'web-2')
  assert.equal(store.sendDialogCard()?.id, 'web-2')
  assert.equal(calls.filter((n) => n === 'kanban.send').length, 1)
  // Opening the card later finds no second receipt waiting.
  store.dismissSent()
  await store.open('web-2')
  assert.equal(store.state.sent, null)
})

test('a failed send of a card that is not open shows its error in the page, with fresh targets', async () => {
  const gate = deferred<void>()
  const { api, calls } = sendApi(gate.promise, { fail: new Error('That target is gone') })
  const store = createStore(api)
  await store.load()
  await store.startSend('web-1')
  const sending = store.send()
  gate.resolve()
  assert.equal(await sending, false)
  assert.equal(store.state.error, 'That target is gone')
  assert.equal(store.state.sending?.pending, false)
  assert.equal(calls.filter((n) => n === 'kanban.sendPreview').length, 2)
  assert.equal(store.cancelSend(), true)
})

test('a send whose dialog was shut by a board switch settles for the card, not for the page', async () => {
  const gate = deferred<void>()
  const other = { file: '/work/other/.kanban.json', name: 'other' }
  const { api, showBoard } = sendApi(gate.promise, { boards: [B, other] })
  const store = createStore(api)
  await store.load()
  await store.startSend('web-1')
  const sending = store.send()
  showBoard(1)
  await store.changed(1, other.file)
  assert.equal(store.state.sending, null)
  gate.resolve()
  assert.equal(await sending, true)
  assert.equal(store.state.sent, null)
  store.closeDetail()
  showBoard(0)
  await store.changed(1, B.file)
  await store.open('web-1')
  assert.equal(sentOf(store)?.id, 'web-1')
})

const OTHER = { file: '/work/other/.kanban.json', name: 'other' }
/** The board switched away and back, which shuts the send dialog. */
async function awayAndBack(
  store: ReturnType<typeof createStore>,
  showBoard: (i: number) => void,
): Promise<void> {
  showBoard(1)
  await store.changed(1, OTHER.file)
  showBoard(0)
  await store.changed(1, B.file)
}
const sendRequests = (calls: string[]) => calls.filter((n) => n === 'kanban.send').length

test('a card sent from its menu, the board switched away and back, then sent again: one send, one receipt', async () => {
  const gate = deferred<void>()
  const { api, calls, showBoard } = sendApi(gate.promise, { boards: [B, OTHER] })
  const store = createStore(api)
  await store.load()
  await store.startSend('web-1')
  const first = store.send()
  await awayAndBack(store, showBoard)
  assert.equal(store.state.sending, null)
  await store.startSend('web-1')
  assert.equal((store.state as State).sending?.pending, true)
  assert.equal(await store.send(), false)
  gate.resolve()
  assert.equal(await first, true)
  assert.equal(store.state.sending, null)
  assert.equal(sentOf(store)?.id, 'web-1')
  assert.equal(sendRequests(calls), 1)
  // Nothing is left to show when the card opens.
  store.dismissSent()
  await store.open('web-1')
  assert.equal(store.state.sent, null)
  assert.equal(store.state.error, '')
})

test('a send that settled while its board was away shows its receipt on the next menu send, once', async () => {
  const gate = deferred<void>()
  const { api, calls, showBoard } = sendApi(gate.promise, { boards: [B, OTHER] })
  const store = createStore(api)
  await store.load()
  await store.startSend('web-1')
  const first = store.send()
  showBoard(1)
  await store.changed(1, OTHER.file)
  gate.resolve()
  assert.equal(await first, true)
  showBoard(0)
  await store.changed(1, B.file)
  const previews = calls.filter((n) => n === 'kanban.sendPreview').length
  assert.equal(await store.startSend('web-1'), true)
  assert.equal(store.state.sending, null)
  assert.equal(sentOf(store)?.id, 'web-1')
  assert.equal(store.sendDialogCard()?.id, 'web-1')
  assert.equal(calls.filter((n) => n === 'kanban.sendPreview').length, previews)
  // The next Send opens a fresh preview, and the card shows no stale receipt.
  store.dismissSent()
  assert.equal(await store.startSend('web-1'), true)
  assert.equal((store.state as State).sending?.id, 'web-1')
  assert.equal(calls.filter((n) => n === 'kanban.sendPreview').length, previews + 1)
  assert.equal(store.cancelSend(), true)
  await store.open('web-1')
  assert.equal(store.state.sent, null)
  assert.equal(sendRequests(calls), 1)
})

test('a send that timed out while its board was away shows its warning on the next menu send, with no dialog', async () => {
  const gate = deferred<void>()
  const { api, calls, showBoard } = sendApi(gate.promise, {
    boards: [B, OTHER],
    fail: Object.assign(new Error('Request timed out'), { code: 'timeout' }),
  })
  const store = createStore(api)
  await store.load()
  await store.startSend('web-1')
  const first = store.send()
  showBoard(1)
  await store.changed(1, OTHER.file)
  gate.resolve()
  assert.equal(await first, false)
  showBoard(0)
  await store.changed(1, B.file)
  assert.equal(store.state.error, '')
  assert.equal(await store.startSend('web-1'), true)
  assert.equal(store.state.sending, null)
  assert.equal(store.state.sent, null)
  assert.match(store.state.error, /^web-1: Orca did not hear back in time/)
  assert.equal(store.sendDialogCard(), undefined)
  // Opening the card afterwards shows nothing more, and nothing went out twice.
  store.cancelSend()
  await store.open('web-1')
  assert.equal(store.state.error, '')
  assert.equal(sendRequests(calls), 1)
})

test('the send dialog keeps drawing its card after the board stops listing it', async () => {
  const gate = deferred<void>()
  let cards = [card('web-1', 'pending'), card('web-2', 'pending')]
  const api: Api = {
    request: async (name, input: any) => {
      if (name === 'kanban.list') return { updated: 'u', mtime: 1, cards, board: B }
      if (name === 'kanban.sendPreview') return { prompt: 'p', targets: [SEND_TARGET] }
      if (name === 'kanban.send') {
        await gate.promise
        return { target: SEND_TARGET, terminalId: 't9' }
      }
      throw new Error(`unexpected ${name} ${input.id}`)
    },
  }
  const store = createStore(api)
  await store.load()
  await store.startSend('web-1')
  const sending = store.send()
  cards = [cards[1]]
  await store.load({ quiet: true })
  assert.equal(store.cardOf('web-1'), undefined)
  assert.equal(store.sendDialogCard()?.title, 'Card web-1')
  gate.resolve()
  await sending
  assert.equal(sentOf(store)?.id, 'web-1')
  assert.equal(store.sendDialogCard()?.id, 'web-1')
  store.dismissSent()
  assert.equal(store.sendDialogCard(), undefined)
})

/** A stand-in worker for a board whose done and archived cards sit in its archive: `active` is what
 * kanban.list answers, `archived` what kanban.archive answers, `chunk` cards at a time, with `stamp`.
 * kanban.move and kanban.close move the card between the two and give the board a new stamp. */
function archiveBoard() {
  const o = {
    active: [card('web-1', 'review'), card('web-2', 'pending')],
    archived: [card('web-3', 'done'), card('web-4', 'archived'), card('web-5', 'done')],
    stamp: 's1',
    chunk: 2,
    /** Changes the archive between the first and the second chunk of the next load, once. */
    midLoad: null as null | (() => void),
    /** While set, kanban.archive waits for it, then fails when `archiveFails` is set. */
    archiveWait: null as null | Promise<void>,
    archiveFails: false,
    asked: [] as { name: string; input: any }[],
  }
  const store = createStore({
    request: async (name, input: any) => {
      o.asked.push({ name, input })
      if (name === 'kanban.list')
        return {
          updated: 'u',
          mtime: o.stamp,
          cards: o.active,
          archive: { counts: [['web', null, 2, 1]], repos: {}, stamp: o.stamp },
          board: B,
        }
      if (name === 'kanban.archive') {
        if (o.archiveWait) await o.archiveWait
        if (o.archiveFails) throw new Error('archive unreadable')
        const stamp = o.stamp
        if (input.offset > 0 && o.midLoad) {
          o.midLoad()
          o.midLoad = null
        }
        const next = input.offset + o.chunk
        return {
          stamp: input.offset > 0 ? o.stamp : stamp,
          cards: o.archived.slice(input.offset, next),
          total: o.archived.length,
          next: next < o.archived.length ? next : null,
        }
      }
      if (name === 'kanban.show') {
        const found = [...o.active, ...o.archived].find((c) => c.id === input.id)
        if (!found) throw new Error(`No card ${input.id}`)
        return { card: found }
      }
      if (name === 'kanban.move' || name === 'kanban.close') {
        const status: Status = name === 'kanban.move' ? input.status : 'done'
        const was = [...o.active, ...o.archived].find((c) => c.id === input.id)!
        const moved = { ...was, status }
        const finished = status === 'done' || status === 'archived'
        o.active = o.active.filter((c) => c.id !== input.id)
        o.archived = o.archived.filter((c) => c.id !== input.id)
        if (finished) o.archived = [...o.archived, moved]
        else o.active = [...o.active, moved]
        o.stamp = `${o.stamp}+`
        return { card: moved, mtime: 1 }
      }
      if (name === 'kanban.sessions') return { sessions: {}, workspaces: {} }
      throw new Error(`unexpected ${name}`)
    },
  })
  const archiveCalls = () => o.asked.filter((a) => a.name === 'kanban.archive').length
  const settle = () => new Promise((r) => setTimeout(r, 0))
  return { store, o, archiveCalls, settle }
}

test('the archive loads only while the page shows it, chunk by chunk, and again when its stamp moves', async () => {
  const { store, o, archiveCalls, settle } = archiveBoard()
  await store.load()
  assert.deepEqual(
    store.state.cards?.map((c) => c.id),
    ['web-1', 'web-2'],
  )
  assert.deepEqual(store.state.archive.counts, [['web', null, 2, 1]])
  await settle()
  assert.equal(archiveCalls(), 0)
  assert.equal(store.state.archived === null, true)
  store.wantArchive(true)
  await settle()
  assert.deepEqual(
    store.state.archived?.map((c) => c.id),
    ['web-3', 'web-4', 'web-5'],
  )
  assert.equal(archiveCalls(), 2)
  assert.deepEqual(
    store.everyCard().map((c) => c.id),
    ['web-1', 'web-2', 'web-3', 'web-4', 'web-5'],
  )
  // A reload with the same stamp keeps what is loaded.
  await store.load()
  await settle()
  assert.equal(archiveCalls(), 2)
  // A new stamp loads it again while it is shown, and not while it is not.
  o.archived = [...o.archived, card('web-6', 'done')]
  o.stamp = 's2'
  store.wantArchive(false)
  await store.load()
  await settle()
  assert.equal(archiveCalls(), 2)
  store.wantArchive(true)
  await settle()
  assert.equal(store.state.archived?.length, 4)
  assert.equal(store.state.archivedStamp, 's2')
})

test('a load whose chunks name different stamps starts over', async () => {
  const { store, o, settle } = archiveBoard()
  await store.load()
  o.midLoad = () => {
    o.archived = [card('web-7', 'done'), ...o.archived]
    o.stamp = 's2'
  }
  store.wantArchive(true)
  await settle()
  await settle()
  assert.equal(store.state.archivedStamp, 's2')
  assert.deepEqual(
    store.state.archived?.map((c) => c.id),
    ['web-7', 'web-3', 'web-4', 'web-5'],
  )
})

test('a card in the archive opens, is read again on each reload, and drops back to its column', async () => {
  const { store, o, settle } = archiveBoard()
  await store.load()
  store.wantArchive(true)
  await settle()
  await store.open('web-3')
  assert.equal(store.state.detail?.status, 'done')
  o.archived = o.archived.map((c) => (c.id === 'web-3' ? { ...c, title: 'Renamed' } : c))
  await store.load()
  await settle()
  assert.equal(store.state.detail?.title, 'Renamed')
  assert.equal(store.cardOf('web-4')?.status, 'archived')
})

test('a Close card dialog whose card closed elsewhere shows it Done, read on its own once the active cards no longer list it', async () => {
  const { store, o } = archiveBoard()
  await store.load()
  assert.equal(store.startClose('web-2'), true)
  store.state.closing!.verdict = 'Checked.'
  o.active = [card('web-1', 'review')]
  o.archived = [...o.archived, card('web-2', 'done', { verdict: 'Closed by an agent.' })]
  await store.load()
  assert.equal(store.state.closing?.gone === null, true)
  assert.equal(store.closingCard()?.status, 'done')
  assert.equal(await store.close(), false)
  // Removed from the board altogether: gone, as last seen.
  o.archived = o.archived.filter((c) => c.id !== 'web-2')
  await store.load()
  assert.equal(store.state.closing?.gone?.id, 'web-2')
})

test('the active cards decide over an archived copy of the same id, wherever the archive is held', async () => {
  const { store, o, settle } = archiveBoard()
  await store.load()
  store.wantArchive(true)
  await settle()
  // Moved back to the active list elsewhere: the next list answer has it, the archive held still does.
  o.active = [...o.active, card('web-3', 'review')]
  o.archived = o.archived.filter((c) => c.id !== 'web-3')
  store.wantArchive(false)
  await store.load()
  await settle()
  assert.equal(
    store.state.archived?.some((c) => c.id === 'web-3'),
    true,
  )
  const copies = store.everyCard().filter((c) => c.id === 'web-3')
  assert.deepEqual(
    copies.map((c) => c.status),
    ['review'],
  )
  assert.equal(store.cardOf('web-3')?.status, 'review')
})

test("the page's own move to Archived shows the write's card until a newer archive lands; a failed load keeps it", async () => {
  const { store, o, settle } = archiveBoard()
  await store.load()
  store.wantArchive(true)
  await settle()
  const statuses = (id: string) =>
    store
      .everyCard()
      .filter((c) => c.id === id)
      .map((c) => c.status)
  let release = () => {}
  o.archiveWait = new Promise((r) => (release = r))
  await store.open('web-1')
  assert.equal(await store.move('archived'), true)
  // The reload's list no longer has it and the archive's load is still out.
  assert.equal(
    store.state.cards?.some((c) => c.id === 'web-1'),
    false,
  )
  assert.deepEqual(statuses('web-1'), ['archived'])
  o.archiveFails = true
  release()
  await settle()
  await settle()
  assert.deepEqual(statuses('web-1'), ['archived'])
  o.archiveWait = null
  o.archiveFails = false
  o.stamp = `${o.stamp}+`
  await store.load()
  await settle()
  assert.equal(store.state.archivedStamp, o.stamp)
  assert.deepEqual(statuses('web-1'), ['archived'])
  // Now only the archive holds it: moved back elsewhere, the list alone shows it.
  o.archived = o.archived.filter((c) => c.id !== 'web-1')
  o.active = [...o.active, card('web-1', 'pending')]
  await store.load()
  assert.deepEqual(statuses('web-1'), ['pending'])
})

test('sizes: the list turns them on, and the size menu sets or clears the open card size', async () => {
  const sent: unknown[] = []
  let sizes = false
  let c = card('web-1', 'pending', { size: 'M' })
  const api: Api = {
    request: async (name, input: any) => {
      if (name === 'kanban.list')
        return { updated: 'u', mtime: 1, cards: [c], board: B, ...(sizes ? { sizes: true } : {}) }
      if (name === 'kanban.show') return { card: c }
      sent.push([name, input])
      c = { ...c, size: input.size || null }
      return { card: c, mtime: 2 }
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  assert.equal(store.state.sizes, false)
  // Sizes off: the menu writes nothing.
  assert.equal(await store.setSize('S'), false)
  sizes = true
  await store.load()
  assert.equal(store.state.sizes, true)
  // The size the card has already, or one the board does not take, writes nothing.
  assert.equal(await store.setSize('M'), false)
  assert.equal(await store.setSize('XXL' as any), false)
  assert.equal(await store.setSize('S'), true)
  assert.equal(store.state.detail?.size, 'S')
  assert.equal(await store.setSize(''), true)
  assert.equal(store.state.detail?.size, null)
  assert.deepEqual(sent, [
    ['kanban.setSize', { id: 'web-1', size: 'S', board: B.file }],
    ['kanban.setSize', { id: 'web-1', size: '', board: B.file }],
  ])
  sizes = false
  await store.load()
  assert.equal(store.state.sizes, false)
})

test('setSize takes the card id: a card that is not open can be sized, the open one stays the default', async () => {
  const sent: any[] = []
  let cards = [card('web-1', 'pending'), card('web-2', 'review', { size: 'S' })]
  const api: Api = {
    request: async (name, input: any) => {
      if (name === 'kanban.list') return { updated: 'u', mtime: 1, cards, board: B, sizes: true }
      if (name === 'kanban.show') return { card: cards.find((c) => c.id === input.id) }
      sent.push([name, input])
      cards = cards.map((c) => (c.id === input.id ? { ...c, size: input.size || null } : c))
      return { card: cards.find((c) => c.id === input.id), mtime: 2 }
    },
  }
  const store = createStore(api)
  await store.load()
  assert.equal(store.state.detail, null)
  assert.equal(await store.setSize('L'), false)
  assert.equal(await store.setSize('L', 'web-1'), true)
  assert.equal(store.state.cards?.find((c) => c.id === 'web-1')?.size, 'L')
  // The card's own size, or a card the board does not list: nothing is written.
  assert.equal(await store.setSize('S', 'web-2'), false)
  assert.equal(await store.setSize('M', 'nope-1'), false)
  assert.equal(await store.setSize('XXL' as any, 'web-2'), false)
  await store.open('web-2')
  assert.equal(await store.setSize('XL'), true)
  assert.equal(await store.setSize('XS', 'web-1'), true)
  assert.deepEqual(sent, [
    ['kanban.setSize', { id: 'web-1', size: 'L', board: B.file }],
    ['kanban.setSize', { id: 'web-2', size: 'XL', board: B.file }],
    ['kanban.setSize', { id: 'web-1', size: 'XS', board: B.file }],
  ])
})

test('a size write runs one at a time and marks the detail pending while it runs', async () => {
  const gate = deferred<void>()
  const sent: unknown[] = []
  const c = card('web-1', 'pending')
  const api: Api = {
    request: async (name, input: any) => {
      if (name === 'kanban.list')
        return { updated: 'u', mtime: 1, cards: [c], board: B, sizes: true }
      if (name === 'kanban.show') return { card: c }
      sent.push([name, input])
      await gate.promise
      return { card: { ...c, size: input.size }, mtime: 2 }
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  const first = store.setSize('L')
  assert.equal(store.state.pending, 'size')
  assert.equal(await store.setSize('XS'), false)
  gate.resolve()
  assert.equal(await first, true)
  assert.equal(store.state.pending, null)
  assert.deepEqual(sent, [['kanban.setSize', { id: 'web-1', size: 'L', board: B.file }]])
})
