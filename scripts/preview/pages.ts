// Every state of the plugin's pages, built as static HTML from the real render functions in
// ui/view.ts and the real shells in ui/*.html. `npm run preview` photographs them; the test
// renders them without a browser, so a markup change the fixtures no longer match fails CI.
import { readFileSync } from 'node:fs'
import {
  TABS,
  matches,
  phaseSteps,
  type Card,
  type Phase,
  type PhaseChoice,
  type Status,
  type Tab,
} from '../../ui/model'
import type { LiveSessions, Session, SessionLive } from '../../src/protocol'
import { menuFooterHtml, menuListHtml } from '../../ui/menu'
import * as v from '../../ui/view'

export type Page = {
  name: string
  width: number
  height: number
  /** A string the page's markup must contain: the element the state exists to show. */
  key: string
  html: string
}

const ui = (file: string) => readFileSync(new URL(`../../ui/${file}`, import.meta.url), 'utf8')

// Orca's dark theme variables. Orca passes these to a plugin's frames; the stand-in values are
// the `.dark` block of Orca's renderer stylesheet (--background, --foreground,
// --muted-foreground, --border, --ring, --primary, --primary-foreground). Compare them with
// that block when Orca's theme changes.
const THEME =
  '<style>html.dark{--orca-background:#0a0a0a;--orca-foreground:#f0f0f0;--orca-muted-foreground:#acacac;--orca-border:#ffffff12;--orca-ring:#737373;--orca-primary:#e5e5e5;--orca-primary-foreground:#171717}</style>'

const card = (id: string, status: Status, extra: Partial<Card> = {}): Card => ({
  id,
  project: 'web',
  title: `Card ${id}`,
  status,
  model: 'sonnet',
  ref: null,
  repo: 'web-app',
  deps: [],
  check: null,
  parent: null,
  notes: [],
  verdict: null,
  ...extra,
})

const verdictText =
  'Checked the Set-Cookie header in the browser: Secure, HttpOnly and SameSite=Lax.'
const cards = [
  card('web-1', 'progress', { title: 'Sign-in page', ref: 'docs/auth.md', model: 'you' }),
  card('web-2', 'review', { title: 'Password reset email', deps: ['web-1'] }),
  card('web-3', 'blocked', { title: 'Rate limit the login endpoint', deps: ['web-1', 'web-2'] }),
  card('web-4', 'pending', {
    title: 'Settings page with a long title that wraps onto a second line and then some more',
    ref: 'https://example.com/issues/42',
  }),
  card('web-5', 'pending', { title: 'Profile avatar upload' }),
  card('web-6', 'pending', { title: 'Audit log export', model: null, repo: null }),
  card('web-7', 'done', { title: 'Session cookie flags', verdict: verdictText }),
  card('web-8', 'done', { title: 'Remove the old login form' }),
]
const detailCard = card('web-4', 'pending', {
  title: 'Settings page',
  ref: 'https://example.com/issues/42',
  deps: ['web-1', 'web-9'],
  check:
    'Open **/settings**, change the name, reload: the new name shows.\n\n- Works signed out too\n- `npm test` passes',
  notes: [
    { at: '2026-12-10 11:18', text: 'Started on the form; the API call is next.' },
    { at: '2026-12-09 16:02', text: 'Picked up from the plan.' },
  ],
})
const descTitle = 'Stale PR label on build alerts'
const descShort =
  'Build alerts for `master` say *PR: Release master to production* because the PR lookup takes the first PR for the branch, merged or not.\n\n- Lookup: `getPrForBranch` queries by source branch with no state filter\n- Fix: add `state = OPEN`, or skip the lookup when `CHANGE_ID` is unset\n- Then `master` falls back to *Branch: master*'
const descLong =
  'Build alerts for `master` say *PR: Release master to production* because the PR lookup takes the first PR for the branch, merged or not. Anyone reading the alert thinks a release is still waiting, so the channel keeps asking who forgot to ship it.\n\nThe lookup lives in the shared build library and is called from the alert step on every build, including builds that have no pull request at all (branch builds on `master`, nightly runs).\n\n- Lookup: `getPrForBranch` queries by source branch with no state filter\n- Fix: add `state = OPEN`, or skip the lookup when `CHANGE_ID` is unset\n- Then `master` falls back to *Branch: master*\n- Keep the alert text for real pull requests as it is\n\nThe query after the fix:\n\n```\nGET /pullrequests?q=source.branch.name="master"&state=OPEN\n```'
const descCard: Card = { ...detailCard, title: descTitle, description: descShort }
const descLongCard: Card = { ...detailCard, title: descTitle, description: descLong }
const noDescCard: Card = { ...detailCard, title: descTitle }
const all = [...cards.filter((c) => c.id !== 'web-4'), detailCard]
const findCard: Card = {
  ...detailCard,
  notes: [
    { at: '2026-12-10 11:18', text: 'The **settings** form saves; the Settings API call is next.' },
    { at: '2026-12-09 16:02', text: 'Picked up from the plan.' },
    { at: '2026-12-08 09:40', text: 'Read how the old `settings` form validates names.' },
  ],
}

const codeCard: Card = {
  ...detailCard,
  notes: [
    {
      at: '2026-12-10 11:18',
      text: 'Run it with:\n\n```\nnpm run test -- --reporter=spec --timeout=30000 --bail --retries=3 ui/find.test.ts\n```',
    },
  ],
}

export const detailBase: v.DetailState = {
  busy: false,
  pending: null,
  closing: false,
  noteDraft: '',
  verdictDraft: '',
  mod: 'Ctrl',
  surface: 'sidebar',
  statuses: ['pending', 'progress', 'review', 'blocked', 'done', 'archived'],
  canSend: true,
  sending: null,
  sent: null,
}
const targets = [
  {
    kind: 'agent',
    key: 'a1',
    terminalId: 't1',
    workspaceId: 'w',
    workspace: 'web',
    label: 'Claude 1',
  },
  { kind: 'new', key: 'n', workspaceId: 'w', workspace: 'web', label: 'New Claude agent' },
] as const
const sending: NonNullable<v.DetailState['sending']> = {
  id: 'web-4',
  loading: false,
  pending: false,
  prompt: 'Board card web-4: Settings page. Run `kanban show web-4` and work on it.',
  targets: [...targets],
  choice: 'a1',
  surface: 'chat',
  canChat: true,
}
const newAgent: NonNullable<v.DetailState['sending']> = { ...sending, choice: 'n' }

// Cards that recorded agent sessions, and what Orca says of each now (the agent-* states).
const MIN = 60_000
const ago = (m: number) => Date.now() - m * MIN
const term = (n: number, at: string, extra: Partial<Session> = {}): Session => ({
  kind: 'terminal',
  at,
  via: 'sent',
  agent: 'claude',
  workspace: 'w-web',
  terminal: `t${n}`,
  resume: `r${n}`,
  ...extra,
})
const chatOf = (n: number, at: string, extra: Partial<Session> = {}): Session => ({
  kind: 'chat',
  at,
  via: 'sent',
  agent: 'claude',
  workspace: 'w-web',
  chat: `c${n}`,
  ...extra,
})
const states: Record<string, SessionLive> = {
  'chat:c1': {
    state: 'working',
    since: ago(4),
    title:
      'Look into https://example.com/issues/42?tab=activity&filter=errors#comment-918273 and fix the sign-in redirect loop',
  },
  'terminal:t2': {
    state: 'needs-you',
    since: ago(6),
    title:
      'The password reset email never arrives for people who sign in with SSO, and the link in it expires too soon',
    reply:
      'The reset link can expire after 1 hour or after 24 hours. Which one should it be? The mailer template says 24 hours, the security notes say 1.',
  },
  'terminal:t3': {
    state: 'idle',
    since: ago(12),
    title: 'Rate limit `/login` and **lock** the account after 5 failed tries',
  },
  'terminal:t6': { state: 'working', since: ago(1), title: '**Export** the audit log as `csv`' },
  'chat:c9': { state: 'idle', since: ago(120), title: 'Invite flow' },
  'terminal:t7': { state: 'closed' },
  'terminal:t10': {
    state: 'working',
    since: ago(4),
    title: 'Settings page: save the display name and show it again after a reload',
  },
  'terminal:t11': { state: 'idle', since: ago(30), title: 'Review the **rate limiter** PR `#481`' },
  'chat:c12': { state: 'closed' },
  'terminal:t13': { state: 'closed' },
  'terminal:t14': { state: 'closed' },
  'terminal:t15': { state: 'closed' },
}
const live: LiveSessions = {
  sessions: states,
  workspaces: { 'w-web': 'web-app', 'w-api': 'api · main' },
}
const agentCards: Card[] = [
  card('web-1', 'progress', { title: 'Sign-in page', sessions: [chatOf(1, '2026-12-12 10:02')] }),
  card('web-2', 'progress', {
    title: 'Password reset email',
    sessions: [term(2, '2026-12-12 09:40', { via: 'picked-up' })],
  }),
  card('web-3', 'review', {
    title: 'Rate limit the login endpoint',
    sessions: [term(3, '2026-12-11 17:20')],
  }),
  card('web-5', 'pending', { title: 'Profile avatar upload' }),
  card('web-6', 'progress', {
    title: 'Audit log export',
    sessions: [term(6, '2026-12-12 11:01', { via: 'picked-up' })],
  }),
  card('web-9', 'blocked', {
    title: 'Invite teammates by email',
    sessions: [chatOf(9, '2026-12-10 15:12')],
  }),
  card('web-7', 'done', {
    title: 'Session cookie flags',
    sessions: [term(7, '2026-12-09 14:05')],
  }),
]
const agentDetail = (sessions: Session[]): Card => ({
  ...detailCard,
  status: 'progress',
  sessions,
})
/** Earlier sessions, oldest first as a card keeps them: Claude in web-app (terminals and a chat)
 * and Codex in api. */
const earlier = [
  term(15, '2026-12-08 10:02'),
  term(13, '2026-12-08 17:30'),
  chatOf(12, '2026-12-09 09:12'),
  term(14, '2026-12-09 11:05', { workspace: 'w-api', agent: 'codex', resume: undefined }),
  term(11, '2026-12-10 16:40'),
]
const guardTargets = [
  {
    kind: 'chat',
    key: 'c-other',
    sessionId: 'c-other',
    state: 'idle',
    workspaceId: 'w',
    workspace: 'web-app',
    label: 'Claude chat',
  },
  {
    kind: 'agent',
    key: 'a3',
    terminalId: 't3',
    workspaceId: 'w',
    workspace: 'web-app',
    label: 'Claude',
  },
  { kind: 'new', key: 'n', workspaceId: 'w', workspace: 'web-app', label: 'New Claude agent' },
] as const
/** The preview as the store orders it: the card's own session first, and picked. */
const guardSending: NonNullable<v.DetailState['sending']> = {
  ...sending,
  targets: [guardTargets[1], guardTargets[0], guardTargets[2]],
  choice: 'a3',
}

const boardInfo = { name: 'web-app', file: '/demo/web-app/.agent-kanban/board.json' }
const agents = { on: true, problem: null }
const opts = { showAll: false, project: false }

/** Fills the element `#id` of a page shell: the markup goes right after its opening tag. */
function fill(html: string, id: string, inner: string): string {
  const re = new RegExp(`(<[a-z]+ id="${id}"[^>]*>)`)
  if (!re.test(html)) throw new Error(`the page has no #${id}`)
  return html.replace(re, `$1${inner}`)
}

/** Replaces one piece of a shell, failing when the shell no longer has it. */
function swap(html: string, from: string, to: string): string {
  if (!html.includes(from)) throw new Error(`the page has no ${from}`)
  return html.replace(from, () => to)
}

/** A field to focus once the page has loaded, with the text typed into it and whether to scroll down. */
type Focus = {
  id: string
  value?: string
  scroll?: boolean
  /** Scrolls the tab detail's body this many px down, so the fixed head shows over moved content. */
  bodyScroll?: number
  /** Runs the find for this query over the open card, with the match at `findAt` (0-based) current. */
  find?: string
  findAt?: number
}

/** The one script every page carries: it reads the body's data attributes, so no page-specific
 * text ever reaches script code. */
const FOCUS_SCRIPT = `<script>addEventListener('load',()=>{const d=document.body.dataset;const sb=document.querySelector('.d-body');if(d.bodyScroll!==undefined&&sb)sb.scrollTop=Number(d.bodyScroll);if(d.find!==undefined){const q=d.find.toLowerCase(),r=[];for(const p of document.querySelectorAll('.d-title,.d-desc-body,.d-check,.note-text')){const w=document.createTreeWalker(p,NodeFilter.SHOW_TEXT),gs=new Map;for(let n=w.nextNode();n;n=w.nextNode()){let b=n.parentElement.closest('p,li,td,th,h1,h2,h3,h4,h5,h6,pre,blockquote');if(!b||!p.contains(b))b=p;gs.set(b,[...(gs.get(b)||[]),n])}for(const ns of gs.values()){const t=ns.map(n=>n.data).join('').toLowerCase();for(let i=q?t.indexOf(q):-1;i>=0;i=t.indexOf(q,i+q.length)){let o=0,g=document.createRange();for(const n of ns){const l=n.data.length;if(i>=o&&i<o+l)g.setStart(n,i-o);if(i+q.length>o&&i+q.length<=o+l){g.setEnd(n,i+q.length-o);break}o+=l}r.push(g)}}}const k=Math.min(Number(d.findAt||0),Math.max(r.length-1,0));if(r.length){CSS.highlights.set('find-match',new Highlight(...r));CSS.highlights.set('find-current',new Highlight(r[k]))}for(let e=r.length?r[k].startContainer.parentElement:null;e;e=e.parentElement)if(e.scrollWidth>e.clientWidth&&/auto|scroll/.test(getComputedStyle(e).overflowX)){const a=r[k].getBoundingClientRect();e.scrollLeft+=a.right-e.getBoundingClientRect().right+8}document.getElementById('find-count').textContent=r.length?k+1+' of '+r.length:'No matches'}if(!d.focus)return;const e=document.getElementById(d.focus);if(d.value!==undefined)e.value=d.value;e.focus();e.setSelectionRange?.(e.value.length,e.value.length);if(d.scroll!==undefined)scrollTo(0,document.body.scrollHeight)})</script>`

/** Marks the field to focus on the body (HTML-escaped) and adds the script. */
function finish(html: string, f?: Focus): string {
  const attrs = f
    ? ` data-focus="${v.esc(f.id)}"${f.value !== undefined ? ` data-value="${v.esc(f.value)}"` : ''}${f.scroll ? ' data-scroll' : ''}${f.bodyScroll !== undefined ? ` data-body-scroll="${f.bodyScroll}"` : ''}${f.find !== undefined ? ` data-find="${v.esc(f.find)}" data-find-at="${f.findAt ?? 0}"` : ''}`
    : ''
  const body = /<body class="[^"]*"/.exec(html)
  if (!body) throw new Error('the page has no body')
  return swap(html, body[0], body[0] + attrs).replace('</body>', () => `${FOCUS_SCRIPT}</body>`)
}

/** The page builders the previews and the store images share: a surface drawn from cards. */
export function builders(cssUrl: string) {
  const shell = (name: string) =>
    ui(`${name}.html`)
      .replace('<html lang="en">', '<html lang="en" class="dark">')
      .replace('href="./app.css" />', () => `href="${cssUrl}" />${THEME}`)
      .replace(/<script type="module"[^>]*><\/script>/, '')
      .replace(/<span data-icon="(\w+)"><\/span>/g, (_, k: keyof typeof v.ICON) => v.ICON[k])

  /** What the app draws from its state (see render in ui/app.ts): `cards` is null until the first
   * read finishes, `board` is false in a folder with no board, `loading` spins Refresh. */
  type Load = {
    cards?: Card[] | null
    board?: boolean
    error?: string
    loading?: boolean
    /** The board's name and file, and the projects its picker offers, when not the defaults. */
    info?: { name: string; file: string }
    projects?: readonly string[]
    /** The phases of the project in view, the current one and the one picked: draws the step row
     * and the phase's bar, and keeps only that phase's cards. */
    phases?: { list: Phase[]; current: number; choice: PhaseChoice }
  }
  /** The cards the picked phase shows. */
  const scoped = (all: Card[], load: Load): Card[] => {
    const choice = load.phases?.choice
    return typeof choice === 'number' ? all.filter((c) => c.phase === choice) : all
  }
  const skeletonSummary =
    '<div class="summary"><div class="bar"></div><div class="summary-line"><span class="sk sk-text"></span></div></div>'

  /** The header both surfaces share: board name, summary and the Refresh button. With phases, the
   * step row and the picked phase's bar take the summary's place: in the sidebar the summary slot,
   * in the tab the row under the header. */
  function header(h: string, load: Load) {
    const { cards: all = cards, board = true, loading = false } = load
    const loaded = all !== null
    const ph = load.phases
    h = fill(
      h,
      'picker',
      loaded
        ? v.titleHtml(
            board ? (load.info ?? boardInfo) : null,
            load.projects ?? ['web', 'api'],
            'web',
            ph && { all: ph.choice === 'all' },
          )
        : '<span class="sk sk-name"></span>',
    )
    const wide = h.includes('class="surface-tab"')
    const steps =
      ph && loaded && board
        ? v.phasesHtml(scoped(all, load), phaseSteps(ph.list, ph.current, all), ph.choice, wide)
        : ''
    h = fill(
      h,
      'summary',
      !loaded ? skeletonSummary : board ? (steps && wide ? '' : steps || v.summaryHtml(all)) : '',
    )
    if (steps && wide) h = fill(h, 'phases', steps)
    if (loading) {
      const refresh = /id="refresh"\s+class="icon-btn/.exec(h)
      if (!refresh) throw new Error('the page has no Refresh button')
      h = swap(h, refresh[0], `${refresh[0]} is-spinning`)
    }
    return h
  }

  const sidebar = ({
    tab = 'next' as Tab,
    query = '',
    search = false,
    detail = '',
    focus,
    live: liveOn,
    ...load
  }: Load & {
    tab?: Tab
    query?: string
    search?: boolean
    detail?: string
    focus?: Focus
    live?: LiveSessions
  }) => {
    const { cards: all = cards, board = true } = load
    const noBoard = all !== null && !board
    let h = header(shell('sidebar'), load)
    if (noBoard) {
      h = swap(h, 'id="search-toggle"', 'id="search-toggle" disabled')
      h = swap(h, 'id="search"', 'id="search" disabled')
    }
    if (search || query) {
      h = swap(h, 'class="search" hidden', 'class="search"')
      h = swap(h, 'aria-pressed="false"', 'aria-pressed="true"')
    }
    let list: string
    let listed = false
    if (all === null) {
      list = load.error ? v.errorHtml(load.error, 'retry') : v.skeletonHtml('rows')
    } else if (!board) {
      list = v.noBoardHtml({ name: 'web-app', root: '/demo/web-app', local: true })
    } else {
      const shown = scoped(all, load).filter((c) => matches(c, query))
      const shownCounts = Object.fromEntries(
        TABS.map((t) => [t.id, shown.filter((c) => t.statuses.includes(c.status)).length]),
      ) as Record<Tab, number>
      h = fill(h, 'tabs', v.tabsHtml(tab, shownCounts))
      const groups = TABS.find((t) => t.id === tab)!
        .statuses.map((s) => [s, shown.filter((c) => c.status === s)] as const)
        .filter(([, l]) => l.length)
        .map(([s, l]) => v.groupHtml(all, s, l, { ...opts, live: liveOn }))
      listed = groups.length > 0
      list = listed ? groups.join('') : v.emptyHtml(all.length ? tab : null, query)
      h = fill(h, 'error-slot', load.error ? v.errorHtml(load.error, 'dismiss') : '')
    }
    h = fill(h, 'list', list)
    h = fill(
      h,
      'foot',
      v.footHtml(board && all ? 'Board updated today 11:18' : '', listed, agents, false, ''),
    )
    if (detail) {
      h = swap(h, '<section id="list-view">', '<section id="list-view" hidden>')
      h = swap(h, '<section id="detail-view" hidden>', `<section id="detail-view">${detail}`)
    }
    return finish(h, focus)
  }

  const tab = ({
    asking = '',
    folded = [] as Status[],
    open = '',
    detail = '',
    focus,
    live: liveOn,
    ...load
  }: Load & {
    asking?: string
    folded?: Status[]
    open?: string
    detail?: string
    focus?: Focus
    live?: LiveSessions
  }) => {
    const all = load.cards === undefined ? cards : load.cards
    let h = header(shell('kanban'), load)
    h = fill(h, 'updated', all ? 'Updated today 11:18' : '')
    let board: string
    if (all === null) {
      board = load.error
        ? `<div class="board-message">${v.errorHtml(load.error, 'retry')}</div>`
        : v.skeletonHtml('columns')
    } else {
      const columns = (['pending', 'progress', 'review', 'blocked', 'done'] as const)
        .map((s) =>
          v.columnHtml(
            all,
            s,
            scoped(all, load).filter((c) => (c.id === asking ? s === 'done' : c.status === s)),
            {
              ...opts,
              live: liveOn,
              openId: open || null,
              askingId: asking || null,
              collapsed: folded.includes(s),
            },
          ),
        )
        .join('')
      board = `<div class="columns">${columns}</div>`
    }
    h = fill(h, 'board', board)
    if (detail) {
      h = swap(
        h,
        '\n      hidden\n    >\n      <div class="modal-backdrop"',
        '\n    >\n      <div class="modal-backdrop"',
      )
      h = fill(h, 'detail-alert', load.error ? v.errorHtml(load.error, 'dismiss') : '')
      h = h.replace(
        /(<aside\s+id="detail-view"[^>]*>)(<\/aside>)/,
        (_, open, close) => open + detail + close,
      )
    }
    return finish(h, focus)
  }

  return { sidebar, tab }
}

export function renderPages(cssUrl: string): Page[] {
  const { sidebar, tab } = builders(cssUrl)
  const d = (c: Card, s: Partial<v.DetailState> = {}) =>
    v.detailHtml(all, c, { ...detailBase, ...s })
  const doneCard = (verdict: string | null) =>
    card('web-7', 'done', { title: 'Session cookie flags', verdict })

  const SIDE = { left: 21, top: 136, width: 318 }
  const TABAT = { left: 390, top: 222, width: 500 }
  /** The send menu drawn open under its field, as ui/menu.ts draws it: the list and the footer in a
   * popover at a fixed spot (the field's own position on that page). */
  const menuOpen = (
    html: string,
    sending: NonNullable<v.DetailState['sending']>,
    at: { left: number; top: number; width: number },
    recorded: readonly Session[] = [],
  ) => {
    const groups = v.sendMenuGroups(sending.targets, sending.surface, recorded)
    const footer = v.sendMenuFooter(sending.targets, sending.surface, () => {}, sending.canChat)
    const active = sending.targets.findIndex((t) => t.key === sending.choice)
    const spec = { label: 'Send to', groups, current: sending.choice }
    const list = menuListHtml('send-target', spec, active)
    const pop = `<div class="menu-pop" style="left:${at.left}px;top:${at.top}px;min-width:${at.width}px;max-width:${at.width}px">${list}${footer ? menuFooterHtml(footer) : ''}</div>`
    return swap(html, '</body>', `${pop}</body>`)
  }
  const page = (name: string, width: number, height: number, key: string, html: string): Page => ({
    name,
    width,
    height,
    key,
    html,
  })
  /** A page and the same page in Orca's light theme (`<name>-light`). */
  const themed = (p: Page): Page[] => [
    p,
    { ...p, name: `${p.name}-light`, html: swap(p.html, 'class="dark"', 'class="light"') },
  ]
  /** The sidebar detail of a card with `sessions`, over the live state above. */
  const agentD = (sessions: Session[], s: Partial<v.DetailState> = {}) =>
    v.detailHtml(agentCards, agentDetail(sessions), { ...detailBase, live, ...s })
  const ON = term(3, '2026-12-11 17:20')
  return [
    // The sessions on a card and their live state.
    ...[
      page(
        'agent-list',
        360,
        620,
        'class="m-agent"',
        sidebar({ cards: agentCards, tab: 'active', live }),
      ),
      page('agent-tab', 1500, 800, 'class="m-agent"', tab({ cards: agentCards, live })),
      page(
        'agent-detail-terminal',
        360,
        900,
        'data-action="show-session"',
        sidebar({ detail: agentD([term(6, '2026-12-12 11:01', { via: 'picked-up' })]) }),
      ),
      page(
        'agent-detail-chat',
        360,
        900,
        'class="agent-cur"',
        sidebar({ detail: agentD([chatOf(1, '2026-12-12 10:02')]) }),
      ),
      page(
        'agent-detail-needs-you',
        360,
        900,
        'class="agent-reply"',
        sidebar({ detail: agentD([term(2, '2026-12-12 09:40', { via: 'picked-up' })]) }),
      ),
      page(
        'agent-detail-closed',
        360,
        900,
        'data-action="resume-session"',
        sidebar({ detail: agentD([term(7, '2026-12-09 14:05')]) }),
      ),
      page(
        'agent-detail-history',
        360,
        1000,
        'agent-hist',
        sidebar({
          detail: agentD([...earlier.slice(2), term(10, '2026-12-12 10:30')]),
        }),
      ),
      page(
        'agent-detail-more',
        360,
        1000,
        'data-action="more-sessions"',
        sidebar({ detail: agentD([...earlier, term(10, '2026-12-12 10:30')]) }),
      ),
      page(
        'agent-send-guard',
        360,
        1000,
        'class="send-guard"',
        sidebar({ detail: agentD([ON], { sending: guardSending }) }),
      ),
      page(
        'agent-send-guard-menu',
        360,
        1000,
        'On this card',
        menuOpen(
          sidebar({ detail: agentD([ON], { sending: guardSending }) }),
          guardSending,
          { left: 21, top: 196, width: 318 },
          [ON],
        ),
      ),
      page(
        'agent-send-guard-chat',
        360,
        1000,
        'class="send-guard"',
        sidebar({ detail: agentD([chatOf(1, '2026-12-12 10:02')], { sending: guardSending }) }),
      ),
      page(
        'agent-sent-card-error',
        360,
        900,
        'could not be updated',
        sidebar({
          detail: agentD([], {
            sent: {
              id: 'web-4',
              target: guardTargets[1],
              terminalId: 't3',
              cardError:
                'Sent, but the card could not be updated: kanban: another write held the board for 30s',
            },
          }),
        }),
      ),
      page(
        'agent-tab-detail',
        1500,
        800,
        'class="agent-val"',
        tab({
          cards: agentCards,
          live,
          open: 'web-4',
          detail: v.detailHtml(
            agentCards,
            agentDetail([...earlier.slice(3), term(2, '2026-12-12 09:40')]),
            {
              ...detailBase,
              live,
              surface: 'tab',
            },
          ),
        }),
      ),
    ].flatMap(themed),
    // Sidebar list and search.
    page('sidebar-list', 360, 900, 'class="group', sidebar({})),
    page(
      'sidebar-search-focus',
      360,
      900,
      'id="search"',
      sidebar({ search: true, focus: { id: 'search' } }),
    ),
    page(
      'sidebar-search-typed',
      360,
      900,
      'id="search"',
      sidebar({ query: 'sign', focus: { id: 'search', value: 'sign' } }),
    ),
    page(
      'sidebar-error',
      360,
      900,
      'class="error"',
      sidebar({ error: 'Could not move web-5: the board file is locked by another write.' }),
    ),
    page(
      'sidebar-error-retry',
      360,
      500,
      'class="error"',
      sidebar({
        cards: null,
        error: 'Could not read the board: kanban exited with 1.',
        tab: 'all',
      }),
    ),
    page('sidebar-loading', 360, 600, 'aria-busy="true"', sidebar({ cards: null, loading: true })),
    page(
      'sidebar-empty-next',
      360,
      600,
      'class="empty"',
      sidebar({ cards: cards.filter((c) => c.status === 'done') }),
    ),
    page('sidebar-empty-all', 360, 600, 'empty-ask', sidebar({ cards: [], tab: 'all' })),
    page(
      'sidebar-empty-search',
      360,
      600,
      'class="empty"',
      sidebar({ query: 'zzz', focus: { id: 'search', value: 'zzz' } }),
    ),
    page('sidebar-no-board', 360, 600, 'class="empty', sidebar({ board: false })),
    // Sidebar detail.
    page('detail-composer-rest', 360, 1300, 'class="detail', sidebar({ detail: d(detailCard) })),
    page(
      'detail-composer-focus',
      360,
      1300,
      'id="note-draft"',
      sidebar({ detail: d(detailCard), focus: { id: 'note-draft' } }),
    ),
    page(
      'detail-composer-typed',
      360,
      1300,
      'The form saves now.',
      sidebar({
        detail: d(detailCard, { noteDraft: 'The form saves now.' }),
        focus: { id: 'note-draft' },
      }),
    ),
    page(
      'detail-close-focus',
      360,
      1400,
      'class="close-box',
      sidebar({
        detail: d(detailCard, { closing: true }),
        focus: { id: 'verdict-draft', scroll: true },
      }),
    ),
    page(
      'detail-close-typed',
      360,
      1400,
      'Changed the name and reloaded',
      sidebar({
        detail: d(detailCard, {
          closing: true,
          verdictDraft: 'Changed the name and reloaded: it shows.',
        }),
        focus: { id: 'verdict-draft', scroll: true },
      }),
    ),
    page(
      'detail-send',
      360,
      1500,
      'class="send-box"',
      sidebar({ detail: d(detailCard, { sending }) }),
    ),
    page(
      'detail-send-focus',
      360,
      1500,
      'id="send-target"',
      sidebar({ detail: d(detailCard, { sending }), focus: { id: 'send-target' } }),
    ),
    page(
      'detail-send-new-chat',
      360,
      700,
      'title="Opens in Chat"',
      sidebar({ detail: d(detailCard, { sending: newAgent }) }),
    ),
    page(
      'detail-send-new-terminal',
      360,
      700,
      'title="Opens in Terminal"',
      sidebar({ detail: d(detailCard, { sending: { ...newAgent, surface: 'terminal' } }) }),
    ),
    page(
      'detail-send-menu-chat',
      360,
      700,
      'class="menu-foot"',
      menuOpen(sidebar({ detail: d(detailCard, { sending: newAgent }) }), newAgent, SIDE),
    ),
    page(
      'detail-send-menu-terminal',
      360,
      700,
      'class="menu-foot"',
      menuOpen(
        sidebar({ detail: d(detailCard, { sending: { ...newAgent, surface: 'terminal' } }) }),
        { ...newAgent, surface: 'terminal' },
        SIDE,
      ),
    ),
    page(
      'detail-send-menu-no-chat',
      360,
      700,
      'class="menu-foot"',
      menuOpen(
        sidebar({
          detail: d(detailCard, { sending: { ...newAgent, surface: 'terminal', canChat: false } }),
        }),
        { ...newAgent, surface: 'terminal', canChat: false },
        SIDE,
      ),
    ),
    page(
      'detail-send-menu-session',
      360,
      700,
      'class="menu-foot"',
      menuOpen(sidebar({ detail: d(detailCard, { sending }) }), sending, SIDE),
    ),
    page(
      'detail-sent-new-chat',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: { surface: 'chat', why: null, delivery: 'delivered', warning: null },
          },
        }),
      }),
    ),
    page(
      'detail-sent-new-fallback',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: {
              surface: 'terminal',
              why: 'Claude cannot open as a chat on this host',
              delivery: 'unconfirmed',
              warning: null,
            },
          },
        }),
      }),
    ),
    page(
      'detail-sent-new-terminal',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: 't1',
            started: { surface: 'terminal', why: null, delivery: 'pending', warning: null },
          },
        }),
      }),
    ),
    page(
      'detail-sent-new-warning',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: {
              surface: 'chat',
              why: null,
              delivery: 'delivered',
              warning: 'Setup scripts are still running.',
            },
          },
        }),
      }),
    ),
    page(
      'detail-sent-new-unconfirmed',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: { surface: 'chat', why: null, delivery: 'unconfirmed', warning: null },
          },
        }),
      }),
    ),
    page(
      'detail-sent-new-not-delivered',
      360,
      1300,
      'class="sent',
      sidebar({
        detail: d(detailCard, {
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: {
              surface: 'chat',
              why: null,
              delivery: 'not-delivered',
              warning: 'The chat closed before it took the prompt.',
            },
          },
        }),
      }),
    ),
    page(
      'detail-sent',
      360,
      1300,
      'class="sent"',
      sidebar({
        detail: d(detailCard, { sent: { id: 'web-4', target: targets[0], terminalId: 't1' } }),
      }),
    ),
    page(
      'detail-find',
      360,
      1300,
      'id="find-input"',
      sidebar({
        detail: d(findCard, { find: { query: 'settings' } }),
        focus: { id: 'find-input', find: 'settings', findAt: 2 },
      }),
    ),
    page(
      'detail-find-spanning',
      360,
      1300,
      'id="find-input"',
      sidebar({
        detail: d(findCard, { find: { query: 'settings form' } }),
        focus: { id: 'find-input', find: 'settings form', findAt: 1 },
      }),
    ),
    page(
      'detail-find-code',
      360,
      900,
      'id="find-input"',
      sidebar({
        detail: d(codeCard, { find: { query: 'retries' } }),
        focus: { id: 'find-input', find: 'retries', findAt: 0 },
      }),
    ),
    page(
      'detail-find-none',
      360,
      900,
      'id="find-input"',
      sidebar({
        detail: d(findCard, { find: { query: 'zzz' } }),
        focus: { id: 'find-input', find: 'zzz' },
      }),
    ),
    page(
      'detail-done-verdict',
      360,
      900,
      'class="verdict"',
      sidebar({ detail: d(doneCard(verdictText)) }),
    ),
    page(
      'detail-done-no-verdict',
      360,
      900,
      'class="detail',
      sidebar({ detail: d(doneCard(null)) }),
    ),
    // Description.
    page('desc-section', 360, 900, 'Description</h3>', sidebar({ detail: d(descCard) })),
    page(
      'desc-section-long',
      360,
      900,
      'is-folded',
      sidebar({ detail: d(descLongCard, { descLong: true }) }),
    ),
    page(
      'desc-section-long-open',
      360,
      1100,
      'Show less',
      sidebar({ detail: d(descLongCard, { descLong: true, descOpen: true }) }),
    ),
    page('desc-none', 360, 900, 'class="detail', sidebar({ detail: d(noDescCard) })),
    // Kanban tab.
    page('tab-board', 1280, 800, 'class="columns"', tab({})),
    page('tab-folded', 1280, 800, 'class="columns"', tab({ folded: ['review', 'done'] })),
    page(
      'tab-ask-focus',
      1280,
      800,
      'is-asking',
      tab({ asking: 'web-5', focus: { id: 'drop-verdict' } }),
    ),
    page(
      'tab-ask-typed',
      1280,
      800,
      'is-asking',
      tab({ asking: 'web-5', focus: { id: 'drop-verdict', value: 'Uploaded a photo: it shows.' } }),
    ),
    page(
      'tab-detail-focus',
      1280,
      1000,
      'class="detail',
      tab({
        open: 'web-4',
        detail: d(detailCard, { surface: 'tab' }),
        focus: { id: 'note-draft' },
      }),
    ),
    page(
      'tab-detail-find',
      1280,
      1000,
      'id="find-input"',
      tab({
        open: 'web-4',
        detail: d(findCard, { surface: 'tab', find: { query: 'settings' } }),
        focus: { id: 'find-input', find: 'settings', findAt: 0 },
      }),
    ),
    page(
      'tab-detail-send-new-chat',
      1280,
      800,
      'title="Opens in Chat"',
      tab({ open: 'web-4', detail: d(detailCard, { surface: 'tab', sending: newAgent }) }),
    ),
    page(
      'tab-detail-send-new-terminal',
      1280,
      800,
      'title="Opens in Terminal"',
      tab({
        open: 'web-4',
        detail: d(detailCard, { surface: 'tab', sending: { ...newAgent, surface: 'terminal' } }),
      }),
    ),
    page(
      'tab-detail-send-menu-chat',
      1280,
      800,
      'class="menu-foot"',
      menuOpen(
        tab({ open: 'web-4', detail: d(detailCard, { surface: 'tab', sending: newAgent }) }),
        newAgent,
        TABAT,
      ),
    ),
    page(
      'tab-detail-send-menu-terminal',
      1280,
      800,
      'class="menu-foot"',
      menuOpen(
        tab({
          open: 'web-4',
          detail: d(detailCard, { surface: 'tab', sending: { ...newAgent, surface: 'terminal' } }),
        }),
        { ...newAgent, surface: 'terminal' },
        TABAT,
      ),
    ),
    page(
      'tab-detail-sent-new-chat',
      1280,
      800,
      'class="sent"',
      tab({
        open: 'web-4',
        detail: d(detailCard, {
          surface: 'tab',
          sent: {
            id: 'web-4',
            target: targets[1],
            terminalId: null,
            started: { surface: 'chat', why: null, delivery: 'delivered', warning: null },
          },
        }),
      }),
    ),
    page(
      'tab-detail-close-box',
      1280,
      800,
      'class="close-box"',
      tab({
        open: 'web-4',
        detail: d(detailCard, {
          surface: 'tab',
          closing: true,
          verdictDraft: 'Checked on a phone.',
        }),
        focus: { id: 'verdict-draft' },
      }),
    ),
    page(
      'tab-detail-error',
      1280,
      800,
      'Could not add the note',
      tab({
        open: 'web-4',
        detail: d(detailCard, { surface: 'tab' }),
        error: 'Could not add the note: kanban: another write held the board for 30s',
      }),
    ),
    page(
      'tab-detail-long-desc',
      1280,
      640,
      'Show less',
      tab({
        open: 'web-4',
        detail: d(
          { ...descLongCard, description: `${descLong}\n\n${descLong}` },
          { surface: 'tab', descLong: true, descOpen: true },
        ),
      }),
    ),
    page(
      'tab-detail-scrolled',
      1280,
      640,
      'Show less',
      tab({
        open: 'web-4',
        detail: d(
          { ...descLongCard, description: `${descLong}\n\n${descLong}` },
          { surface: 'tab', descLong: true, descOpen: true },
        ),
        focus: { id: 'detail-view', bodyScroll: 260 },
      }),
    ),
    page(
      'tab-detail-short',
      1280,
      400,
      'id="find-input"',
      tab({
        open: 'web-4',
        detail: d(findCard, { surface: 'tab', find: { query: 'settings' }, sending: newAgent }),
        focus: { id: 'detail-view' },
      }),
    ),
    page(
      'tab-detail-short-scrolled',
      1280,
      400,
      'id="find-input"',
      tab({
        open: 'web-4',
        detail: d(findCard, { surface: 'tab', find: { query: 'settings' }, sending: newAgent }),
        focus: { id: 'detail-view', bodyScroll: 200 },
      }),
    ),
    page(
      'tab-detail-done',
      1280,
      800,
      'class="detail',
      tab({
        open: 'web-8',
        detail: d(card('web-8', 'done', { title: 'Remove the old login form' }), {
          surface: 'tab',
        }),
      }),
    ),
    page('tab-loading', 1280, 500, 'aria-busy="true"', tab({ cards: null, loading: true })),
    page(
      'tab-error',
      1280,
      500,
      'class="error"',
      tab({ cards: null, error: 'Could not read the board: kanban exited with 1.' }),
    ),
  ].flatMap((p) => (p.name.startsWith('tab-detail') ? themed(p) : [p]))
}
