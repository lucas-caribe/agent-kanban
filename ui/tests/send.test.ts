// Send to agent on the page: the store's preview and send against a stand-in worker, the detail's
// button and the send dialog's markup for each step (the preview, the receipt, an error).
import { assert, test } from 'orca/testing'
import { SEND_EXTRA_MAX, type Card } from '../model'
import type { SendTarget, Started, Surface } from '../../src/protocol'
import { choiceOf, createStore, firstChoice, SEND_TIMEOUT_MS, type Api } from '../store'
import { CLI_TIMEOUT_MS, ORCA_TIMEOUTS } from '../../src/worker'
import { EXTRA_MAX } from '../../src/send'
import {
  detailHtml,
  esc,
  sendDialogHtml,
  sendMenuFooter,
  sendMenuGroups,
  type DetailState,
  type SendDialog,
} from '../view'
import { menuFooterHtml, menuListHtml } from '../menu'

const card = (id: string, extra: Partial<Card> = {}): Card => ({
  id,
  project: 'web',
  title: `Card ${id}`,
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
const B = { file: '/store/projects.json', name: 'projects', root: '/work' }
const NEW: SendTarget = {
  kind: 'new',
  key: 'new:w1',
  agent: 'claude',
  agentName: 'Claude',
  workspaceId: 'w1',
  workspace: 'projects',
  label: 'New Claude agent',
}
const IDLE: SendTarget = {
  kind: 'chat',
  key: 'chat:s9',
  sessionId: 's9',
  state: 'idle',
  workspaceId: 'w1',
  workspace: 'projects',
  label: 'Reviewing <b>',
}
const PROMPT =
  'Board card web-1: Card web-1. Details: ~/Documents/agent-kanban/cli/kanban --board projects show web-1'

function worker(
  log: [string, unknown][],
  fail: Record<string, string> = {},
  previews: SendTarget[][] = [],
): Api {
  return {
    request: async (name, input) => {
      log.push([name, input])
      if (fail[name]) throw new Error(fail[name])
      if (name === 'kanban.list')
        return { updated: 'u', mtime: 1, cards: [card('web-1'), card('web-2')], board: B }
      if (name === 'kanban.show') return { card: card((input as any).id) }
      if (name === 'kanban.sendPreview')
        return { prompt: PROMPT, targets: previews.shift() ?? [IDLE, NEW] }
      if (name === 'kanban.send')
        return { target: (input as any).target.kind === 'new' ? NEW : IDLE, terminalId: 't-new' }
      if (name === 'kanban.showAgent') return { focused: true }
      throw new Error(`unexpected ${name}`)
    },
  }
}

test('the preview asks the worker for the open card, picks the new agent, and send names only the target and the previewed prompt', async () => {
  const log: [string, unknown][] = []
  const store = createStore(worker(log))
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const s = store.state.sending!
  assert.equal(s.loading, false)
  assert.equal(s.prompt, PROMPT)
  assert.equal(s.choice, 'new:w1')
  store.pickTarget('chat:forged')
  assert.equal(store.state.sending!.choice, 'new:w1')
  store.pickTarget('chat:s9')
  assert.equal(store.state.sending!.choice, 'chat:s9')
  assert.equal(await store.send(), true)
  assert.deepEqual(
    log.filter(([n]) => n.startsWith('kanban.send')),
    [
      ['kanban.sendPreview', { id: 'web-1', board: B.file }],
      [
        'kanban.send',
        { id: 'web-1', board: B.file, target: { kind: 'chat', sessionId: 's9' }, prompt: PROMPT },
      ],
    ],
  )
  assert.equal(store.state.sending, null)
  assert.deepEqual(store.state.sent, { id: 'web-1', target: IDLE, terminalId: 't-new' })
  // No write: the card is not moved or noted.
  assert.equal(
    log.some(([n]) => ['kanban.move', 'kanban.note', 'kanban.close'].includes(n)),
    false,
  )
  await store.showAgent()
  assert.deepEqual(log[log.length - 1], ['kanban.showAgent', { terminalId: 't-new' }])
})

test('without a new agent in the preview, the first target is picked', async () => {
  const store = createStore(worker([], {}, [[IDLE]]))
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending?.choice, 'chat:s9')
})

test('a refused send keeps the preview open with the error and the refreshed list; another card or Cancel drops it', async () => {
  const log: [string, unknown][] = []
  const refused =
    'That chat is not one in projects that is idle or working now. Nothing was sent: pick again from the refreshed list.'
  // The first preview lists the idle chat; by the refusal Orca lists only a new agent.
  const store = createStore(worker(log, { 'kanban.send': refused }, [[IDLE, NEW], [NEW]]))
  await store.load()
  await store.open('web-1')
  await store.startSend()
  store.pickTarget('chat:s9')
  assert.equal(await store.send(), false)
  assert.equal(store.state.error, refused)
  assert.deepEqual(store.state.sending?.targets, [NEW])
  assert.equal(store.state.sending?.choice, 'new:w1')
  assert.equal(store.state.sending?.pending, false)
  assert.deepEqual(log.filter(([n]) => n === 'kanban.sendPreview').length, 2)
  assert.equal(store.state.sent, null)
  await store.open('web-2')
  assert.equal(store.state.sending, null)
  await store.startSend()
  store.cancelSend()
  assert.equal(store.state.sending, null)
})

test('a refused send keeps a pick the fresh preview still lists, and else picks the new agent', async () => {
  const OTHER: SendTarget = { ...IDLE, key: 'chat:s8', sessionId: 's8' }
  const refused = 'Nothing was sent: pick again.'
  const store = createStore(
    worker([], { 'kanban.send': refused }, [
      [IDLE, OTHER, NEW],
      [OTHER, IDLE, NEW],
      [OTHER, NEW],
    ]),
  )
  await store.load()
  await store.open('web-1')
  await store.startSend()
  store.pickTarget('chat:s9')
  assert.equal(await store.send(), false)
  assert.equal(store.state.sending?.choice, 'chat:s9')
  assert.equal(await store.send(), false)
  assert.equal(store.state.sending?.choice, 'new:w1')
})

test('a failed preview shows the error and opens nothing', async () => {
  const store = createStore(
    worker([], { 'kanban.sendPreview': 'Only a kanban board card goes to an agent' }),
  )
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending, null)
  assert.match(store.state.error, /kanban board/)
})

test('startSend says whether its dialog is still the one up: loaded and failed yes, cancelled while loading no', async () => {
  const gate = { release: () => {} }
  const base = worker([])
  const held: Api = {
    request: async (name, input) => {
      if (name === 'kanban.sendPreview') {
        await new Promise<void>((r) => (gate.release = r))
        return { prompt: PROMPT, targets: [IDLE] }
      }
      return base.request(name, input)
    },
  }
  const store = createStore(held)
  await store.load()
  await store.open('web-1')
  const cancelled = store.startSend()
  assert.equal(store.state.sending?.loading, true)
  store.cancelSend()
  gate.release()
  assert.equal(await cancelled, false)
  assert.equal(store.state.sending, null)

  const loaded = store.startSend()
  gate.release()
  assert.equal(await loaded, true)
  assert.equal((store.state.sending as Sending | null)?.loading, false)
  assert.equal(await store.startSend(), false)

  const failing = createStore(worker([], { 'kanban.sendPreview': 'nope' }))
  await failing.load()
  await failing.open('web-1')
  assert.equal(await failing.startSend(), true)
  assert.equal(failing.state.sending, null)
})

test('Send to agent picks the new agent of the agent started last, else the first new agent, else the first target', () => {
  const codex: SendTarget = { ...NEW, key: 'new:codex:w1', agent: 'codex', agentName: 'Codex' }
  assert.equal(firstChoice([IDLE, NEW, codex], 'codex'), 'new:codex:w1')
  assert.equal(firstChoice([IDLE, NEW, codex], 'gemini'), NEW.key)
  assert.equal(firstChoice([IDLE, NEW, codex], null), NEW.key)
  assert.equal(firstChoice([IDLE], 'codex'), IDLE.key)
  assert.equal(firstChoice([]), '')
})

test('choiceOf sends ids only', () => {
  assert.deepEqual(choiceOf(NEW), { kind: 'new', workspaceId: 'w1', agent: 'claude' })
  assert.deepEqual(choiceOf(IDLE), { kind: 'chat', sessionId: 's9' })
})

const ds: DetailState = {
  busy: false,
  pending: null,
  noteDraft: '',
  mod: 'Ctrl',
  surface: 'sidebar',
  statuses: ['pending', 'progress', 'review', 'blocked', 'done', 'archived'],
  canSend: true,
}
type Sending = NonNullable<SendDialog['sending']>
const sd: SendDialog = { sending: null, sent: null, mod: 'Ctrl', error: '' }
/** The send dialog on card web-1 showing `sending`. */
const dlg = (sending: Sending, extra: Partial<SendDialog> = {}) =>
  sendDialogHtml(card('web-1'), { ...sd, sending, ...extra })
/** The send dialog's receipt for `sent`. */
const receipt = (sent: NonNullable<SendDialog['sent']>) =>
  sendDialogHtml(card('web-1'), { ...sd, sent })

test('the detail header offers Send to agent, on a kanban board and an open card only; it opens a dialog', () => {
  const c = card('web-1')
  assert.match(
    detailHtml([c], c, ds),
    /<div class="d-bar">.*<span class="d-id">web-1<\/span><button class="d-act" type="button" data-action="start-send" aria-haspopup="dialog"[^>]*>.*Send to agent<\/button><\/span><\/div>/,
  )
  assert.match(
    detailHtml([c], c, { ...ds, surface: 'tab' }),
    /<span class="d-bar-end"><button class="d-act" type="button" data-action="start-send"[^>]*>.*Send to agent<\/button><button class="icon-btn"[^>]*data-action="back"/,
  )
  assert.equal(detailHtml([c], c, { ...ds, canSend: false }).includes('start-send'), false)
  const done = card('web-1', { status: 'done' })
  assert.equal(detailHtml([done], done, ds).includes('start-send'), false)
  // The dialog is labelled by its title and names the card; while the preview loads, Send waits.
  const loading = dlg({
    id: 'web-1',
    loading: true,
    pending: false,
    prompt: '',
    targets: [],
    choice: '',
    surface: 'chat',
    canChat: true,
    extra: '',
  })
  assert.match(
    loading,
    /^<div class="dlg-head"><h2 class="dlg-title" id="dialog-title">Send to agent<\/h2><p class="dlg-card"><span class="card-id">web-1<\/span>/,
  )
  assert.ok(loading.includes('class="send-target is-loading"'))
  assert.match(loading, /data-action="send" disabled/)
  assert.ok(loading.includes('<kbd>Ctrl</kbd><kbd>Enter</kbd> to send'))
})

test('the preview shows the target with its workspace, every target grouped by workspace, and the prompt as text', () => {
  const html = dlg({
    id: 'web-1',
    loading: false,
    pending: false,
    prompt: `${PROMPT} <i>`,
    targets: [IDLE, NEW],
    choice: 'new:w1',
    surface: 'chat',
    canChat: true,
    extra: '',
  })
  assert.match(
    html,
    /<span class="send-target-name">New Claude agent<\/span><span class="send-target-place">Chat, in projects<\/span>/,
  )
  assert.match(
    html,
    /<button class="send-target" type="button" id="send-target" data-menu="send-target" aria-haspopup="listbox" aria-expanded="false" aria-label="Send to: New Claude agent, Chat, in projects"/,
  )
  assert.ok(!html.includes('<select'))
  // The menu lists the sessions, then the new agent, each under its header; the current one is marked.
  const groups = sendMenuGroups([IDLE, NEW])
  assert.deepEqual(
    groups.map((g) => [g.label, g.items.map((i) => [i.value, i.label, i.detail])]),
    [
      ['Sessions', [['chat:s9', 'Reviewing <b>', 'Idle chat, in projects']]],
      ['New', [['new:w1', 'New Claude agent', 'Chat, in projects']]],
    ],
  )
  const list = menuListHtml('send-target', { label: 'Send to', groups, current: 'new:w1' }, 1)
  assert.match(
    list,
    /role="listbox"[^>]*aria-label="Send to" aria-activedescendant="send-target-opt-1"/,
  )
  assert.match(
    list,
    /<div class="menu-head" id="send-target-group-0" role="presentation">Sessions<\/div><div class="menu-item" role="option" id="send-target-opt-0" data-index="0" aria-selected="false">.*Reviewing &lt;b&gt;/,
  )
  assert.match(
    list,
    /<div class="menu-item is-active is-current" role="option" id="send-target-opt-1" data-index="1" aria-selected="true" aria-describedby="send-target-opt-1-desc">.*New Claude agent.*<span class="menu-check"><svg/,
  )
  assert.ok(html.includes(`<p class="send-prompt" id="send-prompt">${esc(`${PROMPT} <i>`)}</p>`))
  assert.match(html, /data-action="send">.*Send<\/button>/)
  assert.equal(/data-action="send" disabled/.test(html), false)
  assert.equal(html.includes('class="error"'), false)
})

test('Send waits for the preview and for a target, and shows the spinner while it sends', () => {
  const base = {
    id: 'web-1',
    loading: false,
    pending: false,
    prompt: PROMPT,
    targets: [NEW],
    choice: 'new:w1',
    surface: 'chat' as const,
    canChat: true,
    extra: '',
  }
  assert.match(
    dlg({ ...base, loading: true, targets: [], choice: '' }),
    /data-action="send" disabled/,
  )
  const none = dlg({ ...base, targets: [], choice: '' })
  assert.match(none, /No agent to send to/)
  assert.match(none, /data-action="send" disabled/)
  const busy = dlg({ ...base, pending: true })
  assert.match(busy, /data-action="send" disabled><span class="spinner"/)
  // While it sends, Cancel waits too: the receipt or the error must not be lost.
  assert.match(busy, /data-action="cancel-send" disabled>/)
  // One target is not a choice: a plain row, no menu.
  const only = dlg({ ...base, targets: [IDLE], choice: 'chat:s9' })
  assert.match(only, /<div class="send-target is-only" id="send-target" tabindex="-1">/)
  assert.ok(!only.includes('data-menu') && !only.includes('aria-haspopup'))
  const two = dlg({ ...base, targets: [IDLE, NEW], pending: true })
  assert.match(
    two,
    /<button class="send-target" type="button" id="send-target" data-menu="send-target"[^>]* disabled>/,
  )
})

test('after a send the dialog shows the receipt in place of the form: where the card went, Show, and Close', () => {
  const html = receipt({
    id: 'web-1',
    target: NEW,
    terminalId: 't9',
    started: { surface: 'terminal', why: null, delivery: 'pending', warning: null },
  })
  assert.match(
    html,
    /<div class="dlg-body"><div class="sent" role="status">.*Started a new Claude agent in a terminal <span class="sent-place">in projects<\/span>.*data-action="show-agent">Show</,
  )
  assert.ok(!html.includes('send-target') && !html.includes('data-action="send"'))
  assert.match(
    html,
    /<span class="dlg-actions"><button class="btn primary" type="button" data-action="dismiss-sent">Close<\/button><\/span>/,
  )
})

test('a failed send shows its error in the dialog, which keeps the form to send again', () => {
  const html = dlg(
    {
      id: 'web-1',
      loading: false,
      pending: false,
      prompt: PROMPT,
      targets: [NEW],
      choice: 'new:w1',
      surface: 'chat',
      canChat: true,
      extra: '',
    },
    { error: 'Nothing was sent: <pick> again' },
  )
  assert.match(
    html,
    /id="send-prompt">.*<\/p>.*<\/textarea><\/div><div class="error" role="alert">.*Nothing was sent: &lt;pick&gt; again/,
  )
  assert.equal(/data-action="send" disabled/.test(html), false)
})

test('while a send is in flight the preview cannot be closed, from the header or by cancelSend', async () => {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const log: [string, unknown][] = []
  const base = worker(log)
  const store = createStore({
    request: async (name, input) =>
      name === 'kanban.send' ? (await gate, base.request(name, input)) : base.request(name, input),
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const sending = store.send()
  assert.equal(store.state.sending?.pending, true)
  assert.equal(store.cancelSend(), false)
  assert.ok(store.state.sending)
  assert.match(dlg(store.state.sending!), /data-action="cancel-send" disabled>/)
  // A second send while the first is out is not sent either.
  assert.equal(await store.send(), false)
  release()
  assert.equal(await sending, true)
  assert.equal(log.filter(([n]) => n === 'kanban.send').length, 1)
  assert.equal(store.cancelSend(), true)
})

test('the send menu lists chats first, saying whether each is idle or working, then a new agent', () => {
  const w = { workspaceId: 'w1', workspace: 'projects' }
  const idle: SendTarget = {
    kind: 'chat',
    key: 'chat:s1',
    sessionId: 's1',
    state: 'idle',
    label: 'SITE prod switch',
    ...w,
  }
  const busy: SendTarget = {
    kind: 'chat',
    key: 'chat:s2',
    sessionId: 's2',
    state: 'working',
    label: 'Plugin plan',
    ...w,
  }
  const groups = sendMenuGroups([idle, busy, IDLE, NEW])
  assert.deepEqual(
    groups.map((g) => [g.label, g.items.map((i) => [i.value, i.detail])]),
    [
      [
        'Sessions',
        [
          ['chat:s1', 'Idle chat, in projects'],
          ['chat:s2', 'Working chat, the prompt queues, in projects'],
          ['chat:s9', 'Idle chat, in projects'],
        ],
      ],
      ['New', [['new:w1', 'Chat, in projects']]],
    ],
  )
  assert.deepEqual(choiceOf(busy), { kind: 'chat', sessionId: 's2' })
  // A chat has no terminal: the sent line has no Show, and a working chat reads as queued.
  const sentIdle = receipt({ id: 'web-1', target: idle, terminalId: null })
  assert.match(sentIdle, /Sent to SITE prod switch <span class="sent-place">in projects<\/span>/)
  assert.ok(!sentIdle.includes('show-agent'))
  assert.match(receipt({ id: 'web-1', target: busy, terminalId: null }), /Queued for Plugin plan/)
})

test('a send still out holds the card when its detail is closed and opened again; a late failure shows on the card open again', async () => {
  let settle!: (ok: boolean) => void
  const gate = new Promise<boolean>((r) => (settle = r))
  const log: [string, unknown][] = []
  const base = worker(log)
  let sends = 0
  const store = createStore({
    request: async (name, input) => {
      if (name === 'kanban.send' && sends++ === 0 && !(await gate)) {
        log.push([name, input])
        throw new Error('That target is gone. Nothing was sent')
      }
      return base.request(name, input)
    },
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  const first = store.send()
  // Leave the card and come back: the preview is new, but the send is still out.
  store.closeDetail()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending?.pending, true)
  assert.equal(await store.send(), false)
  // Another card is not held up by it.
  store.closeDetail()
  await store.open('web-2')
  await store.startSend()
  assert.equal(store.state.sending?.pending, false)
  store.closeDetail()
  await store.open('web-1')
  await store.startSend()
  // The first send fails after its detail was left: the card open again shows why.
  settle(false)
  assert.equal(await first, false)
  assert.equal(store.state.error, 'web-1: That target is gone. Nothing was sent')
  assert.equal(store.state.sending?.pending, false)
  assert.equal(log.filter(([n]) => n === 'kanban.send').length, 1)
  // Now the card can go.
  assert.equal(await store.send(), true)
  assert.equal(log.filter(([n]) => n === 'kanban.send').length, 2)
})

// Chat | Terminal: what a new agent opens in, picked in the footer of the send menu.
const newSending = (extra: Partial<Sending> = {}) => ({
  id: 'web-1',
  loading: false,
  pending: false,
  prompt: PROMPT,
  targets: [IDLE, NEW],
  choice: 'new:w1',
  surface: 'chat' as const,
  canChat: true,
  extra: '',
  ...extra,
})

test('the send preview has no switch: the closed field names the surface of a new agent, with its icon', () => {
  const html = (s: ReturnType<typeof newSending>) => dlg(s)
  const chat = html(newSending())
  assert.ok(!chat.includes('start-as') && !chat.includes('data-surface'))
  assert.match(
    chat,
    /<span class="send-target-place">Chat, in projects<\/span><\/span><span class="send-surface" title="Opens in Chat"><svg/,
  )
  assert.match(chat, /aria-label="Send to: New Claude agent, Chat, in projects"/)
  const term = html(newSending({ surface: 'terminal' }))
  assert.match(term, /Terminal, in projects<\/span>.*title="Opens in Terminal"/)
  // A session has no surface; the new agent alone still opens the menu, which holds the footer.
  assert.ok(!html(newSending({ choice: 'chat:s9' })).includes('send-surface'))
  const only = html(newSending({ targets: [NEW] }))
  assert.match(only, /<button class="send-target"[^>]*data-menu="send-target"/)
})

test('the send menu has an Open in footer only with a new agent, applying to it alone', () => {
  const picked: Surface[] = []
  const f = sendMenuFooter([IDLE, NEW], 'terminal', (s) => picked.push(s))!
  assert.equal(f.label, 'Open in')
  assert.equal(f.value, 'terminal')
  assert.deepEqual(f.forItems, ['new:w1'])
  assert.deepEqual(
    f.options.map((o) => [o.value, o.label]),
    [
      ['chat', 'Chat'],
      ['terminal', 'Terminal'],
    ],
  )
  f.set('chat')
  f.set('bogus')
  assert.deepEqual(picked, ['chat', 'chat'])
  assert.equal(
    sendMenuFooter([IDLE], 'chat', () => {}),
    undefined,
  )
  // The new row names the surface in its detail, and says in words that Left and Right switch it.
  const row = (surface: Surface) =>
    sendMenuGroups([IDLE, NEW], surface)
      .flatMap((g) => g.items)
      .find((i) => i.value === 'new:w1')!
  assert.equal(row('chat').detail, 'Chat, in projects')
  assert.equal(row('terminal').detail, 'Terminal, in projects')
  assert.equal(row('terminal').describe, 'Opens in Terminal. Left and Right switch it.')
  assert.equal(sendMenuGroups([IDLE, NEW], 'chat')[0].items[0].describe, undefined)
})

test('the sent line says what a new agent started as, and warns when the prompt is not known to have arrived', () => {
  const started = (extra: Partial<Started>): Started => ({
    surface: 'chat',
    why: null,
    delivery: 'delivered',
    warning: null,
    ...extra,
  })
  const sent = (st: Started, terminalId = null as string | null) =>
    receipt({ id: 'web-1', target: NEW, terminalId, started: st })
  const chat = sent(started({}))
  assert.match(chat, /Sent to a new Claude chat <span class="sent-place">in projects<\/span>/)
  assert.ok(!chat.includes('show-agent') && !chat.includes('sent-why') && !chat.includes('is-warn'))
  const cli = sent(started({ surface: 'terminal' }), 't-new')
  assert.match(cli, /Sent to a new Claude agent \(terminal\) <span class="sent-place">in projects/)
  assert.ok(cli.includes('data-action="show-agent"'))
  const unsure = sent(started({ delivery: 'unconfirmed' }))
  assert.match(
    unsure,
    /<div class="sent is-warn" role="status"><svg[^>]*>.*Started a new Claude chat /,
  )
  assert.match(
    unsure,
    /Orca could not confirm the prompt arrived: look there before sending again\./,
  )
  assert.ok(!unsure.includes('Sent to'))
  const lost = sent(started({ delivery: 'not-delivered', warning: 'The <chat> closed.' }))
  assert.match(
    lost,
    /Started a new Claude chat .*<span class="sent-why">The prompt did not reach it\.<\/span><span class="sent-why">The &lt;chat&gt; closed\.<\/span>/,
  )
  assert.match(sent(started({ delivery: 'not-delivered' })), /The prompt did not reach it\./)
  // The host's terminal: started, the prompt typed later and never confirmed. A check, not a warning.
  const pending = sent(started({ surface: 'terminal', delivery: 'pending' }), 't-new')
  assert.match(
    pending,
    /<div class="sent" role="status">.*Started a new Claude agent in a terminal <span class="sent-place">in projects<\/span><span class="sent-why">Orca hands it the prompt as it starts\.<\/span>/,
  )
  assert.ok(pending.includes('data-action="show-agent"') && !pending.includes('is-warn'))
  // Orca's own warning shows on a delivered launch as a second muted line.
  const warned = sent(started({ warning: 'Setup <scripts> still run.' }))
  assert.match(
    warned,
    /Sent to a new Claude chat .*<span class="sent-why">Setup &lt;scripts&gt; still run\.<\/span>/,
  )
  assert.ok(!warned.includes('is-warn'))
  const fell = sent(started({ surface: 'terminal', why: 'No chat for <Claude> here' }))
  assert.match(
    fell,
    /Orca opened a terminal instead of a chat: No chat for &lt;Claude&gt; here<\/span>/,
  )
  assert.ok(!fell.includes('show-agent'))
  // Without `started` the line reads as it always did.
  assert.match(
    receipt({ id: 'web-1', target: NEW, terminalId: 't-new' }),
    /Sent to New Claude agent <span class="sent-place">/,
  )
})

test('the store takes the remembered surface from the preview, saves a pick, and sends the surface shown', async () => {
  const log: [string, unknown][] = []
  const base = worker(log)
  let remembered: unknown = 'terminal'
  const store = createStore({
    request: async (name, input) => {
      if (name === 'kanban.sendPreview')
        return { ...(await base.request(name, input)), surface: remembered }
      if (name === 'kanban.setSurface') {
        log.push([name, input])
        return input
      }
      if (name === 'kanban.send') {
        await base.request(name, input)
        return {
          target: NEW,
          terminalId: null,
          started: {
            surface: 'terminal',
            why: 'No chat here',
            delivery: 'delivered',
            warning: null,
          },
        }
      }
      return base.request(name, input)
    },
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending!.surface, 'terminal')
  store.pickTarget('new:w1')
  store.pickSurface('chat')
  assert.equal(store.state.sending!.surface, 'chat')
  store.pickSurface('tab' as never)
  assert.equal(store.state.sending!.surface, 'chat')
  assert.deepEqual(
    log.filter(([n]) => n === 'kanban.setSurface'),
    [['kanban.setSurface', { surface: 'chat' }]],
  )
  assert.equal(await store.send(), true)
  const sent = log.find(([n]) => n === 'kanban.send')![1] as any
  assert.deepEqual(sent.target, { kind: 'new', workspaceId: 'w1', agent: 'claude' })
  assert.equal(sent.surface, 'chat')
  assert.deepEqual(store.state.sent?.started, {
    surface: 'terminal',
    why: 'No chat here',
    delivery: 'delivered',
    warning: null,
  })
  // A preview answer without a known surface reads as chat.
  remembered = 'tab'
  store.dismissSent()
  await store.startSend()
  assert.equal(store.state.sending!.surface, 'chat')
})

test('a failed save keeps the pick for this send, and the switch does nothing while a send is out', async () => {
  const log: [string, unknown][] = []
  const store = createStore(worker(log, { 'kanban.setSurface': 'storage is down' }))
  await store.load()
  await store.open('web-1')
  await store.startSend()
  store.pickTarget('new:w1')
  store.pickSurface('terminal')
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(store.state.sending!.surface, 'terminal')
  assert.equal(store.state.error, '')
  assert.equal(await store.send(), true)
  assert.equal((log.find(([n]) => n === 'kanban.send')![1] as any).surface, 'terminal')
  const other = createStore(worker([]))
  await other.load()
  await other.open('web-1')
  await other.startSend()
  other.state.sending!.pending = true
  other.pickSurface('terminal')
  assert.equal(other.state.sending!.surface, 'chat')
})

test('a preview reloaded after a refusal keeps the surface on screen; a fresh preview takes the stored one', async () => {
  let stored: 'chat' | 'terminal' = 'chat'
  const log: [string, unknown][] = []
  const base = worker(log, {}, [[IDLE, NEW], [NEW]])
  const store = createStore({
    request: async (name, input) => {
      if (name === 'kanban.sendPreview')
        return { ...(await base.request(name, input)), surface: stored }
      if (name === 'kanban.setSurface') return input
      if (name === 'kanban.send') throw new Error('That target is gone. Nothing was sent')
      return base.request(name, input)
    },
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  store.pickTarget('new:w1')
  store.pickSurface('terminal')
  // The worker still holds the old pick, and the send is refused: the refreshed preview keeps what was shown.
  assert.equal(await store.send(), false)
  assert.equal(store.state.sending!.surface, 'terminal')
  assert.equal(store.state.sending!.choice, 'new:w1')
  // Closing and opening the preview again reads the stored pick.
  store.cancelSend()
  stored = 'chat'
  await store.startSend()
  assert.equal(store.state.sending!.surface, 'chat')
  store.cancelSend()
  stored = 'terminal'
  await store.startSend()
  assert.equal(store.state.sending!.surface, 'terminal')
})

test("the page waits longer for kanban.send than the worker's longest path, and within Orca's 120 s cap", () => {
  // The card read, the target recheck (chat list) and the chat launch, in the worker.
  const path = CLI_TIMEOUT_MS + ORCA_TIMEOUTS.listMs + ORCA_TIMEOUTS.launchMs
  assert.ok(SEND_TIMEOUT_MS > path, `${SEND_TIMEOUT_MS} must exceed ${path}`)
  assert.ok(SEND_TIMEOUT_MS <= 120_000)
})

test('kanban.send is asked with that timeout, and a page timeout says the card may have been sent', async () => {
  const log: [string, unknown, unknown][] = []
  const base = worker([])
  let lose = true
  const store = createStore({
    request: async (name, input, options) => {
      if (name === 'kanban.send') {
        log.push([name, input, options])
        if (lose) throw Object.assign(new Error('Request timed out'), { code: 'timeout' })
      }
      return base.request(name, input)
    },
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(await store.send(), false)
  assert.deepEqual(log[0][2], { timeoutMs: SEND_TIMEOUT_MS })
  assert.match(
    store.state.error,
    /the card may have been sent\. Look at the target before sending it again\./,
  )
  assert.ok(!/timed out/i.test(store.state.error))
  // Another failure keeps its own message.
  lose = false
  assert.equal(await store.send(), true)
})

test('without a chat available the preview uses Terminal unsaved, and Chat cannot be picked', async () => {
  const log: [string, unknown][] = []
  const base = worker(log)
  const store = createStore({
    request: async (name, input) =>
      name === 'kanban.sendPreview'
        ? { ...(await base.request(name, input)), surface: 'chat', canChat: false }
        : base.request(name, input),
  })
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending!.canChat, false)
  assert.equal(store.state.sending!.surface, 'terminal')
  store.pickSurface('chat')
  assert.equal(store.state.sending!.surface, 'terminal')
  assert.equal(
    log.some(([n]) => n === 'kanban.setSurface'),
    false,
  )
  store.pickTarget('new:w1')
  assert.equal(await store.send(), true)
  assert.equal((log.find(([n]) => n === 'kanban.send')![1] as any).surface, 'terminal')
})

test('the footer disables Chat, with the reason, when no chat can start', () => {
  const f = sendMenuFooter([IDLE, NEW], 'terminal', () => {}, false)!
  assert.equal(f.options[0].disabled, true)
  assert.equal(
    f.options[0].title,
    "Orca's command-line tool was not found here, so a chat cannot start",
  )
  assert.equal(f.options[1].disabled, undefined)
  assert.equal(menuFooterHtml(f).match(/<button[^>]* disabled>/g)?.length, 1)
  assert.equal(sendMenuFooter([IDLE, NEW], 'chat', () => {})!.options[0].disabled, false)
})

test('a preview refreshed after a refusal follows chat availability and keeps the surface on screen', async () => {
  // Each refresh answers what Orca says then; the stored surface is always the other one.
  const answers = [
    { canChat: false, surface: 'terminal' },
    { canChat: true, surface: 'chat' },
  ]
  for (const [onScreen, fresh, expected, canChat] of [
    // Chat on screen, then no chat available: Terminal, unsaved.
    ['chat', answers[0], 'terminal', false],
    // Chat on screen and still available: stays Chat, though the stored pick says Terminal.
    ['chat', { canChat: true, surface: 'terminal' }, 'chat', true],
    // Terminal on screen, chat available again: stays Terminal, though the stored pick says Chat.
    ['terminal', answers[1], 'terminal', true],
  ] as const) {
    const log: [string, unknown][] = []
    const base = worker(log)
    let previews = 0
    const store = createStore({
      request: async (name, input) => {
        if (name === 'kanban.sendPreview')
          return {
            ...(await base.request(name, input)),
            ...(previews++ === 0 ? { canChat: true, surface: onScreen } : fresh),
          }
        if (name === 'kanban.send') throw new Error('That target is gone. Nothing was sent')
        return base.request(name, input)
      },
    })
    await store.load()
    await store.open('web-1')
    await store.startSend()
    store.pickTarget('new:w1')
    store.pickSurface(onScreen)
    assert.equal(await store.send(), false)
    assert.equal(store.state.sending!.canChat, canChat)
    assert.equal(store.state.sending!.surface, expected)
    // Only the person's own pick was saved; the refresh saved nothing.
    assert.deepEqual(
      log.filter(([n]) => n === 'kanban.setSurface'),
      [['kanban.setSurface', { surface: onScreen }]],
    )
  }
})

test('the preview says whether terminal agents run in the workspace, and a refreshed preview follows it', async () => {
  const flags: unknown[] = [true, undefined, false]
  const base = worker([], { 'kanban.send': 'Nothing was sent: pick again.' })
  const api: Api = {
    request: async (name, input) => {
      const out: any = await base.request(name, input)
      return name === 'kanban.sendPreview' ? { ...out, terminalsRunning: flags.shift() } : out
    },
  }
  const store = createStore(api)
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending?.terminalsRunning, true)
  // The refusal's refreshed preview answers without the flag: no note.
  assert.equal(await store.send(), false)
  assert.equal(store.state.sending?.terminalsRunning, false)
  store.cancelSend()
  await store.startSend()
  assert.equal(store.state.sending?.terminalsRunning, false)
})

test('the text added to the prompt goes with the send only when it has words, and stays through a refused send', async () => {
  const log: [string, unknown][] = []
  const store = createStore(worker(log))
  await store.load()
  await store.open('web-1')
  await store.startSend()
  assert.equal(store.state.sending!.extra, '')
  const sent = () => log.filter(([n]) => n === 'kanban.send').map(([, i]) => i as any)
  // Blank: the key is left out.
  store.state.sending!.extra = ' \n '
  assert.equal(await store.send(), true)
  assert.equal(Object.keys(sent()[0]).includes('extra'), false)
  // Filled: sent as typed, newlines and all (the worker flattens it).
  await store.startSend()
  store.state.sending!.extra = 'Start with the tab.\nLeave billing alone.'
  assert.equal(await store.send(), true)
  assert.equal(sent()[1].extra, 'Start with the tab.\nLeave billing alone.')
  assert.equal(store.state.sending, null)
})

test('the added text survives a refused send and its refreshed preview, and goes with Cancel', async () => {
  const store = createStore(
    worker([], { 'kanban.send': 'Nothing was sent.' }, [[IDLE, NEW], [NEW]]),
  )
  await store.load()
  await store.open('web-1')
  await store.startSend()
  store.state.sending!.extra = 'keep me'
  assert.equal(await store.send(), false)
  assert.equal(store.state.sending?.extra, 'keep me')
  assert.deepEqual(store.state.sending?.targets, [NEW])
  store.cancelSend()
  assert.equal(store.state.sending, null)
  await store.startSend()
  assert.equal((store.state.sending as Sending | null)?.extra, '')
})

test('the page and the worker take the same most characters of added text', () => {
  assert.equal(SEND_EXTRA_MAX, EXTRA_MAX)
})

test('the send dialog draws the optional field under the prompt, off while loading or sending, the text escaped', () => {
  const base = {
    id: 'web-1',
    loading: false,
    pending: false,
    prompt: PROMPT,
    targets: [NEW],
    choice: 'new:w1',
    surface: 'chat' as const,
    canChat: true,
    extra: '',
  }
  const field = (s: Sending) =>
    dlg(s).match(/<textarea class="input" id="send-extra"[^>]*>[^<]*<\/textarea>/)![0]
  const open = dlg(base)
  assert.ok(
    open.includes(
      '<label class="d-label send-extra-label" for="send-extra">Add to the prompt <span class="n">optional</span></label><div class="dlg-field"><textarea',
    ),
  )
  assert.ok(open.indexOf('id="send-prompt"') < open.indexOf('id="send-extra"'))
  assert.ok(open.indexOf('id="send-extra"') < open.indexOf('data-action="cancel-send"'))
  assert.equal(
    field(base),
    `<textarea class="input" id="send-extra" rows="2" maxlength="${SEND_EXTRA_MAX}" placeholder="More for the agent, sent after the prompt"></textarea>`,
  )
  assert.ok(field({ ...base, extra: 'a <b> & "c"' }).endsWith(`>${esc('a <b> & "c"')}</textarea>`))
  assert.ok(esc('a <b> & "c"').includes('&lt;b&gt; &amp;'))
  assert.ok(!field(base).includes('disabled'))
  assert.ok(field({ ...base, loading: true, targets: [], choice: '' }).includes(' disabled>'))
  assert.ok(field({ ...base, pending: true }).includes(' disabled>'))
})
