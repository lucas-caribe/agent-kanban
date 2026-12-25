// Every state of the plugin's pages, built as static HTML from the real render functions in
// ui/view.ts and the real shells in ui/*.html. `npm run preview` photographs them; the test
// renders them without a browser, so a markup change the fixtures no longer match fails CI.
import { readFileSync } from 'node:fs'
import {
  DEFAULT_SORT,
  NO_FILTERS,
  STATUSES,
  TABS,
  filterCards,
  filtersInForce,
  isFiltering,
  matches,
  phaseSteps,
  sortCards,
  sortInForce,
  ticketChoices,
  whoChoices,
  type Card,
  type CardSize,
  type Filters,
  type Phase,
  type PhaseChoice,
  type Sort,
  type Status,
  type Tab,
} from '../../ui/model'
import type { AgentsState, LiveSessions, Session, SessionLive, Started } from '../../src/protocol'
import { itemsOf, menuFooterHtml, menuListHtml, menuNoteHtml, startIndex } from '../../ui/menu'
import * as v from '../../ui/view'
import type { ImageState } from '../../ui/images'

export type Page = {
  name: string
  width: number
  height: number
  /** A string the page's markup must contain: the element the state exists to show. */
  key: string
  html: string
  /** Pixels the page is scrolled down when shot (the sidebar's list under its header). */
  scroll?: number
  /** The element the pointer rests on when shot (a selector). */
  hover?: string
}

const ui = (file: string) => readFileSync(new URL(`../../ui/${file}`, import.meta.url), 'utf8')

// Orca's theme variables. Orca passes these to a plugin's frames; the stand-in values are the
// `:root` (light) and `.dark` blocks of Orca's renderer stylesheet (--background, --foreground,
// --muted-foreground, --border, --ring, --primary, --primary-foreground). Compare them with
// those blocks when Orca's theme changes. The CSS fallbacks (--fb-*) apply only outside Orca.
const THEME =
  '<style>html.dark{--orca-background:#0a0a0a;--orca-foreground:#f0f0f0;--orca-muted-foreground:#acacac;--orca-border:#ffffff12;--orca-ring:#737373;--orca-primary:#e5e5e5;--orca-primary-foreground:#171717}html.light{--orca-background:#fff;--orca-foreground:#0a0a0a;--orca-muted-foreground:#696969;--orca-border:#e5e5e5;--orca-ring:#a1a1a1;--orca-primary:#171717;--orca-primary-foreground:#fafafa}</style>'

/** Both skills folders, each holding an edited copy of the skill. */
const BOTH_SKILLS = ['~/.claude/skills', '~/.agents/skills']
/** A copy of the skill in a folder Agent Kanban leaves alone, as the worker names it. */
const STRANDED =
  'The skill in ~/.claude/skills/agent-kanban is still read by Claude Code, but Agent Kanban cannot update or remove it: ~/.claude/skills is outside your home folder. Delete that folder to remove it.'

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
  'Checked the `Set-Cookie` header in the browser:\n\n- `Secure` and `HttpOnly` are set\n- `SameSite=Lax` holds after a reload'
// One card for each shape of ref: a ticket URL (web-4, the open card of most detail states), a
// GitHub ref and a GitHub URL, another URL, a ticket key, and older refs that name a file.
const REF = {
  ticketUrl: 'https://acme.atlassian.net/browse/CAMP-2313',
  github: 'acme/web-app#56',
  githubUrl: 'https://github.com/acme/web-app/pull/481/files',
  url: 'https://sentry.io/organizations/acme/issues/48213/?project=4&query=is%3Aunresolved',
  key: 'CAMP-2290',
  file: 'docs/auth.md',
  oldFile: 'docs/login-form.md',
}
const cards = [
  card('web-1', 'progress', { title: 'Sign-in page', ref: REF.file, model: 'you' }),
  card('web-2', 'review', {
    title: 'Password reset email',
    ref: REF.github,
    deps: ['web-1'],
    model: 'main',
  }),
  card('web-3', 'blocked', {
    title: 'Rate limit the login endpoint',
    ref: REF.githubUrl,
    deps: ['web-1', 'web-2'],
  }),
  card('web-4', 'pending', {
    title: 'Settings page with a long title that wraps onto a second line and then some more',
    ref: REF.ticketUrl,
  }),
  card('web-5', 'pending', { title: 'Profile avatar upload', ref: REF.url }),
  card('web-6', 'pending', { title: 'Audit log export', model: null, repo: null }),
  card('web-7', 'done', { title: 'Session cookie flags', ref: REF.key, verdict: verdictText }),
  card('web-8', 'done', { title: 'Remove the old login form', ref: REF.oldFile }),
]
// The board with sizes on: every card sized but web-6, so one card shows none.
const SIZE_OF: Record<string, CardSize> = {
  'web-1': 'M',
  'web-2': 'S',
  'web-3': 'L',
  'web-4': 'XL',
  'web-5': 'XS',
  'web-7': 'S',
  'web-8': 'XS',
}
const sizedCards = cards.map((c) => ({ ...c, size: SIZE_OF[c.id] ?? null }))
// The sized board with more models, for the Who filter: you, main, opus, haiku, sonnet and none.
const MODEL_OF: Record<string, string> = { 'web-3': 'opus', 'web-5': 'haiku' }
const whoCards = sizedCards.map((c) => (MODEL_OF[c.id] ? { ...c, model: MODEL_OF[c.id] } : c))
// The sized board with tickets on several cards, for the Ticket filter: CAMP-2313 (as a URL and as a
// key) on web-4, web-1, web-2 and the done web-8, CAMP-2290 on two cards, and enough others on one card
// each to fold two of them.
const TICKET_REFS: Record<string, string> = {
  'web-1': 'CAMP-2313',
  'web-2': 'CAMP-2313',
  'web-8': 'CAMP-2313',
  'web-5': REF.key,
}
const ticketCards = [
  ...whoCards.map((c) => (TICKET_REFS[c.id] ? { ...c, ref: TICKET_REFS[c.id] } : c)),
  ...[REF.key, REF.url, 'CAMP-2301', 'CAMP-2304', 'CAMP-2318', 'CAMP-2322'].map((ref, i) =>
    card(`web-${i + 20}`, 'pending', { title: `Follow-up ${i + 1}`, ref, size: 'S' }),
  ),
]
// The board with an archived card, for the Archived column and the All tab.
const withArchived = [
  ...cards,
  card('web-10', 'archived', { title: 'Magic link sign-in', ref: REF.key }),
]
// The board in two phases: the done cards and the sign-in page in the first, the rest in the second.
const phaseList = [
  { n: 1, name: 'Sign-in' },
  { n: 2, name: 'Account settings' },
]
const phasedCards = cards.map((c) => ({
  ...c,
  phase: c.status === 'done' || c.id === 'web-1' ? 1 : 2,
}))
// A card whose dep and parent sit in the archive, not loaded: the detail names them from linkCards.
const archivedDepsCard = card('web-4', 'pending', {
  title: 'Settings page',
  ref: REF.ticketUrl,
  deps: ['web-11'],
  parent: 'web-12',
  unmet: [],
  linkCards: [
    { id: 'web-11', title: 'Session store', status: 'done' },
    { id: 'web-12', title: 'Account area', status: 'archived' },
  ],
})
// A board long enough to scroll in the sidebar, for the header stuck over the list.
const longCards = Array.from({ length: 30 }, (_, i) =>
  card(`web-${i + 20}`, (['progress', 'pending', 'review', 'done'] as const)[i % 4], {
    title: `Card ${i + 20} with a title long enough to run to a second line`,
  }),
)
const detailCard = card('web-4', 'pending', {
  title: 'Settings page',
  ref: REF.ticketUrl,
  deps: ['web-1', 'web-9'],
  check:
    'Open **/settings**, change the name, reload: the new name shows.\n\n- Works signed out too\n- `npm test` passes',
  notes: [
    { at: '2026-12-09 16:02', text: 'Picked up from the plan.' },
    { at: '2026-12-10 11:18', text: 'Started on the form; the API call is next.' },
  ],
})
const descTitle = 'Stale PR label on build alerts'
const descShort =
  'Build alerts for `master` say *PR: Release master to production* because the PR lookup takes the first PR for the branch, merged or not.\n\n- Lookup: `getPrForBranch` queries by source branch with no state filter\n- Fix: add `state = OPEN`, or skip the lookup when `CHANGE_ID` is unset\n- Then `master` falls back to *Branch: master*'
const descLong =
  'Build alerts for `master` say *PR: Release master to production* because the PR lookup takes the first PR for the branch, merged or not. Anyone reading the alert thinks a release is still waiting, so the channel keeps asking who forgot to ship it.\n\nThe lookup lives in the shared build library and is called from the alert step on every build, including builds that have no pull request at all (branch builds on `master`, nightly runs).\n\n- Lookup: `getPrForBranch` queries by source branch with no state filter\n- Fix: add `state = OPEN`, or skip the lookup when `CHANGE_ID` is unset\n- Then `master` falls back to *Branch: master*\n- Keep the alert text for real pull requests as it is\n\nThe query after the fix:\n\n```\nGET /pullrequests?q=source.branch.name="master"&state=OPEN\n```'
const descCard: Card = { ...detailCard, title: descTitle, ref: REF.github, description: descShort }
const descLongCard: Card = {
  ...detailCard,
  title: descTitle,
  ref: REF.githubUrl,
  description: descLong,
}
const noDescCard: Card = { ...detailCard, title: descTitle, ref: REF.url }
const all = [...cards.filter((c) => c.id !== 'web-4'), detailCard]
const findCard: Card = {
  ...detailCard,
  notes: [
    { at: '2026-12-08 09:40', text: 'Read how the old `settings` form validates names.' },
    { at: '2026-12-09 16:02', text: 'Picked up from the plan.' },
    { at: '2026-12-10 11:18', text: 'The **settings** form saves; the Settings API call is next.' },
  ],
}

// A card as agents fill one in: a short description, a check with a list, and notes (oldest first,
// as the CLI stores them) that open with a result and go on with a list, code or a long paragraph.
const sectionsCard: Card = {
  ...detailCard,
  deps: ['web-1'],
  description:
    'A page where a person changes their display name and email, in place of the old account form.\n\n- Saves with `PATCH /api/me`\n- Errors show under the field they belong to',
  check:
    'Open **/settings**, change the name, reload: the new name shows.\n\n- Signed out, `/settings` sends you to sign in first\n- `npm test` passes',
  notes: [
    {
      at: '2026-12-08 09:40',
      text: 'Picked up from the plan. The old form validates names in `validateName` (`ui/forms.ts`); the page reuses it.',
    },
    {
      at: '2026-12-09 16:02',
      text: 'The form renders and validates.\n\n- Name: 1 to 80 characters, trimmed\n- Email: checked by the browser, then by the API\n- Each error sits under its field',
    },
    {
      at: '2026-12-10 11:18',
      text: 'Saving works against the dev API. `PATCH /api/me` answers 200 with the updated user, and the header picks up the new name without a reload, since the user store listens for the event the profile page already sends. An email change answers 202 with the address pending, and the form shows that address under the field until the person confirms it from the email.',
    },
    {
      at: '2026-12-11 14:05',
      text: 'Email changes confirm end to end.\n\n- `npm test` passes, with 4 new tests\n- Signed out, `/settings` redirects to `/login?next=/settings`',
    },
  ],
}

const codeCard: Card = {
  ...detailCard,
  notes: [
    {
      at: '2026-12-10 11:18',
      text: 'Run it with:\n\n```\nnpm run test -- --reporter=spec --timeout=30000 --bail --retries=3 ui/tests/find.test.ts\n```',
    },
  ],
}

/** A drawn screenshot, as wide and high as given. */
const shot = (w: number, h: number) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" font-family="sans-serif"><rect width="100%" height="100%" fill="#f4f5f7"/><rect width="100%" height="56" fill="#2d3a5e"/><text x="24" y="36" font-size="20" fill="#fff">Settings</text><rect x="24" y="88" width="320" height="44" rx="6" fill="#fff" stroke="#8a90a0"/><text x="40" y="116" font-size="16" fill="#22242a">Ada Lovelace</text><rect x="24" y="152" width="96" height="40" rx="6" fill="#2e8a55"/><text x="52" y="178" font-size="16" fill="#fff">Save</text></svg>`)}`
// Notes with images: one alone, then three, of which one still loads and one is missing.
const imageCard: Card = {
  ...detailCard,
  notes: [
    {
      at: '2026-12-10 11:18',
      text: 'The form at three widths.',
      images: ['a.png', 'loading.png', 'missing.png'],
    },
    { at: '2026-12-11 14:05', text: 'The new name shows after a reload.', images: ['b.png'] },
  ],
}
const IMAGE_STATES: Record<string, ImageState> = {
  'a.png': { state: 'ready', url: shot(420, 300) },
  'b.png': { state: 'ready', url: shot(1600, 1000) },
  'missing.png': { state: 'failed' },
}
const image = (path: string) => IMAGE_STATES[path]

export const detailBase: v.DetailState = {
  busy: false,
  pending: null,
  noteDraft: '',
  mod: 'Ctrl',
  surface: 'sidebar',
  statuses: ['pending', 'progress', 'review', 'blocked', 'done', 'archived'],
  canSend: true,
}
export type Sending = NonNullable<v.SendDialog['sending']>
/** The send dialog's state, before a step sets its own. */
export const sendBase: v.SendDialog = { sending: null, sent: null, mod: 'Ctrl', error: '' }
const targets = [
  {
    kind: 'chat',
    key: 'c1',
    sessionId: 'c1',
    state: 'idle',
    workspaceId: 'w',
    workspace: 'web',
    label: 'Claude chat',
  },
  {
    kind: 'new',
    key: 'n',
    agent: 'claude',
    agentName: 'Claude',
    workspaceId: 'w',
    workspace: 'web',
    label: 'New Claude agent',
  },
] as const
/** The dialog as it opens: New agent picked. */
const sending: Sending = {
  id: 'web-4',
  loading: false,
  pending: false,
  prompt: 'Board card web-4: Settings page. Run `kanban show web-4` and work on it.',
  targets: [...targets],
  choice: 'n',
  surface: 'chat',
  canChat: true,
  terminalsRunning: false,
  extra: '',
}
/** An idle chat, picked from the menu. */
const chatPicked: Sending = { ...sending, choice: 'c1' }
/** The preview of a workspace that also has terminal agents running: the menu ends with a note. */
const noted: Sending = { ...sending, terminalsRunning: true }
/** A new agent of each agent Orca has installed, the one picked last (Codex) chosen. */
const fresh = (agent: string, agentName: string, label: string) =>
  ({ ...targets[1], key: `n-${agent}`, agent, agentName, label }) as const
const manyAgents: Sending = {
  ...sending,
  targets: [
    targets[0],
    targets[1],
    fresh('claude-agent-teams', 'Claude Agent Teams', 'New Claude Agent Teams'),
    fresh('codex', 'Codex', 'New Codex agent'),
    fresh('gemini', 'Gemini', 'New Gemini agent'),
  ],
  choice: 'n-codex',
}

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
  'terminal:t2#r2': {
    state: 'needs-you',
    since: ago(6),
    title:
      'The password reset email never arrives for people who sign in with SSO, and the link in it expires too soon',
  },
  'terminal:t3#r3': {
    state: 'idle',
    since: ago(12),
    title: 'Rate limit `/login` and **lock** the account after 5 failed tries',
  },
  'terminal:t6#r6': { state: 'working', since: ago(1), title: '**Export** the audit log as `csv`' },
  'chat:c9': { state: 'idle', since: ago(120), title: 'Invite flow' },
  'terminal:t7#r7': { state: 'closed' },
  'terminal:t10#r10': {
    state: 'working',
    since: ago(4),
    title: 'Settings page: save the display name and show it again after a reload',
  },
  'terminal:t11#r11': {
    state: 'idle',
    since: ago(30),
    title: 'Review the **rate limiter** PR `#481`',
  },
  'chat:c12': { state: 'closed' },
  'terminal:t13#r13': { state: 'closed' },
  'terminal:t14': { state: 'closed' },
  'terminal:t15#r15': { state: 'closed' },
  'terminal:t6#r16': { state: 'closed' },
  'chat:c17#r17': { state: 'closed' },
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
    sessions: [term(3, '2026-12-11 17:20'), chatOf(1, '2026-12-12 10:02')],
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
// The fullest cards, in the all-projects view with sizes on: each line holds all it can, with long
// refs, repos and ids, and next to them a card with only a size and one with nothing. Two show a
// deps chip: api-128's deps are not on the board (red), web-43's one dep is in review (purple).
const fullCards: Card[] = [
  card('api-128', 'progress', {
    project: 'api',
    title: 'Fix the crash when a session expires mid-request and the retry loop restarts',
    ref: REF.url,
    sessions: [term(2, '2026-12-12 09:40')],
    deps: ['api-90', 'api-91', 'api-97'],
    repo: 'baseapp-compose-template',
    size: 'XL',
  }),
  card('web-42', 'blocked', {
    title: 'Rate limit the login endpoint',
    ref: REF.githubUrl,
    model: 'opus',
    sessions: [chatOf(1, '2026-12-12 10:02')],
    deps: ['web-1', 'web-7'],
    repo: 'tct-webapp-nextjs',
    size: 'L',
  }),
  card('web-43', 'pending', {
    title: 'Review the onboarding copy with design',
    ref: REF.ticketUrl,
    model: 'you',
    deps: ['api-3'],
    repo: 'camp-worker-app-react',
    size: 'M',
  }),
  card('api-3', 'review', {
    project: 'api',
    title: 'Share the card renderer',
    model: 'opus',
    repo: 'api-server,web-app',
    size: 'S',
  }),
  card('web-44', 'pending', {
    title: 'A long title that wraps onto a second line with nothing under it',
    model: null,
    repo: null,
    size: 'XS',
  }),
  card('web-6', 'pending', { title: 'Audit log export', model: null, repo: null }),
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
    key: 'c1',
    sessionId: 'c1',
    state: 'working',
    workspaceId: 'w',
    workspace: 'web-app',
    label: 'Claude chat',
  },
  {
    kind: 'chat',
    key: 'c-other',
    sessionId: 'c-other',
    state: 'idle',
    workspaceId: 'w',
    workspace: 'web-app',
    label: 'Other chat',
  },
  {
    kind: 'new',
    key: 'n',
    agent: 'claude',
    agentName: 'Claude',
    workspaceId: 'w',
    workspace: 'web-app',
    label: 'New Claude agent',
  },
] as const
/** The preview as the store orders it: the card's own session first, New agent picked. */
const guardSending: Sending = {
  ...sending,
  targets: [...guardTargets],
  choice: 'n',
}

const boardInfo = { name: 'web-app', file: '/demo/web-app/.agent-kanban/board.json' }
const agents = { on: true, problem: null, asked: true }
/** The first run: nothing chosen yet. */
const unasked = { on: false, problem: null, asked: false }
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
const FOCUS_SCRIPT = `<script>addEventListener('load',()=>{const d=document.body.dataset;const mp=document.querySelector('.menu-pop'),mt=document.querySelector('[data-menu][aria-expanded="true"]'),ov=mp&&mp.dataset.over?document.querySelector(mp.dataset.over):null;if(mp&&(mt||ov)){const o=ov&&ov.getBoundingClientRect(),dx=Number(mp.dataset.dx||0),y=o&&o.top+o.height/2,x=o&&(dx<0?o.right+dx:o.left+dx),r=mt?mt.getBoundingClientRect():{left:x,top:y,bottom:y,width:0},W=document.documentElement.clientWidth,w=Math.min(Math.max(Math.ceil(mp.getBoundingClientRect().width),r.width),W-16),h=mp.offsetHeight,H=innerHeight,up=h>H-r.bottom-12&&r.top>H-r.bottom;Object.assign(mp.style,{left:Math.min(Math.max(8,r.left),W-8-w)+'px',top:(up?Math.max(8,r.top-4-h):r.bottom+4)+'px',minWidth:Math.min(r.width,w)+'px',maxWidth:w+'px'})}const sb=document.querySelector('.d-body');if(d.bodyScroll!==undefined&&sb)sb.scrollTop=Number(d.bodyScroll);if(d.find!==undefined){const q=d.find.toLowerCase(),r=[];for(const p of document.querySelectorAll('.d-title,.d-desc-body,.d-check,.verdict-text,.note-text')){const w=document.createTreeWalker(p,NodeFilter.SHOW_TEXT),gs=new Map;for(let n=w.nextNode();n;n=w.nextNode()){let b=n.parentElement.closest('p,li,td,th,h1,h2,h3,h4,h5,h6,pre,blockquote');if(!b||!p.contains(b))b=p;gs.set(b,[...(gs.get(b)||[]),n])}for(const ns of gs.values()){const t=ns.map(n=>n.data).join('').toLowerCase();for(let i=q?t.indexOf(q):-1;i>=0;i=t.indexOf(q,i+q.length)){let o=0,g=document.createRange();for(const n of ns){const l=n.data.length;if(i>=o&&i<o+l)g.setStart(n,i-o);if(i+q.length>o&&i+q.length<=o+l){g.setEnd(n,i+q.length-o);break}o+=l}r.push(g)}}}const k=Math.min(Number(d.findAt||0),Math.max(r.length-1,0));if(r.length){CSS.highlights.set('find-match',new Highlight(...r));CSS.highlights.set('find-current',new Highlight(r[k]))}for(let e=r.length?r[k].startContainer.parentElement:null;e;e=e.parentElement)if(e.scrollWidth>e.clientWidth&&/auto|scroll/.test(getComputedStyle(e).overflowX)){const a=r[k].getBoundingClientRect();e.scrollLeft+=a.right-e.getBoundingClientRect().right+8}document.getElementById('find-count').textContent=r.length?k+1+' of '+r.length:'No matches'}if(!d.focus)return;const e=document.getElementById(d.focus);if(d.value!==undefined)e.value=d.value;e.focus();e.setSelectionRange?.(e.value.length,e.value.length);if(d.scroll!==undefined)scrollTo(0,document.body.scrollHeight)})</script>`

/** Marks the field to focus on the body (HTML-escaped) and adds the script. */
function finish(html: string, f?: Focus): string {
  const attrs = f
    ? ` data-focus="${v.esc(f.id)}"${f.value !== undefined ? ` data-value="${v.esc(f.value)}"` : ''}${f.scroll ? ' data-scroll' : ''}${f.bodyScroll !== undefined ? ` data-body-scroll="${f.bodyScroll}"` : ''}${f.find !== undefined ? ` data-find="${v.esc(f.find)}" data-find-at="${f.findAt ?? 0}"` : ''}`
    : ''
  const body = /<body class="[^"]*"/.exec(html)
  if (!body) throw new Error('the page has no body')
  return swap(html, body[0], body[0] + attrs).replace('</body>', () => `${FOCUS_SCRIPT}</body>`)
}

/** Opens the page's dialog with `inner` in its box, as ui/app.ts draws it: what lies under the
 * dialog (the sidebar's app, the tab's card modal) is inert. */
function withDialog(html: string, inner: string): string {
  let h = swap(
    html,
    '\n      hidden\n    >\n      <div class="dialog-backdrop"',
    '\n    >\n      <div class="dialog-backdrop"',
  )
  h = h.includes('id="detail-modal"')
    ? swap(h, 'id="detail-modal"', 'id="detail-modal" inert')
    : swap(h, '<main class="app">', '<main class="app" inert>')
  return fill(h, 'dialog-box', inner)
}

/** Opens an image over the page, as ui/app.ts and ui/zoom.ts draw it: fitted at `level` percent, or
 * zoomed to `zoomed`, the image's width in pixels. */
function withImage(html: string, url: string, level: number, zoomed?: number, of = 3): string {
  let h = html.includes('id="detail-modal"')
    ? swap(html, 'id="detail-modal"', 'id="detail-modal" inert')
    : swap(html, '<main class="app">', '<main class="app" inert>')
  const layer = /(id="image-view"[^>]*?)\s+hidden\s*>/.exec(h)
  if (!layer) throw new Error('the page has no hidden #image-view')
  let inner = swap(
    v.imageViewHtml('web-4', url, { at: 1, of }),
    'title="Fit to window (0)">',
    `title="Fit to window (0)">${level}%`,
  )
  let open = layer[1]!
  if (zoomed) {
    inner = swap(inner, 'draggable="false"', `draggable="false" style="width:${zoomed}px"`)
    open = swap(open, 'class="image-view"', 'class="image-view is-zoomed can-drag"')
  } else inner = swap(inner, 'data-action="zoom-out"', 'data-action="zoom-out" disabled')
  h = swap(h, layer[0], `${open}>${inner}`)
  return h
}

/** The sidebar detail's size menu drawn open on `current`, as ui/menu.ts draws it: the popover at the
 * end of the body, which the page's script places under the Size button. */
export function sizeMenuOpen(html: string, current: CardSize | ''): string {
  const groups = v.sizeMenuGroups()
  const active = groups.flatMap((g) => g.items).findIndex((it) => it.value === current)
  const list = menuListHtml('size', { label: 'Size', groups, current }, active)
  const open = swap(
    html,
    'data-menu="size" aria-haspopup="listbox" aria-expanded="false"',
    'data-menu="size" aria-haspopup="listbox" aria-expanded="true"',
  )
  return swap(open, '</body>', `<div class="menu-pop">${list}</div></body>`)
}

/** A card's right-click menu drawn open, as ui/menu.ts draws it for an element: the popover at the end
 * of the body, which the page's script places at a point over the card `over` (a selector), `dx`
 * pixels from its left edge, or from its right edge when negative, with the room a pointer leaves. */
export function cardMenuOpen(
  html: string,
  c: Card,
  o: { over: string; dx: number; sizes: boolean },
): string {
  const groups = v.cardMenuGroups(c, detailBase.statuses, true)
  const current = `move:${c.status}`
  const spec = { label: `Actions for ${c.id}`, groups, current }
  const list = menuListHtml(
    'card',
    o.sizes ? { ...spec, describe: 'Left and Right change the size.' } : spec,
    startIndex(itemsOf(groups), current),
  )
  const footer = o.sizes ? menuFooterHtml(v.cardSizeFooter(c, () => {})) : ''
  const at = `data-over="${o.over}" data-dx="${o.dx}"`
  return swap(html, '</body>', `<div class="menu-pop" ${at}>${list}${footer}</div></body>`)
}

/** The tab's header, phases, alert and board, which stay inert under its card modal (ui/app.ts):
 * each opening tag, up to its closing bracket. */
const UNDER_MODAL = [
  '<header class="head"',
  '<div id="chips" class="chips-row"',
  '<div id="phases" class="ph-row"',
  '<div id="error-slot" class="error-slot"',
  '<div id="board-frame" class="board-frame"',
]

/** The page builders the previews and the store images share: a surface drawn from cards. The pages
 * load their stylesheets from `uiUrl`, the URL of the ui folder with its closing slash. */
export function builders(uiUrl: string) {
  const shell = (name: string) =>
    ui(`${name}.html`)
      .replace('<html lang="en">', '<html lang="en" class="dark">')
      .replace(/href="\.\/(\w+\.css)"/g, (_, file: string) => `href="${uiUrl}${file}"`)
      .replace('</head>', () => `${THEME}</head>`)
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
    /** The project picked, `web` unless given; '' is the all-projects view, where each card shows
     * its project tag. */
    project?: string
    /** The phases of the project in view, the current one and the one picked: draws the step row
     * and the phase's bar, and keeps only that phase's cards. */
    phases?: { list: Phase[]; current: number; choice: PhaseChoice }
    /** The archive is still loading: the done and archived lists show their count from the board's
     * summary and wait for their cards. */
    archiveLoading?: boolean
    /** The sort and filters set, and what of their controls is drawn open. */
    display?: Display
    /** The panel waits for a pick: the picker asks for one and there is no summary. */
    unpicked?: boolean
  }
  /** The sort and filter controls (renderDisplay in ui/app.ts): what is set, whether the panel is
   * open, and a list drawn open from its row in the panel or from its chip. */
  type Display = {
    sort?: Sort
    filters?: Partial<Filters>
    open?: boolean
    /** The Ticket field's rest is open in place. */
    allTickets?: boolean
    /** Several projects are in view: the panel has no Ticket field. */
    allProjects?: boolean
  }
  const finished = (s: Status) => s === 'done' || s === 'archived'
  /** The sort and filters in force, as the app reads them with sizes on or off, and the models the
   * board's cards offer. */
  const inForce = (all: Card[], d: Display = {}, sizes: boolean): v.DisplayView => ({
    sort: sortInForce(d.sort ?? DEFAULT_SORT, sizes),
    filters: filtersInForce({ ...NO_FILTERS, ...d.filters }, sizes),
    sizes,
    models: whoChoices(all, d.filters?.who ?? []),
    tickets: d.allProjects ? null : ticketChoices(all, d.filters?.tickets, d.allTickets),
  })
  /** `list` as the lists show it: filtered, then in the sort's order. */
  const arranged = (all: Card[], list: Card[], d: v.DisplayView): Card[] =>
    sortCards(filterCards(all, list, d.filters), d.sort)
  /** Draws the sort and filter button (`on` while there are cards), the chips and the open panel. */
  function drawDisplay(h: string, all: Card[], d: Display = {}, sizes: boolean, on: boolean) {
    if (!on) return swap(h, 'id="display-toggle"', 'id="display-toggle" disabled')
    const view = inForce(all, d, sizes)
    if (v.displayActive(view)) {
      const toggle = /id="display-toggle"\s+class="icon-btn/.exec(h)
      if (!toggle) throw new Error('the page has no sort and filter button')
      h = swap(h, toggle[0], `${toggle[0]} is-on`)
      h = fill(h, 'chips', v.chipsHtml(view))
    }
    if (d.open) {
      const panel = /(<div\s+id="display-panel"[^>]*?)\s+hidden(\s*>)/.exec(h)
      if (!panel) throw new Error('the page has no sort and filter panel')
      h = swap(h, panel[0], `${panel[1]}${panel[2]}${v.displayPanelHtml(view)}`)
      h = h.replace(
        /aria-expanded="false"(\s+aria-controls="display-panel")/,
        'aria-expanded="true"$1',
      )
    }
    return h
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
    const unpicked = !!load.unpicked
    h = fill(
      h,
      'picker',
      loaded
        ? v.titleHtml(
            board ? (load.info ?? boardInfo) : null,
            load.projects ?? ['web', 'api'],
            unpicked ? '' : (load.project ?? 'web'),
            ph && { all: ph.choice === 'all' },
            unpicked,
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
      !loaded
        ? skeletonSummary
        : board && !unpicked
          ? steps && wide
            ? ''
            : steps || v.summaryHtml(all)
          : '',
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
    sizes = false,
    tab = 'next' as Tab,
    query = '',
    search = false,
    detail = '',
    dialog = '',
    focus,
    live: liveOn,
    foot = {},
    more,
    folded = [] as Status[],
    follow,
    ...load
  }: Load & {
    /** The panel waits for a pick: its workspace's repo picked no project. */
    follow?: { repo: string; tied: string[] }
    /** Sizes are on: the rows show each card's size. */
    sizes?: boolean
    /** The groups shown folded (the All tab's visit start folds every one). */
    folded?: Status[]
    /** The scroll cue's ends, as ui/scrollcue.ts sets them for the page's scroll: `start` is the
     * button to the top, `end` the one to the bottom. */
    more?: { start?: boolean; end?: boolean }
    tab?: Tab
    query?: string
    search?: boolean
    detail?: string
    /** The open dialog's content (sendDialogHtml, closeDialogHtml). */
    dialog?: string
    focus?: Focus
    live?: LiveSessions
    /** The footer's agents line, when not on and idle: the skill's state, a write running, its error. */
    foot?: { agents?: AgentsState; busy?: boolean; error?: string }
  }) => {
    const { cards: all = cards, board = true } = load
    const noBoard = all !== null && !board
    let h = header(shell('sidebar'), follow ? { ...load, unpicked: true } : load)
    if (noBoard || follow) {
      h = swap(h, 'id="search-toggle"', 'id="search-toggle" disabled')
      h = swap(h, 'id="search"', 'id="search" disabled')
      if (noBoard) h = swap(h, 'id="open-tab"', 'id="open-tab" disabled')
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
      list = v.noBoardHtml(
        { name: 'web-app', root: '/demo/web-app', local: true },
        foot.agents ?? agents,
        foot.busy ?? false,
        foot.error ?? '',
      )
    } else if (follow) {
      list = v.noFollowHtml(follow.repo, follow.tied)
    } else {
      const view = inForce(all, load.display, sizes)
      const inScope = arranged(
        all,
        scoped(all, load).filter((c) => matches(c, query)),
        view,
      )
      // Until the archive loads, its counts come from the summary and its rows are on the way.
      const shown = load.archiveLoading ? inScope.filter((c) => !finished(c.status)) : inScope
      const count = (s: Status) => inScope.filter((c) => c.status === s).length
      const shownCounts = Object.fromEntries(
        TABS.map((t) => [t.id, t.statuses.reduce((n, s) => n + count(s), 0)]),
      ) as Record<Tab, number>
      h = fill(h, 'tabs', v.tabsHtml(tab, shownCounts))
      const statuses = TABS.find((t) => t.id === tab)!.statuses
      const groups = statuses
        .map((s) => [s, shown.filter((c) => c.status === s)] as const)
        .filter(([, l]) => l.length)
        .map(([s, l]) =>
          v.groupHtml(all, s, l, {
            ...opts,
            project: load.project === '',
            live: liveOn,
            sizes,
            collapsed: folded.includes(s),
          }),
        )
      listed = groups.length > 0
      const waiting = !!load.archiveLoading && statuses.some((s) => finished(s) && count(s) > 0)
      list =
        listed || waiting
          ? groups.join('') + (waiting ? v.skeletonHtml('rows') : '')
          : v.emptyHtml(all.length ? tab : null, query, isFiltering(view.filters))
      h = fill(h, 'error-slot', load.error ? v.errorHtml(load.error, 'dismiss') : '')
    }
    h = fill(h, 'list', list)
    h = fill(
      h,
      'setup-slot',
      noBoard ? '' : v.setupHtml(foot.agents ?? agents, foot.busy ?? false, foot.error ?? ''),
    )
    h = fill(
      h,
      'foot',
      v.footHtml(
        board && all ? 'Board updated today 11:18' : '',
        listed,
        foot.agents ?? agents,
        foot.busy ?? false,
        // The Turn on step shows a failed press, so the footer leaves it out.
        noBoard && !(foot.agents ?? agents).on ? '' : (foot.error ?? ''),
      ),
    )
    if (detail) {
      h = swap(h, '<section id="list-view">', '<section id="list-view" hidden>')
      h = swap(h, '<section id="detail-view" hidden>', `<section id="detail-view">${detail}`)
    }
    if (more && !detail) {
      const classes = [more.start && 'more-start', more.end && 'more-end'].filter(Boolean)
      h = swap(
        h,
        '<section id="list-view">',
        `<section id="list-view" class="${classes.join(' ')}">`,
      )
    }
    h = drawDisplay(h, all ?? [], load.display, sizes, !!all && board && !follow)
    if (dialog) h = withDialog(h, dialog)
    return finish(h, focus)
  }

  const tab = ({
    sizes = false,
    folded = [] as Status[],
    open = '',
    pendingId = null,
    detail = '',
    dialog = '',
    focus,
    live: liveOn,
    foot = {},
    archived: archivedOn = false,
    ...load
  }: Load & {
    /** Sizes are on: the cards show each card's size. */
    sizes?: boolean
    /** The no-board screen's Turn on step: the skill's state, a write running, its error. */
    foot?: { agents?: AgentsState; busy?: boolean; error?: string }
    folded?: Status[]
    open?: string
    /** A dropped card whose move is being saved. */
    pendingId?: string | null
    detail?: string
    /** The open dialog's content (sendDialogHtml, closeDialogHtml). */
    dialog?: string
    focus?: Focus
    live?: LiveSessions
    /** The Archived column is on. */
    archived?: boolean
  }) => {
    const all = load.cards === undefined ? cards : load.cards
    let h = header(shell('kanban'), load)
    if (archivedOn)
      h = swap(
        h,
        '<input id="archived" type="checkbox" />',
        '<input id="archived" type="checkbox" checked />',
      )
    const noBoard = all !== null && load.board === false
    h = fill(h, 'updated', all && !noBoard ? 'Updated today 11:18' : '')
    if (noBoard) h = swap(h, 'id="search"', 'id="search" disabled')
    let board: string
    if (all === null) {
      board = load.error
        ? `<div class="board-message">${v.errorHtml(load.error, 'retry')}</div>`
        : v.skeletonHtml('columns')
    } else if (load.board === false) {
      board = `<div class="board-message">${v.noBoardHtml(
        { name: 'web-app', root: '/demo/web-app', local: true },
        foot.agents ?? agents,
        foot.busy ?? false,
        foot.error ?? '',
      )}</div>`
    } else {
      const statuses: Status[] = ['pending', 'progress', 'review', 'blocked', 'done']
      if (archivedOn) statuses.push('archived')
      const view = inForce(all, load.display, sizes)
      const shown = arranged(all, scoped(all, load), view)
      const columns = statuses
        .map((s) => {
          const list = shown.filter((c) => c.status === s)
          const waiting = load.archiveLoading && finished(s)
          return v.columnHtml(all, s, waiting ? [] : list, {
            ...opts,
            project: load.project === '',
            live: liveOn,
            sizes,
            openId: open || null,
            pendingId,
            collapsed: folded.includes(s),
            ...(waiting ? { count: list.length, loading: !folded.includes(s) } : {}),
          })
        })
        .join('')
      const none = !shown.length && isFiltering(view.filters)
      board = `<div class="columns">${columns}</div>${none ? `<div class="board-message">${v.emptyHtml(null, '', true)}</div>` : ''}`
    }
    h = fill(h, 'board', board)
    h = drawDisplay(h, all ?? [], load.display, sizes, !!all && load.board !== false)
    if (detail) {
      h = swap(
        h,
        '\n      hidden\n    >\n      <div class="modal-backdrop"',
        '\n    >\n      <div class="modal-backdrop"',
      )
      for (const tag of UNDER_MODAL) h = swap(h, `${tag}>`, `${tag} inert>`)
      h = fill(h, 'detail-alert', load.error ? v.errorHtml(load.error, 'dismiss') : '')
      h = h.replace(
        /(<aside\s+id="detail-view"[^>]*>)(<\/aside>)/,
        (_, open, close) => open + detail + close,
      )
    }
    if (dialog) h = withDialog(h, dialog)
    return finish(h, focus)
  }

  return { sidebar, tab }
}

export function renderPages(uiUrl: string): Page[] {
  const { sidebar, tab } = builders(uiUrl)
  const d = (c: Card, s: Partial<v.DetailState> = {}) =>
    v.detailHtml(all, c, { ...detailBase, ...s })
  const doneCard = (verdict: string | null) =>
    card('web-7', 'done', { title: 'Session cookie flags', ref: REF.key, verdict })

  /** The send menu drawn open, as ui/menu.ts draws it: the list and the footer in a popover inside
   * the dialog, which the page's script places under its field once laid out. */
  const menuOpen = (html: string, sending: Sending, recorded: readonly Session[] = []) => {
    const groups = v.sendMenuGroups(sending.targets, sending.surface, recorded)
    const footer = v.sendMenuFooter(sending.targets, sending.surface, () => {}, sending.canChat)
    const active = sending.targets.findIndex((t) => t.key === sending.choice)
    const spec = { label: 'Send to', groups, current: sending.choice }
    const list = menuListHtml('send-target', spec, active)
    const note = menuNoteHtml(sending.terminalsRunning ? v.TERMINALS_NOTE : undefined)
    const pop = `<div class="menu-pop">${list}${footer ? menuFooterHtml(footer) : ''}${note}</div>`
    const open = swap(
      html,
      'data-menu="send-target" aria-haspopup="listbox" aria-expanded="false"',
      'data-menu="send-target" aria-haspopup="listbox" aria-expanded="true"',
    )
    return swap(
      open,
      '<div class="dialog-backdrop"></div>',
      `<div class="dialog-backdrop"></div>${pop}`,
    )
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

  // Dialogs: each state in the sidebar (`dialog-<name>`, over the card's detail in a 360 by 760
  // panel) and in the tab (`tab-dialog-<name>`, over the card modal).
  type Over = {
    /** The card under the dialog, and the board's cards and live state. */
    card?: Card
    cards?: Card[]
    live?: LiveSessions
    focus?: Focus
    /** The send menu drawn open, with the sessions the card recorded. */
    menu?: { sending: Sending; recorded?: readonly Session[] }
    /** The detail's own state under the dialog (a write in flight). */
    under?: Partial<v.DetailState>
  }
  const over = (o: Over, surface: 'sidebar' | 'tab', dialog: string): string => {
    const c = o.card ?? detailCard
    const all = o.cards ?? cards
    const detail = v.detailHtml(all, c, { ...detailBase, live: o.live, surface, ...o.under })
    const html =
      surface === 'sidebar'
        ? sidebar({ cards: all, live: o.live, detail, dialog, focus: o.focus })
        : tab({ cards: all, live: o.live, open: c.id, detail, dialog, focus: o.focus })
    return o.menu ? menuOpen(html, o.menu.sending, o.menu.recorded) : html
  }
  const side = (name: string, key: string, dialog: string, o: Over = {}) =>
    page(`dialog-${name}`, 360, 760, key, over(o, 'sidebar', dialog))
  const both = (name: string, key: string, dialog: string, o: Over = {}) => [
    side(name, key, dialog, o),
    page(`tab-dialog-${name}`, 1280, 800, key, over(o, 'tab', dialog)),
  ]
  const closeD = (d: Partial<v.CloseDialog> = {}, c: Card = detailCard) =>
    v.closeDialogHtml(c, { verdict: '', writing: false, busy: false, error: '', ...d })
  const sendD = (d: Partial<v.SendDialog>, c: Card = detailCard) =>
    v.sendDialogHtml(c, { ...sendBase, ...d })
  const typed = 'Changed the name and reloaded: it shows.'
  const extraText = 'Start with the settings tab, and leave billing alone.'
  // The card closed by an agent while the dialog was open, on the board and in the detail.
  const closedCard: Card = {
    ...detailCard,
    status: 'done',
    verdict: 'The form saves and the new name shows after a reload.',
    notes: [
      {
        at: '2026-12-10 11:42',
        text: 'closed: The form saves and the new name shows after a reload.',
      },
      ...detailCard.notes,
    ],
  }
  const closedCards = cards.map((c): Card =>
    c.id === closedCard.id ? { ...c, status: 'done' } : c,
  )
  const verdictAt: Focus = { id: 'verdict-draft' }
  const sentD = (sent: NonNullable<v.SendDialog['sent']>) => sendD({ sent })
  const started = (st: Partial<Started>): Started => ({
    surface: 'chat',
    why: null,
    delivery: 'delivered',
    warning: null,
    ...st,
  })
  const toNew = (st: Partial<Started>, terminalId: string | null = null) =>
    sentD({ id: 'web-4', target: targets[1], terminalId, started: started(st) })
  const agentOver: Over = { card: agentDetail([ON]), cards: agentCards, live }
  const longPrompt = `${sending.prompt}\n\n${'Read the check before you start, and note what you find on the card as you go. '.repeat(14)}`
  const dialogs: Page[] = [
    ...both('close', 'id="verdict-draft"', closeD(), { focus: verdictAt }),
    ...both('close-typed', typed, closeD({ verdict: typed }), { focus: verdictAt }),
    ...both(
      'close-writing',
      'data-action="close" disabled><span class="spinner"',
      closeD({ verdict: typed, writing: true, busy: true }),
      { under: { busy: true, pending: 'close' } },
    ),
    ...both(
      'close-error',
      'Could not close the card',
      closeD({
        verdict: typed,
        error: 'Could not close the card: kanban: another write held the board for 30s',
      }),
      { focus: verdictAt },
    ),
    ...both(
      'close-changed',
      'This card changed while the dialog was open',
      closeD({ verdict: typed, changed: ['title', 'check'] }),
      { focus: verdictAt },
    ),
    ...both('close-done', 'This card is already Done', closeD({ verdict: typed }, closedCard), {
      card: closedCard,
      cards: closedCards,
      focus: verdictAt,
    }),
    ...both(
      'close-gone',
      'This card is no longer on the board',
      closeD({ verdict: typed, gone: true }),
      { cards: cards.filter((c) => c.id !== detailCard.id), focus: verdictAt },
    ),
    page(
      'tab-dialog-close-gone-drop',
      1280,
      800,
      'This card is no longer on the board',
      tab({
        cards: cards.filter((c) => c.id !== cards[4].id),
        dialog: closeD({ verdict: typed, gone: true }, cards[4]),
        focus: verdictAt,
      }),
    ),
    page(
      'tab-dialog-close-drop',
      1280,
      800,
      'id="verdict-draft"',
      tab({ dialog: closeD({}, cards[4]), focus: { id: 'verdict-draft' } }),
    ),
    page(
      'tab-dialog-close-short',
      1280,
      300,
      'id="verdict-draft"',
      over({ focus: verdictAt }, 'tab', closeD({ verdict: typed })),
    ),
    page(
      'dialog-close-narrow',
      280,
      600,
      'id="verdict-draft"',
      over({ focus: verdictAt }, 'sidebar', closeD({ verdict: typed })),
    ),
    ...both(
      'send-loading',
      'send-target is-loading',
      sendD({ sending: { ...sending, loading: true, prompt: '', targets: [], choice: '' } }),
    ),
    ...both('send', 'id="send-target"', sendD({ sending }), { focus: { id: 'send-target' } }),
    ...both('send-chat', 'id="send-target"', sendD({ sending: chatPicked })),
    ...both(
      'send-extra',
      extraText,
      sendD({
        sending: {
          ...sending,
          extra: extraText,
        },
      }),
      { focus: { id: 'send-extra' } },
    ),
    ...both(
      'send-new-terminal',
      'title="Opens in Terminal"',
      sendD({ sending: { ...sending, surface: 'terminal' } }),
    ),
    ...both('send-menu-chat', 'class="menu-foot"', sendD({ sending }), { menu: { sending } }),
    side(
      'send-menu-terminal',
      'class="menu-foot"',
      sendD({ sending: { ...sending, surface: 'terminal' } }),
      { menu: { sending: { ...sending, surface: 'terminal' } } },
    ),
    side(
      'send-menu-no-chat',
      'class="menu-foot"',
      sendD({ sending: { ...sending, surface: 'terminal', canChat: false } }),
      { menu: { sending: { ...sending, surface: 'terminal', canChat: false } } },
    ),
    ...both('send-menu-agents', 'class="menu-foot"', sendD({ sending: manyAgents }), {
      menu: { sending: manyAgents },
    }),
    side('send-menu-session', 'class="menu-foot"', sendD({ sending: chatPicked }), {
      menu: { sending: chatPicked },
    }),
    ...both('send-menu-note', 'class="menu-note"', sendD({ sending: noted }), {
      menu: { sending: noted },
    }),
    ...both(
      'send-guard',
      'class="send-guard"',
      sendD({ sending: guardSending, live }, agentOver.card),
      agentOver,
    ),
    side(
      'send-guard-chat',
      'class="send-guard"',
      sendD({ sending: guardSending, live }, agentDetail([chatOf(1, '2026-12-12 10:02')])),
      { ...agentOver, card: agentDetail([chatOf(1, '2026-12-12 10:02')]) },
    ),
    side(
      'send-guard-menu',
      'On this card',
      sendD({ sending: guardSending, live }, agentDetail([chatOf(1, '2026-12-12 10:02')])),
      {
        ...agentOver,
        card: agentDetail([chatOf(1, '2026-12-12 10:02')]),
        menu: { sending: guardSending, recorded: [chatOf(1, '2026-12-12 10:02')] },
      },
    ),
    ...both(
      'send-pending',
      'data-action="send" disabled><span class="spinner"',
      sendD({ sending: { ...sending, pending: true } }),
    ),
    ...both(
      'send-error',
      'Nothing was sent',
      sendD({
        sending: { ...sending, targets: [targets[1]], choice: 'n' },
        error:
          'That chat is not one in web that is idle or working now. Nothing was sent: pick again from the refreshed list.',
      }),
    ),
    ...both(
      'send-none',
      'No agent to send to',
      sendD({ sending: { ...sending, targets: [], choice: '' } }),
    ),
    page(
      'tab-dialog-send-short',
      1280,
      420,
      'id="send-prompt"',
      over({}, 'tab', sendD({ sending: { ...sending, prompt: longPrompt } })),
    ),
    page(
      'dialog-send-narrow',
      280,
      600,
      'id="send-target"',
      over({}, 'sidebar', sendD({ sending: { ...sending, prompt: longPrompt } })),
    ),
    ...both(
      'sent',
      'Sent to Claude chat',
      sentD({ id: 'web-4', target: targets[0], terminalId: null }),
    ),
    ...both('sent-new-chat', 'Sent to a new Claude chat', toNew({})),
    ...both('sent-new-unconfirmed', 'class="sent is-warn"', toNew({ delivery: 'unconfirmed' })),
    side(
      'sent-new-fallback',
      'Orca opened a terminal instead of a chat',
      toNew({
        surface: 'terminal',
        why: 'Claude cannot open as a chat on this host',
        delivery: 'unconfirmed',
      }),
    ),
    side(
      'sent-new-terminal',
      'Orca hands it the prompt as it starts.',
      toNew({ surface: 'terminal', delivery: 'pending' }, 't1'),
    ),
    side(
      'sent-new-warning',
      'Setup scripts are still running.',
      toNew({ warning: 'Setup scripts are still running.' }),
    ),
    side(
      'sent-new-not-delivered',
      'The prompt did not reach it',
      toNew({ delivery: 'not-delivered', warning: 'The chat closed before it took the prompt.' }),
    ),
    side(
      'sent-card-error',
      'could not be updated',
      sentD({
        id: 'web-4',
        target: guardTargets[2],
        terminalId: 't3',
        cardError:
          'Sent, but the card could not be updated: kanban: another write held the board for 30s',
      }),
      agentOver,
    ),
  ]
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
        'agent-detail-title-focus',
        360,
        900,
        'agent-title-terminal:t6#r6',
        sidebar({
          detail: agentD([term(6, '2026-12-12 11:01', { via: 'picked-up' })]),
          focus: { id: 'agent-title-terminal:t6#r6' },
        }),
      ),
      // A closed chat that recorded Claude's session id: its icon copies the id (the copy glyph on
      // hover or focus, a tick once copied).
      page(
        'agent-detail-copy-focus',
        360,
        900,
        'agent-copy-chat:c17#r17',
        sidebar({
          detail: agentD([chatOf(17, '2026-12-13 15:35', { resume: 'r17' })]),
          focus: { id: 'agent-copy-chat:c17#r17' },
        }),
      ),
      page(
        'agent-detail-copied',
        360,
        900,
        'class="agent-copy is-copied"',
        sidebar({
          detail: agentD([chatOf(17, '2026-12-13 15:35', { resume: 'r17' })], { copied: 'r17' }),
        }),
      ),
      page(
        'agent-detail-needs-you',
        360,
        900,
        'data-state="needs-you"',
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
        'agent-detail-resuming',
        360,
        900,
        'aria-label="Resume"><span class="link-label">',
        sidebar({ detail: agentD([term(7, '2026-12-09 14:05')], { resuming: 'r7' }) }),
      ),
      page(
        'agent-detail-cleared',
        360,
        900,
        'data-resume="r16"',
        sidebar({
          detail: agentD([
            term(6, '2026-12-12 09:15', { resume: 'r16' }),
            term(6, '2026-12-12 11:01', { via: 'picked-up' }),
          ]),
        }),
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
    // A workspace whose repo picks no project: no card names it, or several name it as often.
    ...themed(
      page(
        'follow-none',
        360,
        500,
        'No project matches',
        sidebar({ follow: { repo: 'web-app', tied: [] } }),
      ),
    ),
    ...themed(
      page(
        'follow-tie',
        360,
        500,
        'Several projects match',
        sidebar({
          follow: { repo: 'shared-lib', tied: ['api', 'billing', 'docs', 'web', 'worker'] },
        }),
      ),
    ),
    page(
      'follow-tie-narrow',
      280,
      500,
      'Several projects match',
      sidebar({
        follow: {
          repo: 'shared-component-library',
          tied: ['customer-billing-portal', 'internal_administration_dashboard', 'web'],
        },
      }),
    ),
    // The status picker where the sidebar is narrowest.
    ...[320, 300, 280].map((width) =>
      page(
        `sidebar-detail-width-${width}`,
        width,
        700,
        'role="radiogroup" aria-label="Status"',
        sidebar({ detail: d(cards[1]) }),
      ),
    ),
    // The same in a narrow kanban tab: one row of six at 560px, two of three below.
    ...[560, 480, 360].map((width) =>
      page(
        `tab-detail-width-${width}`,
        width,
        700,
        'role="radiogroup" aria-label="Status"',
        tab({ open: 'web-2', detail: d(cards[1], { surface: 'tab' }) }),
      ),
    ),
    // Sidebar list and search.
    page('sidebar-list', 360, 900, 'class="group', sidebar({})),
    page('sidebar-done', 360, 700, 'data-status="done"', sidebar({ tab: 'done' })),
    page(
      'sidebar-phases',
      360,
      700,
      'class="ph-track',
      sidebar({
        tab: 'all',
        cards: phasedCards,
        phases: { list: phaseList, current: 2, choice: 2 },
      }),
    ),
    page(
      'sidebar-done-loading',
      360,
      700,
      'class="skeleton"',
      sidebar({ tab: 'done', archiveLoading: true }),
    ),
    page(
      'sidebar-all',
      360,
      900,
      'data-status="archived"',
      sidebar({ tab: 'all', cards: withArchived }),
    ),
    ...themed(
      page(
        'sidebar-all-folded',
        360,
        500,
        'class="group is-collapsed" data-status="archived"',
        sidebar({ tab: 'all', cards: withArchived, folded: STATUSES }),
      ),
    ),
    page(
      'sidebar-search-done',
      360,
      700,
      'data-status="done"',
      sidebar({ tab: 'all', query: 'login', focus: { id: 'search', value: 'login' } }),
    ),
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
    // A long list scrolled under the sidebar's header: with search closed, with search open and
    // text typed, on a short panel (the header scrolls away), and in the light theme.
    ...[
      {
        ...page(
          'sidebar-scrolled',
          360,
          600,
          'class="edge-btn is-top"',
          sidebar({ tab: 'all', cards: longCards, more: { start: true, end: true } }),
        ),
        scroll: 400,
      },
      {
        ...page(
          'sidebar-scrolled-search',
          360,
          600,
          'id="search"',
          sidebar({
            tab: 'all',
            cards: longCards,
            query: 'card',
            focus: { id: 'search', value: 'card' },
            more: { start: true, end: true },
          }),
        ),
        scroll: 400,
      },
      {
        ...page(
          'sidebar-scrolled-short',
          360,
          480,
          'class="more-start more-end"',
          sidebar({ tab: 'all', cards: longCards, more: { start: true, end: true } }),
        ),
        scroll: 300,
      },
      // The top of the long list: only the button down. The very bottom: only the button up.
      page(
        'sidebar-long',
        360,
        600,
        'class="more-end"',
        sidebar({ tab: 'all', cards: longCards, more: { end: true } }),
      ),
      {
        ...page(
          'sidebar-scrolled-bottom',
          360,
          600,
          'class="more-start"',
          sidebar({ tab: 'all', cards: longCards, more: { start: true } }),
        ),
        scroll: 100000,
      },
    ].flatMap(themed),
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
    // The no-board screen: the ask step alone with the skill on, and the two steps with it off.
    ...[
      page('sidebar-no-board', 360, 600, 'class="empty no-board"', sidebar({ board: false })),
      page(
        'sidebar-no-board-off',
        360,
        640,
        'data-action="agents-on"',
        sidebar({ board: false, foot: { agents: { on: false, problem: null, asked: false } } }),
      ),
      page(
        'sidebar-no-board-busy',
        360,
        640,
        'data-action="agents-on" disabled',
        sidebar({
          board: false,
          foot: { agents: { on: false, problem: null, asked: false }, busy: true },
        }),
      ),
      page(
        'sidebar-no-board-problem',
        360,
        640,
        'class="step-problem"',
        sidebar({
          board: false,
          foot: {
            agents: {
              on: false,
              problem: "~/.claude/skills/agent-kanban is not Agent Kanban's",
              asked: true,
            },
          },
        }),
      ),
      page(
        'sidebar-no-board-error',
        360,
        640,
        'class="step-error"',
        sidebar({
          board: false,
          foot: {
            agents: { on: false, problem: null, asked: true },
            error: 'Could not add the skill: EACCES: permission denied',
          },
        }),
      ),
      page('tab-no-board', 1280, 500, 'class="empty no-board"', tab({ board: false })),
      page(
        'tab-no-board-off',
        1280,
        560,
        'data-action="agents-on"',
        tab({ board: false, foot: { agents: { on: false, problem: null, asked: false } } }),
      ),
      page(
        'tab-no-board-error',
        1280,
        560,
        'class="step-error"',
        tab({
          board: false,
          foot: {
            agents: { on: false, problem: null, asked: true },
            error: 'Could not add the skill: EACCES: permission denied',
          },
        }),
      ),
    ].flatMap(themed),
    // Sidebar footer: after the last card when the cards fill the panel, and each agents state.
    page('sidebar-foot-long', 360, 520, 'class="foot-time"', sidebar({ tab: 'all' })),
    ...[
      page(
        'sidebar-foot-off',
        360,
        640,
        'aria-checked="false"',
        sidebar({ foot: { agents: { on: false, problem: null, asked: true } } }),
      ),
      page('sidebar-foot-busy', 360, 640, 'disabled></button>', sidebar({ foot: { busy: true } })),
      page(
        'sidebar-foot-problem',
        360,
        640,
        'is not Agent Kanban',
        sidebar({
          foot: {
            agents: {
              on: false,
              problem: "~/.claude/skills/agent-kanban is not Agent Kanban's",
              asked: true,
            },
          },
        }),
      ),
      page(
        'sidebar-foot-gap',
        360,
        640,
        'class="foot-gap"',
        sidebar({
          foot: {
            agents: {
              on: true,
              problem: null,
              gap: "Not written for Codex, Gemini CLI and other agents: ~/.agents/skills/agent-kanban/SKILL.md is not Agent Kanban's skill",
              asked: true,
            },
          },
        }),
      ),
      page(
        'sidebar-foot-stranded',
        360,
        640,
        'still read by Claude Code',
        sidebar({
          foot: { agents: { on: true, problem: null, stranded: [STRANDED], asked: true } },
        }),
      ),
      page(
        'sidebar-foot-stranded-problem',
        360,
        640,
        'class="foot-gap">Not written',
        sidebar({
          foot: {
            agents: {
              on: false,
              problem: '~/.agents/skills is outside your home folder',
              gap: 'Not written for Codex, Gemini CLI and other agents: ~/.agents/skills is outside your home folder',
              stranded: [STRANDED],
              asked: true,
            },
          },
        }),
      ),
      page(
        'dialog-skill-off',
        360,
        640,
        'data-action="cancel-skill-off"',
        sidebar({
          foot: { agents: { on: true, problem: null, edited: BOTH_SKILLS, asked: true } },
          dialog: v.skillOffDialogHtml(BOTH_SKILLS, false),
        }),
      ),
      page(
        'sidebar-foot-error',
        360,
        640,
        'class="foot-error"',
        sidebar({
          foot: {
            agents: { on: false, problem: null, asked: true },
            error: 'Could not add the skill: EACCES: permission denied',
          },
        }),
      ),
    ].flatMap(themed),
    // Sidebar setup card: the first-run offer of the agent skill, over the foot's off line.
    ...[
      page('sidebar-setup', 360, 640, 'class="setup"', sidebar({ foot: { agents: unasked } })),
      page(
        'sidebar-setup-problem',
        360,
        640,
        'class="setup-problem"',
        sidebar({
          foot: {
            agents: {
              on: false,
              problem: '~/.agents/skills/agent-kanban is a symlink',
              asked: false,
            },
          },
        }),
      ),
      page(
        'sidebar-setup-busy',
        360,
        640,
        'class="btn primary" type="button" data-action="agents-on" disabled',
        sidebar({ foot: { agents: unasked, busy: true } }),
      ),
      page(
        'sidebar-setup-error',
        360,
        640,
        'class="setup-error"',
        sidebar({
          foot: { agents: unasked, error: 'Could not add the skill: EACCES: permission denied' },
        }),
      ),
    ].flatMap(themed),
    // Images on notes: the thumbnails, and one open (larger than the window, zoomed, tall, then small).
    ...[
      page(
        'note-images',
        360,
        1200,
        'data-image="b.png"',
        sidebar({ detail: d(imageCard, { image }) }),
      ),
      page(
        'note-images-tab',
        1280,
        1000,
        'data-image="b.png"',
        tab({ open: 'web-4', detail: d(imageCard, { image, surface: 'tab' }) }),
      ),
      page(
        'note-image-open',
        360,
        760,
        'id="image-scroll"',
        withImage(
          sidebar({ detail: d(imageCard, { image }), focus: { id: 'image-scroll' } }),
          shot(1600, 1000),
          20,
        ),
      ),
      page(
        'note-image-zoomed',
        360,
        760,
        'id="image-scroll"',
        withImage(
          sidebar({ detail: d(imageCard, { image }), focus: { id: 'image-scroll' } }),
          shot(1600, 1000),
          100,
          1600,
        ),
      ),
      page(
        'note-image-open-tall',
        300,
        760,
        'id="image-scroll"',
        withImage(
          sidebar({ detail: d(imageCard, { image }), focus: { id: 'image-scroll' } }),
          shot(420, 1600),
          42,
        ),
      ),
      ...[
        { name: 'note-image-open-tab', url: shot(1600, 1000), level: 71, of: 3 },
        { name: 'note-image-open-tab-small', url: shot(420, 300), level: 100, of: 1 },
      ].map(({ name, url, level, of }) =>
        page(
          name,
          1280,
          800,
          'id="image-scroll"',
          withImage(
            tab({
              open: 'web-4',
              detail: d(imageCard, { image, surface: 'tab' }),
              focus: { id: 'image-scroll' },
            }),
            url,
            level,
            undefined,
            of,
          ),
        ),
      ),
    ].flatMap(themed),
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
    // Who does the work: a card for the main session (a subagent's card is detail-composer-rest).
    ...themed(page('detail-main', 360, 900, 'class="detail', sidebar({ detail: d(cards[1]) }))),
    // The fullest cards, and one with only a size and one with nothing, which keep both lines.
    ...[
      page(
        'meta-full-list',
        360,
        900,
        'class="m-project"',
        sidebar({ cards: fullCards, tab: 'all', sizes: true, live, project: '' }),
      ),
      page(
        'meta-full-tab',
        1280,
        800,
        'class="m-project"',
        tab({ cards: fullCards, sizes: true, live, project: '' }),
      ),
    ].flatMap(themed),
    // A card's right-click menu: at a point over its row, for a done card, with sizes off, and in the
    // tab near the window's right edge.
    ...[
      page(
        'card-menu',
        360,
        700,
        'class="menu-pop"',
        cardMenuOpen(sidebar({ cards: sizedCards, sizes: true, tab: 'active' }), sizedCards[0], {
          over: "#list .row[data-open='web-1']",
          dx: 150,
          sizes: true,
        }),
      ),
      page(
        'card-menu-done',
        360,
        700,
        'class="menu-pop"',
        cardMenuOpen(sidebar({ cards: sizedCards, sizes: true, tab: 'done' }), sizedCards[6], {
          over: "#list .row[data-open='web-7']",
          dx: 150,
          sizes: true,
        }),
      ),
      page(
        'card-menu-no-size',
        360,
        700,
        'data-foot="" aria-pressed="true"',
        cardMenuOpen(sidebar({ cards: sizedCards, sizes: true, tab: 'all' }), sizedCards[5], {
          over: "#list .row[data-open='web-6']",
          dx: 150,
          sizes: true,
        }),
      ),
      page(
        'card-menu-narrow',
        280,
        600,
        'class="menu-pop"',
        cardMenuOpen(sidebar({ cards: sizedCards, sizes: true, tab: 'active' }), sizedCards[0], {
          over: "#list .row[data-open='web-1']",
          dx: 60,
          sizes: true,
        }),
      ),
      page(
        'card-menu-no-sizes',
        360,
        700,
        'class="menu-pop"',
        cardMenuOpen(sidebar({ cards, tab: 'active' }), cards[0], {
          over: "#list .row[data-open='web-1']",
          dx: 150,
          sizes: false,
        }),
      ),
      page(
        'card-menu-tab',
        1280,
        800,
        'class="menu-pop"',
        cardMenuOpen(tab({ cards: sizedCards, sizes: true }), sizedCards[6], {
          over: "#board .card[data-open='web-7']",
          dx: -24,
          sizes: true,
        }),
      ),
    ].flatMap(themed),
    // Sizes on: each card's pill at the end of its second line, and the detail's Size row and menu.
    ...[
      page(
        'sizes-list',
        360,
        1000,
        'class="m-size"',
        sidebar({ cards: sizedCards, tab: 'all', sizes: true }),
      ),
      page('sizes-tab', 1280, 800, 'class="m-size"', tab({ cards: sizedCards, sizes: true })),
      page(
        'sizes-detail',
        360,
        700,
        'id="size-pick"',
        sidebar({ cards: sizedCards, sizes: true, detail: d(sizedCards[3], { sizes: true }) }),
      ),
      page(
        'sizes-menu',
        360,
        700,
        'id="size-list"',
        sizeMenuOpen(
          sidebar({ cards: sizedCards, sizes: true, detail: d(sizedCards[3], { sizes: true }) }),
          'XL',
        ),
      ),
      page(
        'sizes-menu-none',
        360,
        700,
        'id="size-list"',
        sizeMenuOpen(
          sidebar({ cards: sizedCards, sizes: true, detail: d(sizedCards[5], { sizes: true }) }),
          '',
        ),
      ),
    ].flatMap(themed),
    page(
      'sizes-detail-none',
      360,
      700,
      'Set size',
      sidebar({ cards: sizedCards, sizes: true, detail: d(sizedCards[5], { sizes: true }) }),
    ),
    // A size saving under a typed note: Add note keeps its filled look.
    page(
      'sizes-detail-saving-draft',
      360,
      700,
      'has-draft',
      sidebar({
        cards: sizedCards,
        sizes: true,
        detail: d(sizedCards[3], {
          sizes: true,
          busy: true,
          pending: 'size',
          noteDraft: 'Checked on staging',
        }),
      }),
    ),
    page(
      'sizes-detail-saving',
      360,
      700,
      'aria-busy="true"',
      sidebar({
        cards: sizedCards,
        sizes: true,
        detail: d(sizedCards[3], { sizes: true, busy: true, pending: 'size' }),
      }),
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
    // A full card: the sections and the notes within Notes, in a wide and a narrow sidebar.
    ...[
      page('detail-sections', 360, 1400, 'class="timeline"', sidebar({ detail: d(sectionsCard) })),
      page(
        'detail-sections-narrow',
        280,
        1560,
        'class="timeline"',
        sidebar({ detail: d(sectionsCard) }),
      ),
      // A long card scrolled under its stuck head: with Find open and a match current, and on a short
      // panel, where the head scrolls away with the card.
      {
        ...page(
          'detail-scrolled',
          360,
          600,
          'class="timeline"',
          sidebar({ detail: d(sectionsCard) }),
        ),
        scroll: 500,
      },
      {
        ...page(
          'detail-scrolled-find',
          360,
          600,
          'id="find-input"',
          sidebar({
            detail: d(sectionsCard, { find: { query: 'email' } }),
            focus: { id: 'find-input', find: 'email', findAt: 2 },
          }),
        ),
        scroll: 500,
      },
      {
        ...page(
          'detail-scrolled-find-short',
          360,
          480,
          'id="find-input"',
          sidebar({
            detail: d(sectionsCard, { find: { query: 'email' } }),
            focus: { id: 'find-input', find: 'email', findAt: 2 },
          }),
        ),
        scroll: 760,
      },
      {
        ...page(
          'detail-scrolled-short',
          360,
          480,
          'class="timeline"',
          sidebar({ detail: d(sectionsCard) }),
        ),
        scroll: 500,
      },
    ].flatMap(themed),
    // Sort and filter, the sidebar at 300px: the panel idle; with a sort, toggles pressed and the
    // fields' Clear links; the other direction's arrow; sizes off (no Size field or Size sort); the
    // chips with the pressed button; filters that hide every card. The tab: the panel and the chips,
    // and no match. The idle button shows in every other state.
    ...[
      page(
        'display-panel',
        300,
        700,
        'class="dp-field"',
        sidebar({ cards: whoCards, sizes: true, tab: 'all', display: { open: true } }),
      ),
      page(
        'display-panel-set',
        300,
        700,
        'data-action="clear-who"',
        sidebar({
          cards: whoCards,
          sizes: true,
          tab: 'all',
          display: {
            sort: { by: 'size', desc: false },
            filters: { sizes: ['XS', 'S'], who: ['you', 'opus'], ready: true },
            open: true,
          },
        }),
      ),
      page(
        'display-sort-down',
        300,
        700,
        'aria-label="Newest first"',
        sidebar({
          cards: whoCards,
          sizes: true,
          tab: 'all',
          display: { sort: { by: 'activity', desc: true }, open: true },
        }),
      ),
      page(
        'display-sizes-off',
        300,
        700,
        'data-action="toggle-who"',
        sidebar({
          cards: whoCards,
          tab: 'all',
          display: { sort: { by: 'size', desc: true }, open: true },
        }),
      ),
      page(
        'display-chips',
        300,
        900,
        'class="chips"',
        sidebar({
          cards: whoCards,
          sizes: true,
          tab: 'all',
          display: {
            sort: { by: 'size', desc: true },
            filters: { sizes: ['XS', 'S', 'M'], ready: true },
          },
        }),
      ),
      page(
        'display-no-match',
        300,
        700,
        'data-action="clear-filters"',
        sidebar({
          cards: whoCards,
          sizes: true,
          display: { filters: { sizes: ['XL'], who: ['you'] } },
        }),
      ),
      page(
        'display-tab-panel',
        1280,
        800,
        'class="dp-field"',
        tab({
          cards: whoCards,
          sizes: true,
          display: {
            sort: { by: 'id', desc: true },
            filters: { sizes: ['M', 'L'], who: ['sonnet', 'you'] },
            open: true,
          },
        }),
      ),
      page(
        'display-tab-chips',
        1280,
        800,
        'class="chips"',
        tab({
          cards: whoCards,
          sizes: true,
          display: {
            sort: { by: 'activity', desc: false },
            filters: { who: ['sonnet', 'haiku', ''], ready: true },
          },
        }),
      ),
      page(
        'display-tab-no-match',
        1280,
        800,
        'data-action="clear-filters"',
        tab({
          cards: whoCards,
          sizes: true,
          display: { filters: { sizes: ['XL'], who: ['you'] } },
        }),
      ),
      // The Ticket filter: the pointer on a card's ref, the list kept to one ticket, the panel with a
      // pick, its rest opened, a pick with no open card, and none under All projects.
      {
        ...page(
          'ticket-hover',
          300,
          700,
          'data-action="filter-ticket"',
          sidebar({ cards: ticketCards, sizes: true, tab: 'all' }),
        ),
        hover: '#list [data-open="web-4"] .m-ref',
      },
      {
        ...page(
          'ticket-tab-hover',
          1280,
          800,
          'data-action="filter-ticket"',
          tab({ cards: ticketCards, sizes: true }),
        ),
        hover: '#board [data-open="web-4"] .m-ref',
      },
      page(
        'ticket-filtered',
        300,
        900,
        'data-action="drop-ticket"',
        sidebar({
          cards: ticketCards,
          sizes: true,
          tab: 'all',
          display: { filters: { tickets: ['CAMP-2313'] } },
        }),
      ),
      page(
        'ticket-tab-filtered',
        1280,
        800,
        'data-action="drop-ticket"',
        tab({
          cards: ticketCards,
          sizes: true,
          display: { filters: { tickets: ['CAMP-2313'] } },
        }),
      ),
      page(
        'ticket-panel',
        300,
        700,
        'data-action="more-tickets"',
        sidebar({
          cards: ticketCards,
          sizes: true,
          tab: 'all',
          display: { filters: { tickets: ['CAMP-2313'] }, open: true },
        }),
      ),
      page(
        'ticket-panel-more',
        300,
        800,
        'aria-expanded="true">Show fewer',
        sidebar({
          cards: ticketCards,
          sizes: true,
          tab: 'all',
          display: { filters: { tickets: ['CAMP-2313'] }, open: true, allTickets: true },
        }),
      ),
      page(
        'ticket-tab-panel',
        1280,
        800,
        'data-action="more-tickets"',
        tab({
          cards: ticketCards,
          sizes: true,
          display: { filters: { tickets: ['CAMP-2313', 'CAMP-2322'] }, open: true },
        }),
      ),
      page(
        'ticket-panel-all-projects',
        300,
        700,
        'class="dp-field"',
        sidebar({
          cards: ticketCards,
          sizes: true,
          tab: 'all',
          project: '',
          display: { open: true, allProjects: true },
        }),
      ),
      // A short window: the panel ends above its bottom edge and scrolls.
      page(
        'display-short',
        300,
        280,
        'class="dp-field"',
        sidebar({ cards: whoCards, sizes: true, tab: 'all', display: { open: true } }),
      ),
      page(
        'display-tab-short',
        1280,
        300,
        'class="dp-field"',
        tab({ cards: whoCards, sizes: true, display: { open: true } }),
      ),
    ].flatMap(themed),
    // A narrower sidebar: the panel inside the window and its toggles and the chips wrapping.
    page(
      'display-narrow',
      280,
      700,
      'class="dp-field"',
      sidebar({
        cards: whoCards,
        sizes: true,
        tab: 'all',
        display: {
          sort: { by: 'activity', desc: false },
          filters: { sizes: ['XS', 'S', 'M', 'L', 'XL', ''], who: ['you', 'main', 'opus'] },
          open: true,
        },
      }),
    ),
    // Kanban tab.
    page('tab-board', 1280, 800, 'class="columns"', tab({})),
    page('tab-folded', 1280, 800, 'class="columns"', tab({ folded: ['review', 'done'] })),
    // A card dropped in its new column while its move is saved.
    ...themed(page('tab-pending', 1280, 800, 'is-pending', tab({ pendingId: 'web-3' }))),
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
      'tab-detail-size',
      1280,
      1000,
      'id="size-pick"',
      tab({
        cards: sizedCards,
        sizes: true,
        open: 'web-4',
        detail: d(sizedCards[3], { surface: 'tab', sizes: true }),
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
      'tab-detail-main',
      1280,
      800,
      'class="detail',
      tab({ open: 'web-2', detail: d(cards[1], { surface: 'tab' }) }),
    ),
    page(
      'tab-detail-sections',
      1280,
      800,
      'class="d-check',
      tab({ open: 'web-4', detail: d(sectionsCard, { surface: 'tab' }) }),
    ),
    page(
      'tab-detail-sections-scrolled',
      1280,
      800,
      'class="timeline"',
      tab({
        open: 'web-4',
        detail: d(sectionsCard, { surface: 'tab' }),
        focus: { id: 'detail-view', bodyScroll: 9999 },
      }),
    ),
    page(
      'tab-detail-done',
      1280,
      800,
      'class="detail',
      tab({
        open: 'web-8',
        detail: d(card('web-8', 'done', { title: 'Remove the old login form', ref: REF.oldFile }), {
          surface: 'tab',
        }),
      }),
    ),
    // The archive: Archived on, and the done lists while the archive loads (counts from the summary).
    page(
      'tab-archived',
      1700,
      800,
      'data-status="archived"',
      tab({ cards: withArchived, archived: true }),
    ),
    page('tab-done-loading', 1280, 800, 'class="sk-card"', tab({ archiveLoading: true })),
    page(
      'tab-phases',
      1280,
      800,
      'class="ph-track',
      tab({ cards: phasedCards, phases: { list: phaseList, current: 2, choice: 1 } }),
    ),
    page(
      'tab-done-folded-summary',
      1280,
      800,
      '2 cards hidden',
      tab({ archiveLoading: true, folded: ['done'] }),
    ),
    page(
      'tab-detail-archived-deps',
      1280,
      800,
      'title="Session store"',
      tab({ open: 'web-4', detail: d(archivedDepsCard, { surface: 'tab' }) }),
    ),
    page('tab-loading', 1280, 500, 'aria-busy="true"', tab({ cards: null, loading: true })),
    page(
      'tab-error',
      1280,
      500,
      'class="error"',
      tab({ cards: null, error: 'Could not read the board: kanban exited with 1.' }),
    ),
    ...dialogs.flatMap(themed),
  ].flatMap((p) => (p.name.startsWith('tab-detail') ? themed(p) : [p]))
}
