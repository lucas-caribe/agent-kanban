// The sessions on a card on the pages: which one the card is on, the chip, the Agent row, the send
// guard and badge (ui/sessions.ts, ui/view.ts), and the store's live state against a stand-in worker.
import { assert, test } from 'orca/testing'
import type { Card, LiveSessions, SendTarget, Session } from '../../src/protocol'
import {
  applyStatus,
  canResume,
  cardSessions,
  howLong,
  liveSession,
  mergeLive,
  needsLive,
  onCardFirst,
  sessionName,
} from '../sessions'
import {
  cardHtml,
  detailHtml,
  ICON,
  rowHtml,
  sendDialogHtml,
  sendMenuGroups,
  sentHtml,
  sentWarns,
  sessionsPropHtml,
  type DetailState,
  type SendDialog,
} from '../view'
import { createStore, type Api } from '../store'
import { friendlyDate } from '../model'

/** When session `n` took the card: `10 - n` days before today at 10:00 (local time), so a higher
 * `n` is newer, whatever today is. */
const at = (n: number): string => {
  const d = new Date()
  d.setDate(d.getDate() - (10 - n))
  const p = (v: number) => String(v).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} 10:00`
}
const term = (n: number, extra: Partial<Session> = {}): Session => ({
  kind: 'terminal',
  at: at(n),
  via: 'sent',
  agent: 'claude',
  workspace: 'w-web',
  terminal: `t${n}`,
  resume: `r${n}`,
  ...extra,
})
const chat = (n: number, extra: Partial<Session> = {}): Session => ({
  kind: 'chat',
  at: at(n),
  via: 'sent',
  agent: 'claude',
  workspace: 'w-web',
  chat: `c${n}`,
  ...extra,
})
const card = (id: string, sessions?: Session[], extra: Partial<Card> = {}): Card => ({
  id,
  project: 'web',
  title: `Card ${id}`,
  status: 'progress',
  model: null,
  ref: null,
  repo: null,
  deps: [],
  check: null,
  parent: null,
  notes: [],
  verdict: null,
  ...(sessions ? { sessions } : {}),
  ...extra,
})
const live = (sessions: LiveSessions['sessions']): LiveSessions => ({
  sessions,
  workspaces: { 'w-web': 'web-app', 'w-api': 'api' },
})

test('the card is on its newest live session, else its newest; the others follow newest first', () => {
  const c = card('web-1', [term(1), term(2), chat(3)])
  const none = live({})
  assert.deepEqual(
    cardSessions(c, none).map((r) => r.session.at),
    [at(3), at(2), at(1)],
  )
  const two = live({ 'terminal:t2#r2': { state: 'idle' }, 'chat:c3': { state: 'closed' } })
  assert.deepEqual(
    cardSessions(c, two).map((r) => r.session.terminal ?? r.session.chat),
    ['t2', 'c3', 't1'],
  )
  assert.equal(liveSession(c, two)?.session.terminal, 't2')
  assert.equal(liveSession(c, none), null)
  assert.equal(liveSession(card('web-2'), none), null)
})

test('the pages poll while some session is not known to be closed', () => {
  const cards = [card('web-1', [term(1)]), card('web-2')]
  assert.equal(needsLive(cards, live({})), true)
  assert.equal(needsLive(cards, live({ 'terminal:t1#r1': { state: null } })), true)
  assert.equal(needsLive(cards, live({ 'terminal:t1#r1': { state: 'closed' } })), false)
  assert.equal(needsLive([card('web-2')], live({})), false)
})

test('names, times and Resume', () => {
  assert.equal(sessionName(term(1)), 'Claude terminal')
  assert.equal(sessionName(chat(1, { agent: undefined })), 'Chat')
  const now = Date.UTC(2026, 11, 12, 12)
  assert.equal(howLong(now - 20_000, now), 'just now')
  assert.equal(howLong(now - 4 * 60_000, now), 'for 4m')
  assert.equal(howLong(now - 125 * 60_000, now), 'for 2h')
  assert.equal(howLong(now - 50 * 3_600_000, now), 'for 2d')
  const closed = { state: 'closed' as const }
  assert.equal(canResume({ session: term(1), live: closed }), true)
  assert.equal(canResume({ session: term(1), live: { state: 'idle' } }), false)
  assert.equal(canResume({ session: term(1), live: null }), false)
  assert.equal(canResume({ session: term(1, { resume: undefined }), live: closed }), false)
  assert.equal(canResume({ session: term(1, { agent: undefined }), live: closed }), false)
  assert.equal(canResume({ session: term(1, { workspace: undefined }), live: closed }), false)
  assert.equal(
    canResume({ session: term(1, { workspace: undefined, worktree: 'u::/w' }), live: closed }),
    true,
  )
  assert.equal(canResume({ session: chat(1, { resume: 'r' }), live: closed }), false)
})

test("a poll keeps a chat's earlier time while its state holds, a terminal takes the poll's; an event sets state and time at once", () => {
  const prev = live({
    'chat:c1': { state: 'working', since: 10 },
    'chat:c2': { state: 'idle', since: 10 },
    'terminal:t1#r1': { state: 'idle', since: 5 },
    'terminal:t3#r3': { state: 'working', since: 5 },
  })
  const next = mergeLive(
    prev,
    live({
      'chat:c1': { state: 'working', since: 40 },
      'chat:c2': { state: 'working', since: 40 },
      'terminal:t1#r1': { state: 'working', since: 50 },
      // Working again since 30: it went idle and back between two polls.
      'terminal:t3#r3': { state: 'working', since: 30 },
    }),
  )
  assert.deepEqual(next.sessions, {
    'chat:c1': { state: 'working', since: 10 },
    'chat:c2': { state: 'working', since: 40 },
    'terminal:t1#r1': { state: 'working', since: 50 },
    'terminal:t3#r3': { state: 'working', since: 30 },
  })
  const cards = [card('web-1', [term(1), term(2, { pane: 'tab:leaf' })]), card('web-2', [chat(1)])]
  const ev = (e: Partial<Parameters<typeof applyStatus>[2]>) => ({
    paneKey: 'other',
    state: 'blocked',
    receivedAt: 99,
    ...e,
  })
  const byTerminal = applyStatus(cards, next, ev({ terminalId: 't1' }))!
  assert.deepEqual(byTerminal.sessions['terminal:t1#r1'], { state: 'needs-you', since: 99 })
  const byPane = applyStatus(cards, next, ev({ paneKey: 'tab:leaf', state: 'done' }))!
  assert.deepEqual(byPane.sessions['terminal:t2#r2'], { state: 'idle', since: 99 })
  // The same state keeps its time and title; a terminal on no card, or an unknown state, changes nothing.
  const asking = live({ 'terminal:t1#r1': { state: 'needs-you', since: 7, title: 'Fix login' } })
  assert.deepEqual(
    applyStatus(cards, asking, ev({ terminalId: 't1', state: 'waiting' }))!.sessions[
      'terminal:t1#r1'
    ],
    { state: 'needs-you', since: 7, title: 'Fix login' },
  )
  assert.equal(applyStatus(cards, next, ev({ terminalId: 't9' })), null)
  assert.equal(applyStatus(cards, next, ev({ terminalId: 't1', state: 'odd' })), null)
})

test('a row and a tile carry the chip of a live session, and a needs-you one is marked', () => {
  const c = card('web-1', [term(1)])
  const working = live({ 'terminal:t1#r1': { state: 'working', since: 1 } })
  assert.match(
    rowHtml([c], c, { live: working }),
    /class="m-agent" data-state="working"[^>]*>.*Working</,
  )
  assert.ok(!rowHtml([c], c, { live: working }).includes('is-attn'))
  const asking = live({ 'terminal:t1#r1': { state: 'needs-you', since: 1 } })
  assert.match(rowHtml([c], c, { live: asking }), /class="row is-attn"/)
  assert.match(cardHtml([c], c, { live: asking }), /class="card is-attn"/)
  assert.ok(cardHtml([c], c, { live: asking }).includes('Needs you'))
  assert.ok(
    rowHtml([c], c, { live: live({ 'terminal:t1#r1': { state: 'idle' } }) }).includes('>Idle<'),
  )
  // Closed, unknown, or no live state yet: no chip.
  for (const l of [
    live({ 'terminal:t1#r1': { state: 'closed' } }),
    live({ 'terminal:t1#r1': { state: null } }),
    undefined,
  ])
    assert.ok(!rowHtml([c], c, { live: l }).includes('m-agent'))
})

test('the live label follows the status: only a card in progress or blocked carries it', () => {
  const sessions = [term(1), chat(2)]
  const working = live({ 'terminal:t1#r1': { state: 'working', since: 1 } })
  const asking = live({ 'terminal:t1#r1': { state: 'needs-you', since: 1 } })
  for (const status of ['pending', 'review', 'done', 'archived'] as const) {
    const c = card('web-1', sessions, { status })
    assert.equal(liveSession(c, asking), null, status)
    for (const l of [working, asking]) {
      for (const html of [rowHtml([c], c, { live: l }), cardHtml([c], c, { live: l })]) {
        assert.ok(!html.includes('m-agent'), status)
        assert.ok(!html.includes('is-attn'), status)
      }
    }
  }
  for (const status of ['progress', 'blocked'] as const) {
    const c = card('web-1', sessions, { status })
    assert.equal(liveSession(c, asking)?.session.terminal, 't1', status)
    for (const html of [rowHtml([c], c, { live: asking }), cardHtml([c], c, { live: asking })]) {
      assert.ok(html.includes('data-state="needs-you"'), status)
      assert.ok(html.includes('is-attn'), status)
    }
  }
})

const base: DetailState = {
  busy: false,
  pending: null,
  noteDraft: '',
  mod: 'Ctrl',
  surface: 'sidebar',
  statuses: ['pending', 'progress', 'review', 'blocked', 'done', 'archived'],
  canSend: true,
}
/** The send dialog on card `c` showing `sending`, over the live state `l`. */
const sendDialog = (c: Card, sending: SendDialog['sending'], l?: LiveSessions) =>
  sendDialogHtml(c, { sending, sent: null, mod: 'Ctrl', error: '', live: l })

test('the Agent row: a live terminal with its state, time and Show; a chat has no Show', () => {
  const now = Date.now()
  const t = sessionsPropHtml(card('web-1', [term(1)]), {
    live: live({ 'terminal:t1#r1': { state: 'working', since: now - 4 * 60_000 } }),
  })
  assert.ok(t.includes('<dt>Agent</dt>'))
  assert.ok(t.includes('>Claude terminal</button></span>'))
  assert.ok(t.includes('for 4m'))
  // Where it runs follows the time, on the state line.
  assert.match(t, /for 4m<\/span><span class="agent-since agent-where">in web-app<\/span>/)
  assert.ok(t.includes('data-action="show-session" data-terminal="t1"'))
  const c = sessionsPropHtml(card('web-1', [chat(1)]), {
    live: live({ 'chat:c1': { state: 'idle', since: now } }),
  })
  assert.ok(c.includes('title="Claude chat in web-app"'))
  assert.ok(!c.includes('show-session'))
  assert.equal(sessionsPropHtml(card('web-2'), { live: live({}) }), '')
})

test("a live terminal's title is a button that does what Show does; a chat's and a closed session's are plain", () => {
  const one = (sessions: Session[], l: LiveSessions, extra: Partial<DetailState> = {}) =>
    sessionsPropHtml(card('web-1', sessions), { live: l, ...extra })
  const t = one([term(1)], live({ 'terminal:t1#r1': { state: 'idle', since: 1 } }))
  assert.match(
    t,
    /<button class="agent-title agent-title-btn" type="button" id="agent-title-terminal:t1#r1" data-action="show-session" data-terminal="t1">Claude terminal<\/button>/,
  )
  assert.ok(t.includes('id="agent-show-terminal:t1#r1"'))
  const c = one([chat(2)], live({ 'chat:c2': { state: 'working', since: 1 } }))
  assert.ok(!c.includes('agent-title-btn') && !c.includes('open-workspace'))
  assert.ok(c.includes('<span class="agent-title">Claude chat</span>'))
  assert.ok(!c.includes('show-session'))
  // An earlier live line has it too, a chat's stays plain.
  const hist = one(
    [term(1), chat(2, { at: at(2) }), term(3, { at: at(3) })],
    live({
      'terminal:t1#r1': { state: 'closed' },
      'chat:c2': { state: 'idle', since: 1 },
      'terminal:t3#r3': { state: 'working', since: 1 },
    }),
  )
  assert.match(hist, /<div class="agent-cur"[^]*agent-title-terminal:t3#r3/)
  assert.ok(!hist.includes('agent-title-chat') && !hist.includes('open-workspace'))
  // Closed: plain text, Resume is the action.
  const closed = one(
    [chat(2), term(1)],
    live({ 'chat:c2': { state: 'closed' }, 'terminal:t1#r1': { state: 'closed' } }),
  )
  assert.ok(!closed.includes('agent-title-btn'))
})

test("a session with the agent's own id copies it from its icon; one without keeps a plain icon", () => {
  const l = live({
    'terminal:t1#r1': { state: 'closed' },
    'chat:c2#r2': { state: 'idle', since: 1 },
  })
  const c = card('web-1', [chat(2, { resume: 'r2' }), term(1)])
  const html = sessionsPropHtml(c, { live: l })
  for (const [key, id] of [
    ['chat:c2#r2', 'r2'],
    ['terminal:t1#r1', 'r1'],
  ])
    assert.ok(
      html.includes(
        `<button class="agent-copy" type="button" id="agent-copy-${key}" data-action="copy-session" data-resume="${id}" title="Copy session ID" aria-label="Copy session ID">`,
      ),
      key,
    )
  // The copy glyph follows the session's own icon, which shows until the pointer is on the line.
  assert.ok(html.includes(`aria-label="Copy session ID">${ICON.terminal}${ICON.copy}</button>`))
  assert.ok(html.includes(`aria-label="Copy session ID">${ICON.chat}${ICON.copy}</button>`))
  // Just copied: a tick in the copy glyph's place, on that session only.
  const done = sessionsPropHtml(c, { live: l, copied: 'r1' })
  assert.ok(
    done.includes(
      `<button class="agent-copy is-copied" type="button" id="agent-copy-terminal:t1#r1" data-action="copy-session" data-resume="r1" title="Copied" aria-label="Copy session ID">${ICON.terminal}${ICON.check}</button>`,
    ),
  )
  assert.equal(done.match(/is-copied/g)?.length, 1)
  // Without the agent's own id there is nothing to copy.
  const bare = sessionsPropHtml(card('web-1', [chat(3)]), { live: l })
  assert.ok(!bare.includes('agent-copy'))
  assert.ok(bare.includes(`<span class="m-item">${ICON.chat}`))
})

test('the Agent row: needs you shows its chip and time and nothing below; closed says when it took the card and offers Resume', () => {
  const asking = sessionsPropHtml(card('web-1', [term(1)]), {
    live: live({ 'terminal:t1#r1': { state: 'needs-you', since: 1 } }),
  })
  assert.ok(asking.includes('data-state="needs-you"'))
  assert.ok(asking.includes('class="agent-since"'))
  assert.ok(!/<p[\s>]/.test(asking))
  const closed = sessionsPropHtml(card('web-1', [term(1)]), {
    live: live({ 'terminal:t1#r1': { state: 'closed' } }),
  })
  assert.match(closed, /Closed, took the card [^<]*10:00/)
  assert.ok(closed.includes('data-action="resume-session" data-resume="r1"'))
  assert.ok(!closed.includes('show-session'))
  // While a Resume runs, every Resume is disabled.
  const running = sessionsPropHtml(card('web-1', [term(1)]), {
    live: live({ 'terminal:t1#r1': { state: 'closed' } }),
    resuming: 'r1',
  })
  // Its spinner takes the word's place, which stays for the link's width; the label keeps its name.
  assert.match(
    running,
    /data-resume="r1" disabled aria-busy="true" aria-label="Resume"><span class="link-label">Resume<\/span><span class="spinner"/,
  )
  // Unknown: when it took the card, no state and no control.
  const unknown = sessionsPropHtml(card('web-1', [term(1)]), { live: live({}) })
  assert.match(unknown, /Took the card/)
  assert.ok(!/resume-session|show-session|m-agent/.test(unknown))
})

test('the Agent row lists the earlier sessions newest first, short when they match the line above, then N more', () => {
  const sessions = [
    term(1),
    term(2, { agent: 'codex', workspace: 'w-api' }),
    chat(3),
    term(4),
    term(5),
    term(6),
  ]
  const l = live({
    'terminal:t6#r6': { state: 'working', since: Date.now() },
    'terminal:t5#r5': { state: 'closed' },
    'terminal:t4#r4': { state: 'closed' },
  })
  const html = sessionsPropHtml(card('web-1', sessions), { live: l })
  const lines = [...html.matchAll(/<div class="agent-hist[^"]*"[^>]*>(.*?)<\/div>/g)].map((m) =>
    m[1].split(/<[^>]*>/).join(''),
  )
  assert.deepEqual(lines, [
    `Terminal, ${friendlyDate(at(5))}Resume`,
    `Terminal, ${friendlyDate(at(4))}Resume`,
    `Chat, ${friendlyDate(at(3))}`,
    '2 more',
  ])
  const all = sessionsPropHtml(card('web-1', sessions), { live: l, sessionsOpen: true })
  const full = [...all.matchAll(/<div class="agent-hist[^"]*"[^>]*>(.*?)<\/div>/g)].map((m) =>
    m[1].split(/<[^>]*>/).join(''),
  )
  assert.deepEqual(full.slice(3), [
    `Codex terminal in api, ${friendlyDate(at(2))}`,
    `Claude terminal in web-app, ${friendlyDate(at(1))}`,
  ])
  assert.ok(!all.includes('more-sessions'))
})

test('the Agent row is the last of the props', () => {
  const c = card('web-1', [term(1)], { deps: ['web-2'] })
  const html = detailHtml([c], c, { ...base, live: live({ 'terminal:t1#r1': { state: 'idle' } }) })
  assert.ok(html.indexOf('<dt>Agent</dt>') > html.indexOf('<dt>Deps'))
  assert.ok(html.indexOf('<dt>Agent</dt>') < html.indexOf('</dl>'))
})

const target = (kind: 'new' | 'chat', id: string): SendTarget =>
  kind === 'new'
    ? {
        kind,
        key: `new:${id}`,
        agent: 'claude',
        agentName: 'Claude',
        workspaceId: 'w',
        workspace: 'web',
        label: id,
      }
    : {
        kind,
        key: `chat:${id}`,
        sessionId: id,
        state: 'idle',
        workspaceId: 'w',
        workspace: 'web',
        label: id,
      }

test("the send dialog warns while the card's session is live, and its targets come first with a badge", () => {
  const c = card('web-1', [term(1)])
  const sending = {
    id: 'web-1',
    loading: false,
    pending: false,
    prompt: 'p',
    targets: [target('new', 't1')],
    choice: 'new:t1',
    surface: 'chat' as const,
    canChat: true,
    extra: '',
  }
  // A card in review has no agent on it: no guard, though its Agent row still shows the state.
  const inReview = { ...c, status: 'review' as const }
  const working = live({ 'terminal:t1#r1': { state: 'working', since: Date.now() } })
  assert.ok(!sendDialog(inReview, sending, working).includes('send-guard'))
  assert.ok(sessionsPropHtml(inReview, { live: working }).includes('Working'))
  const on = sendDialog(c, sending, live({ 'terminal:t1#r1': { state: 'idle' } }))
  assert.match(
    on,
    /class="send-guard" role="status">.*>Claude<\/span><span class="agent-after"> is already on this card/,
  )
  assert.ok(on.indexOf('send-guard') < on.indexOf('Send to</div>'))
  assert.match(on, /send-guard.*data-action="show-session" data-terminal="t1"/)
  const off = sendDialog(c, sending, live({ 'terminal:t1#r1': { state: 'closed' } }))
  assert.ok(!off.includes('send-guard'))
  // A chat on the card: the guard, without Show.
  const ch = card('web-1', [chat(1)])
  const chatOn = sendDialog(ch, sending, live({ 'chat:c1': { state: 'working' } }))
  assert.ok(chatOn.includes('send-guard'))
  assert.ok(!chatOn.includes('show-session'))

  const targets = [target('chat', 'c9'), target('new', 't1'), target('chat', 'c1')]
  const sessions = [term(1), chat(1)]
  assert.deepEqual(
    onCardFirst(targets, sessions).map((t) => t.key),
    ['chat:c1', 'chat:c9', 'new:t1'],
  )
  const items = sendMenuGroups(targets, 'chat', sessions)[0].items
  assert.deepEqual(
    items.map((i) => [i.value, i.badge]),
    [
      ['chat:c9', undefined],
      ['chat:c1', 'On this card'],
    ],
  )
})

test('the receipt says when the card could not be updated', () => {
  const html = sentHtml({
    id: 'web-1',
    target: target('new', 't1'),
    terminalId: 't1',
    cardError: 'Sent, but the card could not be updated: <locked>',
  })
  assert.match(html, /class="sent is-warn"/)
  assert.ok(html.includes('Sent, but the card could not be updated: &lt;locked&gt;'))
  assert.ok(
    !sentHtml({ id: 'web-1', target: target('new', 't1'), terminalId: 't1' }).includes('is-warn'),
  )
})

test('only a warning receipt keeps its dialog from closing itself', () => {
  const base = { id: 'web-1', target: target('new', 't1'), terminalId: 't1' }
  assert.equal(sentWarns(base), false)
  assert.equal(sentWarns({ ...base, cardError: 'locked' }), true)
  const fresh = { ...base, target: { ...base.target, kind: 'new' as const } }
  const started = (delivery: 'pending' | 'delivered' | 'unconfirmed' | 'not-delivered') =>
    ({ ...fresh, started: { surface: 'chat', delivery } }) as Parameters<typeof sentWarns>[0]
  assert.equal(sentWarns(started('delivered')), false)
  assert.equal(sentWarns(started('pending')), false)
  assert.equal(sentWarns(started('unconfirmed')), true)
  assert.equal(sentWarns(started('not-delivered')), true)
})

// The store against a stand-in worker.
const B = { file: '/store/live.json', name: 'live', root: '/work' }
const deferred = <T>() => {
  let resolve!: (v: T) => void
  const promise = new Promise<T>((r) => (resolve = r))
  return { promise, resolve }
}
function worker(cards: Card[], answer: () => Promise<LiveSessions> | LiveSessions) {
  const log: [string, unknown][] = []
  const api: Api = {
    request: async (name, input) => {
      log.push([name, input])
      if (name === 'kanban.list') return { updated: 'u', mtime: 1, cards, board: B, statuses: [] }
      if (name === 'kanban.show')
        return { card: cards.find((c) => c.id === (input as { id: string }).id) }
      if (name === 'kanban.sessions') return answer()
      if (name === 'kanban.showAgent') return { focused: true }
      if (name === 'kanban.resume') return { terminalId: 't-new', started: true }
      if (name === 'kanban.send')
        return { target: target('new', 't1'), terminalId: 't1', cardError: 'Sent, but no write' }
      if (name === 'kanban.sendPreview')
        return {
          prompt: 'p',
          targets: [target('chat', 'c9'), target('new', 't1')],
          surface: 'chat',
          canChat: true,
        }
      throw new Error(`unexpected ${name}`)
    },
  }
  return { api, log, of: (name: string) => log.filter(([n]) => n === name) }
}
const settle = () => new Promise((r) => setTimeout(r, 0))

test('the store reads the live state when the board loads, only when a card has sessions', async () => {
  const w = worker([card('web-1', [term(1)])], () =>
    live({ 'terminal:t1#r1': { state: 'idle', since: 3 } }),
  )
  const store = createStore(w.api)
  await store.load()
  await settle()
  assert.deepEqual(w.of('kanban.sessions'), [['kanban.sessions', { board: B.file }]])
  assert.deepEqual(store.state.live.sessions['terminal:t1#r1'], { state: 'idle', since: 3 })
  assert.equal(store.needsLive, true)
  const bare = worker([card('web-1')], () => live({}))
  const quiet = createStore(bare.api)
  await quiet.load()
  await settle()
  assert.deepEqual(bare.of('kanban.sessions'), [])
  assert.equal(quiet.needsLive, false)
})

test('one live read at a time: a change while one is out asks once more after it', async () => {
  const replies: ReturnType<typeof deferred<LiveSessions>>[] = []
  const w = worker([card('web-1', [term(1)])], () => {
    const d = deferred<LiveSessions>()
    replies.push(d)
    return d.promise
  })
  const store = createStore(w.api)
  await store.load()
  void store.loadLive()
  void store.loadLive()
  assert.equal(replies.length, 1)
  replies[0].resolve(live({ 'terminal:t1#r1': { state: 'closed' } }))
  await settle()
  assert.equal(replies.length, 2)
  replies[1].resolve(live({ 'terminal:t1#r1': { state: 'closed' } }))
  await settle()
  assert.equal(replies.length, 2)
  assert.equal(store.needsLive, false)
})

test('a failed live read keeps what is shown', async () => {
  let fail = false
  const w = worker([card('web-1', [term(1)])], () => {
    if (fail) throw new Error('down')
    return live({ 'terminal:t1#r1': { state: 'working', since: 1 } })
  })
  const store = createStore(w.api)
  await store.load()
  await settle()
  fail = true
  await store.loadLive()
  assert.deepEqual(store.state.live.sessions['terminal:t1#r1'], { state: 'working', since: 1 })
  assert.equal(store.state.error, '')
})

test('an agent event updates a terminal on the board at once', async () => {
  const w = worker([card('web-1', [term(1)])], () =>
    live({ 'terminal:t1#r1': { state: 'working', since: 1 } }),
  )
  let renders = 0
  const store = createStore(w.api, () => renders++)
  await store.load()
  await settle()
  const before = renders
  store.agentStatus({ paneKey: 'x', terminalId: 't1', state: 'waiting', receivedAt: 50 })
  assert.deepEqual(store.state.live.sessions['terminal:t1#r1'], { state: 'needs-you', since: 50 })
  assert.equal(renders, before + 1)
  store.agentStatus({ paneKey: 'x', terminalId: 't-other', state: 'done', receivedAt: 60 })
  assert.equal(renders, before + 1)
})

test('Show and Resume name the board, the open card and the session; a failed Resume shows why', async () => {
  const c = card('web-1', [term(1)])
  const w = worker([c], () => live({ 'terminal:t1#r1': { state: 'closed' } }))
  const store = createStore(w.api)
  await store.load()
  await store.open('web-1')
  await store.showSession('t1')
  assert.deepEqual(w.of('kanban.showAgent'), [
    ['kanban.showAgent', { terminalId: 't1', board: B.file, id: 'web-1' }],
  ])
  const running = store.resumeSession('r1')
  assert.equal(store.state.resuming, 'r1')
  // A second press while it runs sends nothing.
  await store.resumeSession('r1')
  await running
  assert.equal(store.state.resuming, null)
  assert.deepEqual(w.of('kanban.resume'), [
    ['kanban.resume', { id: 'web-1', board: B.file, resume: 'r1' }],
  ])
  const refusing: Api = {
    request: async (name, input) => {
      if (name === 'kanban.resume')
        throw new Error('That session is not a terminal session recorded on web-1')
      return w.api.request(name, input)
    },
  }
  const other = createStore(refusing)
  await other.load()
  await other.open('web-1')
  await other.resumeSession('r9')
  assert.match(other.state.error, /not a terminal session recorded/)
})

test("the send preview puts the card's own sessions first and picks a new agent", async () => {
  const w = worker([card('web-1', [chat(9)])], () => live({}))
  const store = createStore(w.api)
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.deepEqual(
    store.state.sending?.targets.map((t) => t.key),
    ['chat:c9', 'new:t1'],
  )
  assert.equal(store.state.sending?.choice, 'new:t1')
})

test('a send whose card write failed keeps that on the sent box', async () => {
  const w = worker([card('web-1', [term(1)])], () => live({}))
  const store = createStore(w.api)
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(await store.send(), true)
  assert.equal(store.state.sent?.cardError, 'Sent, but no write')
})

test('an agent event while a live read is out asks once more after it, so the older answer does not stand', async () => {
  const replies: ReturnType<typeof deferred<LiveSessions>>[] = []
  const w = worker([card('web-1', [term(1)])], () => {
    const d = deferred<LiveSessions>()
    replies.push(d)
    return d.promise
  })
  const store = createStore(w.api)
  await store.load()
  assert.equal(replies.length, 1)
  store.agentStatus({ paneKey: 'x', terminalId: 't1', state: 'waiting', receivedAt: 50 })
  // An event that changes nothing asks for nothing more.
  store.agentStatus({ paneKey: 'x', terminalId: 't1', state: 'blocked', receivedAt: 51 })
  replies[0].resolve(live({ 'terminal:t1#r1': { state: 'working', since: 1 } }))
  await settle()
  assert.equal(replies.length, 2)
  replies[1].resolve(live({ 'terminal:t1#r1': { state: 'needs-you', since: 50 } }))
  await settle()
  assert.equal(replies.length, 2)
  assert.deepEqual(store.state.live.sessions['terminal:t1#r1'], { state: 'needs-you', since: 50 })
})

test('a Resume that settles after another card was opened leaves that card without its error', async () => {
  const gate = deferred<void>()
  const cards = [card('web-1', [term(1)]), card('web-2')]
  const w = worker(cards, () => live({}))
  const api: Api = {
    request: async (name, input) => {
      if (name === 'kanban.resume') {
        await gate.promise
        throw new Error('Orca cannot resume it')
      }
      return w.api.request(name, input)
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  const running = store.resumeSession('r1')
  await store.open('web-2')
  gate.resolve()
  await running
  assert.equal(store.state.error, '')
  assert.equal(store.state.resuming, null)
})

test('each copy, Show and Resume button has its own id, built from its session, the same on every redraw', () => {
  const c = card('web-1', [term(1), term(2), term(3)])
  // The detail and the send dialog over it are on the page together.
  const ids = (l: LiveSessions, sending: SendDialog['sending'] = null) =>
    [
      ...(detailHtml([c], c, { ...base, live: l }) + sendDialog(c, sending, l)).matchAll(
        / id="((?:agent|guard)-[^"]+)"/g,
      ),
    ].map((m) => m[1])
  const l = live({
    'terminal:t3#r3': { state: 'working', since: 1 },
    'terminal:t2#r2': { state: 'idle', since: 1 },
    'terminal:t1#r1': { state: 'closed' },
  })
  const sending = {
    id: 'web-1',
    loading: false,
    pending: false,
    prompt: 'p',
    targets: [target('new', 't3')],
    choice: 'new:t3',
    surface: 'chat' as const,
    canChat: true,
    extra: '',
  }
  const first = ids(l, sending)
  assert.deepEqual(first, [
    'agent-copy-terminal:t3#r3',
    'agent-title-terminal:t3#r3',
    'agent-show-terminal:t3#r3',
    'agent-copy-terminal:t2#r2',
    'agent-title-terminal:t2#r2',
    'agent-show-terminal:t2#r2',
    'agent-copy-terminal:t1#r1',
    'agent-resume-terminal:t1#r1',
    'guard-show-terminal:t3#r3',
  ])
  assert.equal(new Set(first).size, first.length)
  // A later redraw with other times keeps every id.
  const later = live({
    'terminal:t3#r3': { state: 'needs-you', since: 9 },
    'terminal:t2#r2': { state: 'idle', since: 9 },
    'terminal:t1#r1': { state: 'closed' },
  })
  assert.deepEqual(ids(later, sending), first)
})

test("a live session is named by Orca's title, escaped, on one line, with the agent and workspace on hover", () => {
  const c = card('web-1', [term(1), chat(2)])
  const l = live({
    'chat:c2': { state: 'working', since: 1, title: 'Fix <b>"x"</b> & **y**' },
    'terminal:t1#r1': { state: 'idle', since: 1, title: 'Review `#481`' },
  })
  const row = sessionsPropHtml(c, { live: l })
  assert.ok(
    row.includes(
      '<span class="agent-name" title="Fix &lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; **y**\nClaude chat in web-app"><span class="agent-title">Fix &lt;b&gt;&quot;x&quot;&lt;/b&gt; &amp; **y**</span></span>',
    ),
  )
  // An earlier session Orca still lists is named by its title too, without the date its chip replaces.
  assert.ok(row.includes('>Review `#481`</button></span>'))
  const guard = sendDialog(
    c,
    {
      id: 'web-1',
      loading: false,
      pending: false,
      prompt: 'p',
      targets: [target('chat', 'c2')],
      choice: 'chat:c2',
      surface: 'chat',
      canChat: true,
      extra: '',
    },
    l,
  )
  assert.match(
    guard,
    /class="agent-name send-guard-name" title="[^"]*"><span class="agent-title">Fix &lt;b&gt;&quot;x&quot;&lt;\/b&gt; &amp; \*\*y\*\*<\/span><span class="agent-after"> is already on this card</,
  )
})

test('without a title a session keeps its name: closed, unknown, or untitled', () => {
  const c = card('web-1', [term(1)])
  for (const l of [
    live({ 'terminal:t1#r1': { state: 'closed' } }),
    live({}),
    live({ 'terminal:t1#r1': { state: 'idle', since: 1 } }),
  ]) {
    const row = sessionsPropHtml(c, { live: l })
    assert.ok(row.includes('title="Claude terminal in web-app"'))
    // Only a live session's name is a button.
    assert.equal(
      row.includes('<span class="agent-title">Claude terminal</span>'),
      l.sessions['terminal:t1#r1']?.state !== 'idle',
    )
  }
  // The guard names the agent.
  const html = sendDialog(
    c,
    {
      id: 'web-1',
      loading: false,
      pending: false,
      prompt: 'p',
      targets: [target('new', 't1')],
      choice: 'new:t1',
      surface: 'chat',
      canChat: true,
      extra: '',
    },
    live({ 'terminal:t1#r1': { state: 'idle', since: 1 } }),
  )
  assert.ok(
    html.includes(
      '<span class="agent-title">Claude</span><span class="agent-after"> is already on this card',
    ),
  )
})

test("an agent event's title names its terminal at once, as one line; the title outlasts a state change", () => {
  const cards = [card('web-1', [term(1)])]
  const l = live({ 'terminal:t1#r1': { state: 'working', since: 1, title: 'Old' } })
  const ev = { paneKey: 'x', terminalId: 't1', receivedAt: 9 }
  const renamed = applyStatus(cards, l, { ...ev, state: 'working', title: 'New\nname ' })!
  assert.deepEqual(renamed.sessions['terminal:t1#r1'], {
    state: 'working',
    since: 1,
    title: 'New name',
  })
  const moved = applyStatus(cards, l, { ...ev, state: 'done' })!
  assert.deepEqual(moved.sessions['terminal:t1#r1'], { state: 'idle', since: 9, title: 'Old' })
  const blank = applyStatus(cards, l, { ...ev, state: 'working', title: '  ' })!
  assert.equal(blank.sessions['terminal:t1#r1'], l.sessions['terminal:t1#r1'])
})

test('an event naming a terminal changes only that terminal, even when another shares its pane; without one it matches by pane', () => {
  const cards = [card('web-1', [term(1, { pane: 'tab:leaf' }), term(2, { pane: 'tab:leaf' })])]
  const l = live({
    'terminal:t1#r1': { state: 'idle', since: 1, title: 'One' },
    'terminal:t2#r2': { state: 'idle', since: 1, title: 'Two' },
  })
  const byTerminal = applyStatus(cards, l, {
    paneKey: 'tab:leaf',
    terminalId: 't2',
    state: 'working',
    title: 'Renamed',
    receivedAt: 9,
  })!
  assert.deepEqual(byTerminal.sessions['terminal:t1#r1'], l.sessions['terminal:t1#r1'])
  assert.deepEqual(byTerminal.sessions['terminal:t2#r2'], {
    state: 'working',
    since: 9,
    title: 'Renamed',
  })
  const byPane = applyStatus(cards, l, { paneKey: 'tab:leaf', state: 'working', receivedAt: 9 })!
  assert.equal(byPane.sessions['terminal:t1#r1']?.state, 'working')
  assert.equal(byPane.sessions['terminal:t2#r2']?.state, 'working')
})

test("an event's conversation decides: the entry of another one is closed, the event's own takes its state, and one comes back with its conversation", () => {
  const old = term(1)
  const now = term(1, { resume: 'r1-new', at: at(2) })
  const cards = [card('web-1', [old, now, term(3, { resume: undefined, at: at(3) })])]
  const l = live({
    'terminal:t1#r1': { state: 'idle', since: 1, title: 'Old task' },
    'terminal:t1#r1-new': { state: 'idle', since: 1 },
  })
  const ev = { paneKey: 'p', terminalId: 't1', state: 'working', receivedAt: 9 }
  const cleared = applyStatus(cards, l, { ...ev, sessionId: 'r1-new', title: 'Next' })!
  assert.deepEqual(cleared.sessions['terminal:t1#r1'], { state: 'closed' })
  assert.deepEqual(cleared.sessions['terminal:t1#r1-new'], {
    state: 'working',
    since: 9,
    title: 'Next',
  })
  // The live entry comes first on the card; the cleared one follows, closed, with Resume.
  const rows = cardSessions(cards[0], cleared).filter((r) => r.session.terminal === 't1')
  assert.deepEqual(
    rows.map((r) => r.session.resume),
    ['r1-new', 'r1'],
  )
  assert.equal(liveSession(cards[0], cleared)?.session.resume, 'r1-new')
  assert.equal(canResume(rows[1]), true)
  // Closed stays the same object while the terminal runs the other conversation.
  const again = applyStatus(cards, cleared, { ...ev, state: 'done', sessionId: 'r1-new' })!
  assert.equal(again.sessions['terminal:t1#r1'], cleared.sessions['terminal:t1#r1'])
  // The old conversation resumed there: its entry takes the event's state, the other one closes.
  const back = applyStatus(cards, again, { ...ev, state: 'blocked', sessionId: 'r1' })!
  assert.deepEqual(back.sessions['terminal:t1#r1'], { state: 'needs-you', since: 9 })
  assert.deepEqual(back.sessions['terminal:t1#r1-new'], { state: 'closed' })
  // Without a conversation, every entry of the terminal takes the event's state.
  const plain = applyStatus(cards, l, ev)!
  assert.equal(plain.sessions['terminal:t1#r1']?.state, 'working')
  assert.equal(plain.sessions['terminal:t1#r1-new']?.state, 'working')
  // An entry that names no conversation takes it whatever the event's is.
  const bare = applyStatus(cards, l, { ...ev, terminalId: 't3', sessionId: 'r9' })!
  assert.deepEqual(bare.sessions['terminal:t3'], { state: 'working', since: 9 })
})
