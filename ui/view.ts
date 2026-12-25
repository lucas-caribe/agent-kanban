// Every piece of markup both surfaces draw, as HTML strings: status icons, rows, cards, groups,
// columns, the progress summary, tabs and the card detail. Pure functions of the data, so the
// tests read them in Node; ui/app.ts puts them on the page. Card text always goes through `esc`,
// except the open card's check and notes: ui/markdown.ts renders those, escaping them first.
import {
  BAR_ORDER,
  byId,
  depsInReview,
  capped,
  DONE_LIMIT,
  friendlyDate,
  progress,
  PHASE_STATE_LABEL,
  progress as progressOf,
  projectHue,
  SEND_EXTRA_MAX,
  isDefaultSort,
  isFiltering,
  SIZES,
  SORT_FIELDS,
  sortFieldsFor,
  STATUS_LABEL,
  TABS,
  unmetDeps,
  whoChoices,
  type Card,
  type CardSize,
  type Filters,
  type Phase,
  type PhaseChoice,
  type PhaseStep,
  type Sort,
  type SortField,
  type Status,
  type Tab,
  type TallyRow,
  type TicketChoices,
} from './model'
import { markdownCache } from './markdown'
import { refView, type RefKind, type RefView } from './ref'
import {
  agentName,
  canResume,
  cardSessions,
  displayName,
  howLong,
  isLive,
  liveSession,
  onCard,
  placeName,
  sessionKey,
  sessionName,
  type SessionRow,
} from './sessions'
import type { ImageState } from './images'
import type { Sending, Sent } from './store'
import type { MenuGroup, MenuItem } from './menu'
import type {
  AgentsState,
  CardField,
  LiveSessions,
  SendTarget,
  Session,
  Surface,
} from '../src/protocol'
import type { MenuFooter } from './menu'

const ESC: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
}
export const esc = (text: unknown): string =>
  String(text ?? '').replace(/[&<>"']/g, (ch) => ESC[ch])

const svg = (body: string, size = 16) =>
  `<svg class="i" viewBox="0 0 ${size} ${size}" aria-hidden="true">${body}</svg>`

/** Line icons, 16px grid, drawn with the current text colour. */
export const ICON = {
  back: svg('<path d="M10 3.5 5.5 8l4.5 4.5"/>'),
  chevron: svg('<path d="m4.5 6.25 3.5 3.5 3.5-3.5"/>'),
  chevronUp: svg('<path d="m4.5 9.75 3.5-3.5 3.5 3.5"/>'),
  chevronLeft: svg('<path d="M9.75 4.5 6.25 8l3.5 3.5"/>'),
  chevronRight: svg('<path d="m6.25 4.5 3.5 3.5-3.5 3.5"/>'),
  search: svg('<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3.25 3.25"/>'),
  refresh: svg('<path d="M13 8a5 5 0 1 1-1.47-3.54"/><path d="M13 2.75v3h-3"/>'),
  openTab: svg('<rect x="2.5" y="3" width="11" height="10" rx="1.75"/><path d="M2.5 6h11M6 3v3"/>'),
  zoomIn: svg(
    '<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3.25 3.25M7 5.25v3.5M5.25 7h3.5"/>',
  ),
  zoomOut: svg('<circle cx="7" cy="7" r="4.25"/><path d="m10.25 10.25 3.25 3.25M5.25 7h3.5"/>'),
  image: svg(
    '<rect x="2.25" y="3" width="11.5" height="10" rx="1.75"/><circle cx="5.75" cy="6.25" r="1"/><path d="m2.75 11.5 3.25-2.75 2 1.5 2.75-2.75 2.75 2.5"/>',
  ),
  close: svg('<path d="m4.25 4.25 7.5 7.5m0-7.5-7.5 7.5"/>'),
  ticket: svg(
    '<path d="M2.5 5.25V4.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v.75a1.75 1.75 0 0 0 0 3.5v2.75a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V8.75a1.75 1.75 0 0 0 0-3.5Z"/><path d="M9.5 3.5v9" stroke-dasharray="1.25 1.25"/>',
  ),
  file: svg('<path d="M4 2.5h5l3 3v8H4z"/><path d="M9 2.5v3h3"/>'),
  repo: svg(
    '<circle cx="4.5" cy="4" r="1.5"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="11.5" cy="6" r="1.5"/><path d="M4.5 5.5v5M11.5 7.5c0 2-2 2.5-5.5 3.25"/>',
  ),
  you: svg(
    '<circle cx="8" cy="5.5" r="2.5"/><path d="M3.25 13.25c.6-2.4 2.5-3.75 4.75-3.75s4.15 1.35 4.75 3.75"/>',
  ),
  chat: svg(
    '<path d="M3 4.75A1.75 1.75 0 0 1 4.75 3h6.5A1.75 1.75 0 0 1 13 4.75v4.5A1.75 1.75 0 0 1 11.25 11H7.5L4.5 13.25V11h.25A1.75 1.75 0 0 1 3 9.25z"/>',
  ),
  agent: svg(
    '<rect x="3" y="5" width="10" height="7.5" rx="2"/><path d="M8 5V2.75M6 8.5v.5M10 8.5v.5"/>',
  ),
  link: svg(
    '<path d="M7 9a2.5 2.5 0 0 0 3.54 0l2-2a2.5 2.5 0 0 0-3.54-3.54l-.5.5"/><path d="M9 7a2.5 2.5 0 0 0-3.54 0l-2 2a2.5 2.5 0 0 0 3.54 3.54l.5-.5"/>',
  ),
  parent: svg('<path d="M4 2.75v5.5a2 2 0 0 0 2 2h6.5"/><path d="m10 7.75 2.5 2.5-2.5 2.5"/>'),
  check: svg('<path d="m3.5 8.25 3 3 6-6.5"/>'),
  copy: svg(
    '<rect x="5.5" y="5.5" width="8" height="8" rx="1"/><path d="M2.5 10.5v-7a1 1 0 0 1 1-1h7"/>',
  ),
  send: svg('<path d="M13.25 2.75 2.75 7l4.5 1.75L9 13.25z"/><path d="m7.25 8.75 6-6"/>'),
  plus: svg('<path d="M8 3.5v9M3.5 8h9"/>'),
  checkCircle: svg('<circle cx="8" cy="8" r="5.75"/><path d="m5.6 8.1 1.7 1.7 3.2-3.5"/>'),
  inbox: svg(
    '<path d="M2.5 9.5 4.25 3.5h7.5l1.75 6v3h-11z"/><path d="M2.5 9.5h3.25l.75 1.5h3l.75-1.5h3.25"/>',
  ),
  terminal: svg(
    '<rect x="2.5" y="3.5" width="11" height="9" rx="2"/><path d="m5.5 7 1.75 1.5L5.5 10M8.75 10.25H10.5"/>',
  ),
  warn: svg('<path d="M8 2.75 14 13H2z"/><path d="M8 6.75v2.75M8 11.25v.25"/>'),
  board: svg(
    '<rect x="2.5" y="3" width="11" height="10" rx="1.75"/><path d="M6.25 3v10M10 3v6.5"/>',
  ),
  arrowUp: svg('<path d="M8 12.75v-9.5M4.5 6.75 8 3.25l3.5 3.5"/>'),
  arrowDown: svg('<path d="M8 3.25v9.5M4.5 9.25 8 12.75l3.5-3.5"/>'),
  filter: svg('<path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3"/>'),
}

/** One drawing per status: a dashed ring (pending), a half-filled ring (in progress), a ring with
 * a dot (in review), a ring with a bar (blocked), a filled disc with a tick (done, archived). */
const STATUS_SVG: Record<Status, string> = {
  pending:
    '<circle class="ring" cx="7" cy="7" r="5.75" pathLength="24" stroke-dasharray="1.7 1.3"/>',
  progress:
    '<circle class="ring" cx="7" cy="7" r="5.75"/><path class="fill" d="M7 3.5a3.5 3.5 0 0 1 0 7z"/>',
  review:
    '<circle class="ring" cx="7" cy="7" r="5.75"/><circle class="fill" cx="7" cy="7" r="2.6"/>',
  blocked: '<circle class="ring" cx="7" cy="7" r="5.75"/><path class="bar" d="M4.4 7h5.2"/>',
  done: '<circle class="fill" cx="7" cy="7" r="6.5"/><path class="tick" d="m4.5 7.2 1.75 1.7 3.3-3.6"/>',
  archived: '<circle class="fill" cx="7" cy="7" r="6.5"/><path class="tick" d="M4.25 7h5.5"/>',
}

// A card's status comes from the board file; escaped like any other card field.
export const statusIcon = (status: Status): string =>
  `<span class="status-icon" data-status="${esc(status)}" title="${esc(STATUS_LABEL[status])}"><svg viewBox="0 0 14 14" aria-hidden="true">${STATUS_SVG[status] ?? ''}</svg></span>`

export const dot = (status: Status): string =>
  `<i class="dot" data-status="${esc(status)}" aria-hidden="true"></i>`

export const projectTag = (name: string): string =>
  `<span class="m-project" title="Project ${esc(name)}"><i class="sq" data-hue="${projectHue(name)}" aria-hidden="true"></i><span class="m-text">${esc(name)}</span></span>`

/** The phase a card belongs to, shown in the all-phases view. */
export const phaseTag = (n: number, phases: readonly Phase[]): string => {
  const name = phases.find((p) => p.n === n)?.name
  return `<span class="m-item m-phase" title="${esc(name ? `Phase ${n}, ${name}` : `Phase ${n}`)}"><span class="m-text">Phase ${n}</span></span>`
}

/** The ticket icon marks a ticket or issue, the link icon a GitHub ref or another URL, the file
 * icon any other ref (an old file path or text). */
const REF_ICON: Record<RefKind, string> = {
  ticket: ICON.ticket,
  github: ICON.link,
  url: ICON.link,
  plain: ICON.file,
}

/** A ref's icon and short label (ui/ref.ts). */
const refBody = (r: RefView): string =>
  `${REF_ICON[r.kind]}<span class="m-text">${esc(r.label)}</span>`

/** The detail's ref: a link to what it names, with the whole URL in its title, or plain text when
 * it names no URL. ui/app.ts opens the link in the browser. */
function refHtml(ref: string): string {
  const r = refView(ref)
  return r.href
    ? `<a class="m-item ref-link" href="${esc(r.href)}" title="${esc(r.href)}">${refBody(r)}</a>`
    : `<span class="m-item">${refBody(r)}</span>`
}

/** A card's ref on its line: a click filters the list to it. A span, since a button cannot sit in the
 * row's own button: the keyboard's way to the filter is the panel's Ticket field. */
const refFilter = (r: RefView): string =>
  `<span class="m-item m-ref" data-action="filter-ticket" data-value="${esc(r.label)}" title="${esc(`Filter by ${r.label}`)}">${refBody(r)}</span>`

export function modelTag(model: string | null): string {
  if (!model) return ''
  if (model === 'you') return `<span class="m-you" title="Your own task">${ICON.you}you</span>`
  const who =
    model === 'main'
      ? 'The session working the card does it itself'
      : `${/^[aeiou]/i.test(model) ? 'An' : 'A'} ${model} subagent`
  return `<span class="m-model" title="${esc(who)}">${esc(model)}</span>`
}

/** A size as a pill in its colour (`.m-size` in ui/app.css); `attrs` are trusted markup. */
const sizePill = (size: CardSize, attrs: string) =>
  `<span class="m-size" data-size="${size}"${attrs}>${size}</span>`

/** A card's size on its line; nothing for a card without one, or with a size the pages do not know. */
export function sizeTag(size: CardSize | null | undefined): string {
  return size && SIZES.includes(size) ? sizePill(size, ` title="Size ${size}"`) : ''
}

/** The choice that clears a card's size (the value ''). */
const NO_SIZE = 'No size'

/** The detail's size menu: the five sizes as their pills, then No size. Each pill is
 * hidden from screen readers, which read the option's label (ui/app.css hides it from sight). */
export function sizeMenuGroups(): MenuGroup[] {
  return [
    { items: SIZES.map((s) => ({ value: s, label: s, icon: sizePill(s, ' aria-hidden="true"') })) },
    { items: [{ value: '', label: NO_SIZE }] },
  ]
}

/** A card's right-click menu: Move to (the board's statuses, the card's own checked; Done opens a
 * dialog, so it ends in an ellipsis), then Send to agent (for a card that is not done or
 * archived, on a board the worker resolved) and Copy ID. Values are `move:<status>`, `send` and `copy`. */
export function cardMenuGroups(
  c: Pick<Card, 'status'>,
  statuses: readonly Status[],
  canSend: boolean,
): MenuGroup[] {
  const live = c.status !== 'done' && c.status !== 'archived'
  return [
    {
      label: 'Move to',
      items: statuses.map((st) => ({
        value: `move:${st}`,
        label: st === 'done' ? `${STATUS_LABEL[st]}…` : STATUS_LABEL[st],
        icon: `<span aria-hidden="true">${statusIcon(st)}</span>`,
      })),
    },
    {
      items: [
        ...(canSend && live ? [{ value: 'send', label: 'Send to agent…', icon: ICON.send }] : []),
        { value: 'copy', label: 'Copy ID', icon: ICON.copy },
      ],
    },
  ]
}

/** The card menu's footer: the card's size, one of XS to XL or No size pressed (No size for a card
 * without one). Left and Right step through it from any item. */
export function cardSizeFooter(
  c: Pick<Card, 'size'>,
  set: (size: CardSize | '') => void,
): MenuFooter {
  return {
    label: 'Size',
    value: c.size ?? '',
    options: [...SIZES.map((s) => ({ value: s, label: s })), { value: '', label: NO_SIZE }],
    set: (v) => {
      if (v === '' || SIZES.includes(v as CardSize)) set(v as CardSize | '')
    },
    said: (v) => (v ? `Size ${v}` : NO_SIZE),
  }
}

/** What the sort and filter controls show: the sort and filters in force (see `sortInForce` and
 * `filtersInForce`), whether sizes are on, which brings the Size field and the Size sort, the
 * models the Who toggles offer (see `whoChoices`), and the tickets the Ticket toggles offer (see
 * `ticketChoices`), null while several projects are in view. */
export type DisplayView = {
  sort: Sort
  filters: Filters
  sizes: boolean
  models: readonly string[]
  tickets: TicketChoices | null
}

const fieldLabel = (by: SortField): string => SORT_FIELDS.find((f) => f.id === by)?.label ?? 'ID'

/** The order a sort puts first, in words: `Smallest first`. */
export function orderText(s: Sort): string {
  const [up, down] =
    s.by === 'id'
      ? ['Lowest', 'Highest']
      : s.by === 'size'
        ? ['Smallest', 'Largest']
        : ['Oldest', 'Newest']
  return `${s.desc ? down : up} first`
}

/** The sizes checked, smallest first, then No size: `XS, S, No size`. */
export const sizesText = (sizes: readonly (CardSize | '')[]): string =>
  [...SIZES.filter((s) => sizes.includes(s)), ...(sizes.includes('') ? [NO_SIZE] : [])].join(', ')

/** The models checked, in the Who toggles' order: `you, opus, No model`. */
export const whoText = (who: readonly string[]): string =>
  whoChoices([], who)
    .map((m) => m || 'No model')
    .join(', ')

/** Whether anything is set: a filter, or a sort other than ID ascending. */
export const displayActive = (d: DisplayView): boolean =>
  !isDefaultSort(d.sort) || isFiltering(d.filters)

const pressed = (on: boolean) => ` aria-pressed="${on}"`

/** A toggle of a filter field: `value` is a size, a model or a ticket, '' for None; `body` is trusted markup. */
const toggle = (action: string, value: string, on: boolean, body: string, pill = '') =>
  `<button class="dp-tog${pill ? ' dp-pill' : ''}" type="button" data-action="${action}" data-value="${esc(value)}"${pill ? ` data-size="${pill}"` : ''}${pressed(on)}>${body}</button>`

/** A filter field: its name with a Clear link while it has picks, then its toggles and a line under
 * them, if any (`note`), as one group. */
const field = (
  key: 'size' | 'who' | 'ticket',
  label: string,
  picked: boolean,
  toggles: string,
  note = '',
) =>
  `<div class="dp-field" role="group" aria-labelledby="dp-${key}-label"><div class="dp-field-head"><span class="dp-label" id="dp-${key}-label">${label}</span>${picked ? `<button class="link-btn dp-clear" type="button" data-action="clear-${key}" aria-label="Clear ${label}">Clear</button>` : ''}</div><div class="dp-toggles">${toggles}</div>${note && `<p class="dp-note">${note}</p>`}</div>`

/** The Ticket field: a toggle per ticket shown, then the one that opens the rest in place. Nothing
 * without a ticket to offer. */
function ticketField(t: TicketChoices | null, picked: readonly string[]): string {
  if (!t?.shown.length) return ''
  const toggles = t.shown.map((x) =>
    toggle(
      'toggle-ticket',
      x,
      picked.includes(x),
      `${ICON.ticket}<span class="m-text" title="${esc(x)}">${esc(x)}</span>`,
    ),
  )
  const more = t.more
    ? `<button class="link-btn dp-more" type="button" data-action="more-tickets" aria-expanded="${t.open}">${t.open ? 'Show fewer' : `+${t.more} more`}</button>`
    : ''
  return field(
    'ticket',
    'Ticket',
    picked.length > 0,
    toggles.join('') + more,
    'For any other, click the ticket on a card.',
  )
}

/** The sort and filter panel: the sort's field (a segmented control) and its direction, the Size
 * toggles (while sizes are on), the Who toggles, the Ticket toggles (in one project) and the Ready to
 * start switch, then a line on what is kept and the Reset button. Every control is a button in the Tab order; each row is a group. */
export function displayPanelHtml(d: DisplayView): string {
  const f = d.filters
  const order = orderText(d.sort)
  const fields = sortFieldsFor(d.sizes)
    .map(
      (x) =>
        `<button class="menu-seg-opt" type="button" data-action="sort-by" data-value="${x.id}"${pressed(x.id === d.sort.by)}>${x.label}</button>`,
    )
    .join('')
  const sort = `<div class="dp-row"><span class="dp-label" id="dp-sort-label">Sort</span><div class="dp-sort"><div class="menu-seg dp-seg" role="group" aria-labelledby="dp-sort-label">${fields}</div><button class="dp-dir" type="button" data-action="sort-flip" aria-label="${order}" title="${order}">${d.sort.desc ? ICON.arrowDown : ICON.arrowUp}</button></div></div>`
  const sizes = d.sizes
    ? field(
        'size',
        'Size',
        f.sizes.length > 0,
        SIZES.map((s) => toggle('toggle-size', s, f.sizes.includes(s), s, s)).join('') +
          toggle('toggle-size', '', f.sizes.includes(''), 'None'),
      )
    : ''
  const who = field(
    'who',
    'Who',
    f.who.length > 0,
    d.models
      .map((m) =>
        toggle(
          'toggle-who',
          m,
          f.who.includes(m),
          m === 'you' ? `${ICON.you}you` : esc(m || 'None'),
        ),
      )
      .join(''),
  )
  const ready = `<div class="dp-row"><label class="dp-label" for="dp-ready">Ready to start</label><button class="switch" type="button" id="dp-ready" role="switch" aria-checked="${f.ready}" data-action="ready" title="Only cards whose dependencies are all done or in review"></button></div>`
  return `${sort}${sizes}${who}${ticketField(d.tickets, f.tickets)}${ready}<div class="dp-foot"><span class="dp-note">Each project keeps its own filters.</span><button class="link-btn" type="button" data-action="reset-display"${displayActive(d) ? '' : ' disabled'}>Reset</button></div>`
}

/** The chips, in their order: one per choice set. */
export type ChipKey = 'sort' | 'size' | 'who' | 'ticket' | 'ready'
export const chipKeys = (d: DisplayView): ChipKey[] =>
  (['sort', 'size', 'who', 'ticket', 'ready'] as const).filter((k) =>
    k === 'sort'
      ? !isDefaultSort(d.sort)
      : k === 'size'
        ? d.filters.sizes.length > 0
        : k === 'who'
          ? d.filters.who.length > 0
          : k === 'ticket'
            ? d.filters.tickets.length > 0
            : d.filters.ready,
  )

/** Where focus goes once chip `dropped` is gone: the chip after it still shown, else Clear while any
 * chip is, else the sort and filter button. */
export function focusAfterDrop(
  before: readonly ChipKey[],
  dropped: ChipKey,
  after: readonly ChipKey[],
): ChipKey | 'clear' | 'toggle' {
  const next = before.slice(before.indexOf(dropped) + 1).find((k) => after.includes(k))
  return next ?? (after.length ? 'clear' : 'toggle')
}

/** One chip: its text (trusted markup), which opens the panel, then its x. `name` is what a screen
 * reader calls it. */
const chip = (key: ChipKey, body: string, name: string) =>
  `<span class="chip" data-chip="${key}"><button class="chip-btn" type="button" data-action="open-display" data-value="${key}" aria-haspopup="dialog" aria-label="${esc(name)}">${body}</button><button class="chip-x" type="button" data-action="drop-${key}" aria-label="${esc(`Remove ${name}`)}" title="Remove">${ICON.close}</button></span>`

/** The chips of what is set, one per choice, then Clear; '' while nothing is. The sort's reads
 * `Sort: Size` and its direction's arrow. */
export function chipsHtml(d: DisplayView): string {
  const f = d.filters
  const plain = (key: ChipKey, text: string) => chip(key, esc(text), text)
  const by = fieldLabel(d.sort.by)
  const make: Record<ChipKey, () => string> = {
    sort: () =>
      chip(
        'sort',
        `Sort: ${by}${(d.sort.desc ? ICON.arrowDown : ICON.arrowUp).replace('class="i"', 'class="i chip-arrow"')}`,
        `Sort: ${by}, ${orderText(d.sort).toLowerCase()}`,
      ),
    size: () => plain('size', `Size ${sizesText(f.sizes)}`),
    who: () => plain('who', `Who ${whoText(f.who)}`),
    ticket: () => plain('ticket', `Ticket ${f.tickets.join(', ')}`),
    ready: () => plain('ready', 'Ready to start'),
  }
  const chips = chipKeys(d)
    .map((k) => make[k]())
    .join('')
  if (!chips) return ''
  return `<div class="chips" role="group" aria-label="Sort and filters">${chips}<button class="link-btn chip-clear" type="button" data-action="reset-display">Clear</button></div>`
}

const STATE_LABEL = { working: 'Working', 'needs-you': 'Needs you', idle: 'Idle' } as const

/** A live session's state: a dot and a word. Nothing for a closed session, or one whose state is
 * unknown. */
export function agentChip(r: SessionRow | null): string {
  const st = r?.live?.state
  if (!r || !st || !isLive(st)) return ''
  const label = STATE_LABEL[st as keyof typeof STATE_LABEL]
  return `<span class="m-agent" data-state="${st}" title="${esc(`${sessionName(r.session)} ${st === 'needs-you' ? 'needs you' : `is ${label.toLowerCase()}`}`)}"><i class="a-dot" aria-hidden="true"></i>${label}</span>`
}

/** A card whose live session asks the person something. */
const needsYou = (c: Card, live?: LiveSessions) => liveSession(c, live)?.live?.state === 'needs-you'

export function depsChip(all: readonly Card[], c: Card): string {
  const open = unmetDeps(all, c)
  if (!open.length) return ''
  if (depsInReview(all, c))
    return `<span class="m-deps" data-review title="In review: ${esc(open.join(', '))}">${ICON.link}deps in review</span>`
  const done = c.deps.length - open.length
  return `<span class="m-deps" title="Waiting on ${esc(open.join(', '))}">${ICON.link}deps ${done}/${c.deps.length}</span>`
}

/** What a card's line shows besides its own fields: its project, its phase in the all-phases view,
 * the live state of its sessions, and its size while sizes are on. */
export type MetaOpts = {
  project?: boolean
  phases?: readonly Phase[]
  live?: LiveSessions
  sizes?: boolean
}

/** The two lines under a title, on every card, empty or not, so that a card's height depends only
 * on its title. The first says who works the card and how it stands: the model, a deps chip while
 * a dependency is not done (red, or purple when every one left is in review), and the live state
 * of the session the card is on. The second says what it points at: project, phase, ref and repo,
 * with the size at its right end. Neither line wraps: ui/app.css sets the order in which items
 * give way. */
export function metaHtml(all: readonly Card[], c: Card, opts: MetaOpts = {}): string {
  const who = [modelTag(c.model), depsChip(all, c), agentChip(liveSession(c, opts.live))]
  const where = [
    opts.project !== false ? projectTag(c.project) : '',
    opts.phases && c.phase != null ? phaseTag(c.phase, opts.phases) : '',
    c.ref ? refFilter(refView(c.ref)) : '',
    c.repo
      ? `<span class="m-item m-repo" title="Repo ${esc(c.repo)}">${ICON.repo}<span class="m-text">${esc(c.repo)}</span></span>`
      : '',
    opts.sizes ? sizeTag(c.size) : '',
  ]
  const line = (items: string[]) => `<span class="meta-line">${items.join('')}</span>`
  return `<span class="meta">${line(who)}${line(where)}</span>`
}

const finished = (s: Status) => s === 'done' || s === 'archived'

/** A sidebar row: the whole row opens the card. */
export function rowHtml(all: readonly Card[], c: Card, opts: MetaOpts = {}): string {
  return `<button class="row${finished(c.status) ? ' is-done' : ''}${needsYou(c, opts.live) ? ' is-attn' : ''}" type="button" data-open="${esc(c.id)}" title="${esc(c.title)}">${statusIcon(c.status)}<span class="row-main"><span class="row-top"><span class="row-title">${esc(c.title)}</span><span class="row-id">${esc(c.id)}</span></span>${metaHtml(all, c, opts)}</span></button>`
}

/** A board card: the whole card opens it. */
export function cardHtml(
  all: readonly Card[],
  c: Card,
  opts: MetaOpts & { open?: boolean; pending?: boolean } = {},
): string {
  const cls = [
    'card',
    finished(c.status) ? 'is-done' : '',
    opts.open ? 'is-open' : '',
    opts.pending ? 'is-pending' : '',
    needsYou(c, opts.live) ? 'is-attn' : '',
  ]
    .filter(Boolean)
    .join(' ')
  return `<button class="${cls}" type="button" data-open="${esc(c.id)}" title="${esc(c.title)}"${opts.open ? ' aria-current="true"' : ''}${opts.pending ? ' aria-busy="true"' : ''}><span class="card-head">${statusIcon(c.status)}<span class="card-title">${esc(c.title)}</span><span class="card-id">${esc(c.id)}</span></span>${metaHtml(all, c, opts)}</button>`
}

export function moreButton(
  status: Status,
  hidden: number,
  total: number,
  showAll: boolean,
): string {
  if (!showAll && hidden <= 0) return ''
  if (showAll && total <= DONE_LIMIT) return ''
  return `<button class="more" type="button" data-more="${status}">${showAll ? `Show newest ${DONE_LIMIT}` : `Show all ${total}`}</button>`
}

/** A status group of the sidebar list: a header that folds the group (chevron, dot, label and
 * count), then its rows while open. */
export function groupHtml(
  all: readonly Card[],
  status: Status,
  list: readonly Card[],
  opts: MetaOpts & { showAll: boolean; project: boolean; collapsed?: boolean },
): string {
  const open = !opts.collapsed
  const head = `<h3 class="group-title"><button class="group-head" type="button" data-group="${status}" aria-expanded="${open}"><span class="chev">${ICON.chevron}</span>${dot(status)}<span>${STATUS_LABEL[status]}</span><span class="n">${list.length}</span></button></h3>`
  if (!open) return `<section class="group is-collapsed" data-status="${status}">${head}</section>`
  const { shown, hidden } = capped(status, list, opts.showAll)
  return `<section class="group" data-status="${status}">${head}<div class="group-items">${shown.map((c) => rowHtml(all, c, opts)).join('')}</div>${moreButton(status, hidden, list.length, opts.showAll)}</section>`
}

export type ColumnOpts = {
  showAll: boolean
  project: boolean
  /** Set in the all-phases view: each card shows its phase. */
  phases?: readonly Phase[]
  live?: LiveSessions
  sizes?: boolean
  openId: string | null
  /** A dropped card whose write is running, shown first. */
  pendingId?: string | null
  collapsed?: boolean
  /** The column's count when its cards are not loaded yet (a done or archived column before the
   * archive loads), with `loading` while it is open. */
  count?: number
  loading?: boolean
}

/** A kanban column: a header that folds it (chevron, dot, name and count), then its cards. Folded,
 * it keeps its width and header, its cards give way to one box that unfolds it, and it still takes
 * drops. */
export function columnHtml(
  all: readonly Card[],
  status: Status,
  list: readonly Card[],
  opts: ColumnOpts,
): string {
  const label = STATUS_LABEL[status]
  const open = !opts.collapsed
  const n = opts.count ?? list.length
  const head = `<h2 class="column-title"><button class="column-head" type="button" data-fold="${status}" aria-expanded="${open}" title="${open ? 'Fold' : 'Unfold'} ${label}"><span class="chev">${ICON.chevron}</span>${dot(status)}<span>${label}</span><span class="n">${n}</span></button></h2>`
  if (!open) {
    return `<section class="column is-collapsed" data-status="${status}" aria-label="${label}, folded">${head}<div class="column-items"><button class="column-empty column-folded" type="button" data-fold="${status}" aria-label="Unfold ${label}">${n} ${n === 1 ? 'card' : 'cards'} hidden</button></div></section>`
  }
  const lead = list.filter((c) => c.id === opts.pendingId)
  const { shown, hidden } = capped(
    status,
    list.filter((c) => !lead.includes(c)),
    opts.showAll,
  )
  const items = [
    ...lead.map((c) =>
      cardHtml(all, c, {
        project: opts.project,
        phases: opts.phases,
        live: opts.live,
        sizes: opts.sizes,
        open: c.id === opts.openId,
        pending: true,
      }),
    ),
    ...shown.map((c) =>
      cardHtml(all, c, {
        project: opts.project,
        phases: opts.phases,
        live: opts.live,
        sizes: opts.sizes,
        open: c.id === opts.openId,
      }),
    ),
  ]
  const body = items.length
    ? items.join('')
    : opts.loading && n
      ? SKELETON_CARD.repeat(Math.min(n, 3))
      : '<p class="column-empty">No cards</p>'
  return `<section class="column" data-status="${status}" aria-label="${label}"${opts.loading && n ? ' aria-busy="true"' : ''}>${head}<div class="column-items">${body}</div>${moreButton(status, hidden, list.length - lead.length, opts.showAll)}</section>`
}

/** The progress bar split by status, `N of M done · P%`, and a legend with counts: the active
 * `cards` and the archive's `rows` in scope. */
export function summaryHtml(cards: readonly Card[], rows: readonly TallyRow[] = []): string {
  const p = progress(cards, rows)
  const present = BAR_ORDER.filter((s) => p.counts[s] > 0)
  const segs = present
    .map(
      (s) =>
        `<span class="seg" data-status="${s}" data-n="${p.counts[s]}" title="${STATUS_LABEL[s]}: ${p.counts[s]}"></span>`,
    )
    .join('')
  const legend = present
    .map((s) => `<span class="lg" title="${STATUS_LABEL[s]}">${dot(s)}${p.counts[s]}</span>`)
    .join('')
  if (!p.total)
    return `<div class="summary"><div class="bar"></div><div class="summary-line"><span class="summary-text">No cards yet. Ask an agent to add some.</span></div></div>`
  const label = `${p.done} of ${p.total} done, ${p.percent}%`
  return `<div class="summary"><div class="bar" role="img" aria-label="${label}">${segs}</div><div class="summary-line"><span class="summary-text">${p.done} of ${p.total} done <span class="sep">·</span> ${p.percent}%</span><span class="legend">${legend}</span></div></div>`
}

export function tabsHtml(active: Tab, counts: Record<Tab, number>): string {
  return `<div class="tabs" role="tablist" aria-label="Show">${TABS.map((t) => `<button class="tab" type="button" role="tab" data-tab="${t.id}" aria-selected="${t.id === active}">${t.label}<span class="n">${counts[t.id]}</span></button>`).join('')}</div>`
}

/** The project picker: a menu button (ui/menu.ts) whose list app.ts builds from `projectMenuGroups`.
 * `unpicked`: no project is chosen yet (the panel on a workspace that follows none), so it asks for one
 * instead of reading "All projects". */
export function projectPickerHtml(current: string, unpicked: boolean = false): string {
  const mark =
    current && !unpicked
      ? `<i class="sq" data-hue="${projectHue(current)}" aria-hidden="true"></i>`
      : ''
  const label = unpicked ? 'Pick a project' : current || 'All projects'
  return `<button class="picker${unpicked ? ' is-unpicked' : ''}" type="button" id="project" data-menu="project" aria-haspopup="listbox" aria-expanded="false" aria-label="Project: ${esc(label)}" title="Project">${mark}<span class="picker-label">${esc(label)}</span>${ICON.chevron}</button>`
}

/** The value the project menu gives "All projects". */
export const ALL_PROJECTS = '*'

/** The project menu: All projects, then each project with its mark. */
export function projectMenuGroups(projects: readonly string[]): MenuGroup[] {
  return [
    {
      items: [
        { value: ALL_PROJECTS, label: 'All projects', icon: ICON.board },
        ...projects.map((p) => ({
          value: p,
          label: p,
          icon: `<i class="sq" data-hue="${projectHue(p)}"></i>`,
        })),
      ],
    },
  ]
}

/** The header's title: the board's name, then the project picker while the board has more than one
 * project. On a board with phases the name is a button that shows every phase at once, pressed
 * while it does. */
export function titleHtml(
  board: { name: string; file: string } | null,
  projects: readonly string[],
  current: string,
  phases?: { all: boolean },
  unpicked: boolean = false,
): string {
  if (!board) return `<span class="board-name is-none">No board</span>`
  const inner = `${ICON.board}<span class="board-name-text">${esc(board.name)}</span>`
  const name = phases
    ? `<button class="board-name is-toggle" type="button" data-action="all-phases" aria-pressed="${phases.all}" title="${esc(board.file)}: show all phases">${inner}</button>`
    : `<span class="board-name" title="${esc(board.file)}">${inner}</span>`
  // Waiting for a pick, the picker shows whatever the count: the message points at it.
  return projects.length > 1 || unpicked
    ? `${name}<span class="crumb-sep" aria-hidden="true">/</span>${projectPickerHtml(current, unpicked)}`
    : name
}

/** The phase row: one step per phase, a status icon and its number (the name too in the tab). The
 * step's shape and its label carry the state; the selected one is marked and `aria-selected`. */
export function phaseStepsHtml(
  steps: readonly PhaseStep[],
  choice: PhaseChoice,
  wide: boolean,
): string {
  const tabbable =
    choice === 'all' ? (steps.find((p) => p.state === 'current') ?? steps[0])?.n : choice
  const icon = { done: 'done', current: 'progress', todo: 'pending' } as const
  const label = (p: PhaseStep) =>
    `Phase ${p.n}, ${p.name}, ${PHASE_STATE_LABEL[p.state].toLowerCase()}, ${p.done} of ${p.total} done`
  const items = steps.map(
    (p) =>
      `<button class="ph" type="button" role="tab" data-phase="${p.n}" data-state="${p.state}" aria-selected="${p.n === choice}" tabindex="${p.n === tabbable ? 0 : -1}" aria-label="${esc(label(p))}" title="${esc(label(p))}"><span class="ph-head">${statusIcon(icon[p.state])}<span class="ph-n">${p.n}</span>${wide ? `<span class="ph-name">${esc(p.name)}</span>` : ''}</span></button>`,
  )
  return `<div class="ph-track${wide ? ' is-wide' : ''}" role="tablist" aria-label="Phase">${items.join('')}</div>`
}

/** The picked phase's progress, full width under the steps: `n · name`, a Current tag, the done
 * count and the status counts. `all` reads "All phases". */
export function phaseBarHtml(
  cards: readonly Card[],
  choice: PhaseChoice,
  steps: readonly PhaseStep[],
  wide: boolean,
  rows: readonly TallyRow[] = [],
): string {
  const p = progressOf(cards, rows)
  const present = BAR_ORDER.filter((s) => p.counts[s] > 0)
  const segs = present
    .map(
      (s) =>
        `<span class="seg" data-status="${s}" data-n="${p.counts[s]}" title="${STATUS_LABEL[s]}: ${p.counts[s]}"></span>`,
    )
    .join('')
  const legend = present
    .map((s) => `<span class="lg" title="${STATUS_LABEL[s]}">${dot(s)}${p.counts[s]}</span>`)
    .join('')
  const step = choice === 'all' ? null : steps.find((s) => s.n === choice)
  const name = step ? `${step.n} <span class="sep">·</span> ${esc(step.name)}` : 'All phases'
  const tag = step?.state === 'current' ? '<span class="ph-tag">Current</span>' : ''
  const aria = `${step ? `Phase ${step.n} ${step.name}` : 'All phases'}, ${p.done} of ${p.total} done, ${p.percent}%`
  const count = `<span class="summary-text">${p.done} of ${p.total} done <span class="sep">·</span> ${p.percent}%</span>`
  const title = `<span class="ph-caption-name">${name}</span>${tag}`
  const bar = `<div class="bar" role="img" aria-label="${esc(aria)}">${segs}</div>`
  const legendHtml = `<span class="legend">${legend}</span>`
  return wide
    ? `<div class="ph-sel is-wide"><div class="ph-sel-line"><span class="ph-sel-title">${title}</span>${count}${legendHtml}</div>${bar}</div>`
    : `<div class="ph-sel"><div class="ph-caption">${title}</div>${bar}<div class="summary-line">${count}${legendHtml}</div></div>`
}

/** Both parts of a phase header: the step row and the picked phase's bar. */
export const phasesHtml = (
  cards: readonly Card[],
  steps: readonly PhaseStep[],
  choice: PhaseChoice,
  wide: boolean,
  rows: readonly TallyRow[] = [],
): string => phaseStepsHtml(steps, choice, wide) + phaseBarHtml(cards, choice, steps, wide, rows)

/** Whether the no-board screen's steps stand in for the setup card: a local workspace with no board.
 * `loaded` is whether the board read has answered. */
export function noBoardSteps(
  loaded: boolean,
  hasBoard: boolean,
  workspace: { local: boolean } | null,
): boolean {
  return loaded && !hasBoard && !!workspace?.local
}

/** The step that has an agent make the board: what to ask, and the folder it goes in. */
function askStepHtml(root: string, numbered: boolean): string {
  const path = `<span class="path">${esc(root.replace(/^\/home\/[^/]+/, '~'))}</span>`
  const asks =
    '<p class="empty-ask">“Make cards from docs/plan.md”</p><p class="empty-ask">“Add a card for the login bug”</p>'
  return numbered
    ? `<li class="step"><h3 class="step-title">Ask an agent to track the work</h3><p class="step-text">It creates the board in ${path}. For example:</p><div class="step-asks">${asks}</div></li>`
    : `<p class="empty-sub">Ask an agent to track the work. It creates the board in ${path}. For example:</p>${asks}`
}

/** A workspace with no board at or above it. Boards are made by agents, so a local workspace gets
 * steps that lead to asking one: while agents are offered (`agentsOffered`), first Turn on (as the
 * setup card's, which this stands in for), then the ask. Otherwise only the ask. */
export function noBoardHtml(
  workspace: { name: string; root: string; local: boolean } | null,
  agents: AgentsState | null = null,
  busy = false,
  error = '',
): string {
  if (!workspace)
    return `<div class="empty">${ICON.board}<p class="empty-title">No workspace in focus</p><p class="empty-sub">Open a workspace to see its board.</p></div>`
  if (!workspace.local)
    return `<div class="empty">${ICON.board}<p class="empty-title">${esc(workspace.name)} is on another host</p><p class="empty-sub">Boards are local only: open a workspace on this machine to see its board.</p></div>`
  const head = `<div class="empty no-board" tabindex="-1">${ICON.board}<p class="empty-title">${esc(workspace.name)} has no board yet</p>`
  if (!agents || !agentsOffered(agents)) return `${head}${askStepHtml(workspace.root, false)}</div>`
  const turnOn = agents.problem
    ? `<p class="step-problem">${esc(agents.problem)}</p>`
    : `<button class="btn primary" type="button" data-action="agents-on"${busy ? ' disabled' : ''}>Turn on</button>`
  const failed = error ? `<p class="step-error" role="alert">${esc(error)}</p>` : ''
  return `${head}<ol class="steps"><li class="step"><h3 class="step-title">Let agents use your boards</h3><p class="step-text">Turning this on writes a skill for Claude Code, Codex, Gemini CLI and other agents that read skills, so they can make and fill boards when you ask them to track work.</p>${failed}${turnOn}</li>${askStepHtml(workspace.root, true)}</ol></div>`
}

/** How many tied projects the message names before it counts the rest. */
const TIED_NAMED = 3

/** The panel on a workspace whose repo picks no project of the board: no card names it (`tied`
 * empty), or several projects name it equally often. The list waits for a pick from the menu. */
export function noFollowHtml(repo: string | null, tied: readonly string[]): string {
  let title = 'No project matches this workspace'
  let why = ''
  if (tied.length > 1 && repo) {
    title = 'Several projects match this workspace'
    const names = tied.slice(0, TIED_NAMED).map(esc)
    if (tied.length > TIED_NAMED) names.push(`${tied.length - TIED_NAMED} more`)
    why = `<code>${esc(repo)}</code> is named as often by ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}. `
  }
  return `<div class="empty is-follow">${ICON.repo}<p class="empty-title">${title}</p><p class="empty-sub">${why}Pick one from the menu above.</p></div>`
}

/** A failed load offers a retry; a failed write keeps its draft, so its message is only dismissed. */
/** The skills folders the skill goes in, as the person would look for them: Claude Code's, and the
 * one most other agents read. */
const SKILLS_DIRS = ['~/.claude/skills', '~/.agents/skills']

/** What the skill has agents do, as the agents line's tooltip says it, one point a line. */
const SKILL_TIP = [
  `A skill in ${SKILLS_DIRS[0]}/agent-kanban for Claude Code, and the same in ${SKILLS_DIRS[1]}/agent-kanban for Codex, Gemini CLI, Copilot CLI, OpenCode, Cursor and other agents that read skills. With it, an agent:`,
  '• adds cards when you ask it to track work',
  '• works a card when you name its id, moving it and adding notes',
  '• offers a card when work is left for later',
  '• checks the board before chasing a problem a card may cover',
].join('\n')

/** Whether the panel offers to turn agents on (the Turn on step, or the problem in its place): the
 * worker answered and agents do not know about the boards. Not when no folder can take the skill
 * while agents still read a copy Agent Kanban cannot reach: the footer names that copy. */
export function agentsOffered(agents: AgentsState | null): boolean {
  return !!agents && !agents.on && !(agents.problem && agents.stranded?.length)
}

/** Whether the panel shows its setup card: agents are offered and the person has not chosen yet. */
export function setupShown(agents: AgentsState | null): boolean {
  return agentsOffered(agents) && !agents?.asked
}

/** The panel's first-run card that offers the agent skill, near the top. A problem takes the place of
 * Turn on; a failed press shows its message here, and the footer leaves it out then. Empty when it is
 * not shown. */
export function setupHtml(agents: AgentsState | null, busy: boolean, error: string): string {
  if (!agents || !setupShown(agents)) return ''
  const off = busy ? ' disabled' : ''
  const turnOn = agents.problem
    ? `<p class="setup-problem">${esc(agents.problem)}</p>`
    : `<button class="btn primary" type="button" data-action="agents-on"${off}>Turn on</button>`
  const failed = error ? `<p class="setup-error" role="alert">${esc(error)}</p>` : ''
  return `<section class="setup" aria-labelledby="setup-title"><h2 class="setup-title" id="setup-title">Let agents use your boards</h2><p class="setup-text">In Claude Code, Codex, Gemini CLI and other agents that read skills, asking to “track this” or to “work web-12” reaches the board. Turning this on writes one skill in <code>${SKILLS_DIRS[0]}</code> and <code>${SKILLS_DIRS[1]}</code>, which the switch at the bottom of the panel removes.</p>${failed}<div class="setup-actions">${turnOn}<button class="btn ghost" type="button" data-action="agents-later"${off}>Not now</button></div></section>`
}

const SKILL_NOTE = 'Send to agent and the kanban CLI still work without it.'

/** The panel's footer, at the bottom of the panel: when the board was updated, only while cards
 * are listed (`listed`), then whether agents know about the boards (Agent Kanban's agent skill),
 * with a switch that adds or removes the skill, in every state, and below it each copy agents still
 * read that the switch cannot reach and the agents left out, if any. With no switch, the first such
 * copy takes the agents line's place, since agents do know about the boards then. Nothing for the
 * agents line until the worker answers. */
export function footHtml(
  updated: string,
  listed: boolean,
  agents: AgentsState | null,
  busy: boolean,
  error: string,
): string {
  const parts = updated && listed ? [`<div class="foot-time">${esc(updated)}</div>`] : []
  const failed =
    error && !setupShown(agents) ? `<p class="foot-error" role="alert">${esc(error)}</p>` : ''
  const lines = (texts: string[]) => texts.map((t) => `<p class="foot-gap">${esc(t)}</p>`)
  const gap = agents?.gap ? [agents.gap] : []
  if (agents?.problem) {
    const [read, ...more] = agents.stranded ?? []
    parts.push(
      `<div class="foot-agents is-off" title="Agent Kanban writes its skill only in ${SKILLS_DIRS.join(' and ')}, inside your home folder, and never over something else">${ICON.agent}<span class="foot-agents-text">${read !== undefined ? esc(read) : `Agents don't know about your boards: ${esc(agents.problem)}`}</span></div>`,
      ...lines([...more, ...gap]),
    )
  } else if (agents) {
    const [text, action, tip] = agents.on
      ? [
          'Agents know about your boards',
          'agents-off',
          'Removes the skill: agents stop adding or working cards on their own. Cards sent with Send to agent still work, since the message carries the instructions.',
        ]
      : [
          "Agents don't know about your boards: they won't add or work cards",
          'agents-on',
          'Adds the skill, so your agents can keep your boards in any session: when you ask them to track work, name a card or mention your board.',
        ]
    parts.push(
      `<div class="foot-agents${agents.on ? '' : ' is-off'}">${ICON.agent}<span class="foot-agents-text" id="foot-agents-text" title="${esc(agents.on ? SKILL_TIP : `${SKILL_TIP}\n\n${SKILL_NOTE}`)}">${text}</span><button class="switch foot-switch" type="button" role="switch" aria-checked="${agents.on}" aria-labelledby="foot-agents-text" data-action="${action}" title="${esc(tip)}"${busy ? ' disabled' : ''}></button></div>`,
    )
    parts.push(...lines([...(agents.stranded ?? []), ...gap]))
  }
  return parts.join('') + failed
}

/** Whether the footer's switch gets focus after a repaint. A press repaints the switch (disabled
 * while the write runs, then turned the other way), which drops its focus: the wish to keep it
 * (`pending`) lasts until the switch can take it, and ends when focus is moved to something
 * else. */
export function footFocus(
  active: 'button' | 'body' | 'other',
  pending: boolean,
  enabled: boolean,
): { focus: boolean; pending: boolean } {
  const want = active === 'button' || (pending && active === 'body')
  return { focus: want && enabled, pending: want && !enabled }
}

export function errorHtml(message: string, action: 'retry' | 'dismiss'): string {
  const button =
    action === 'retry'
      ? '<button class="link-btn" type="button" data-action="retry">Retry</button>'
      : `<button class="icon-btn sm" type="button" data-action="dismiss" aria-label="Dismiss" title="Dismiss">${ICON.close}</button>`
  return `<div class="error" role="alert">${ICON.warn}<span class="error-text">${esc(message)}</span>${button}</div>`
}

/** A card's place while it loads. */
const SKELETON_CARD =
  '<div class="sk-card"><span class="sk sk-line"></span><span class="sk sk-line sk-mid"></span><span class="sk sk-line sk-short"></span></div>'

export function skeletonHtml(kind: 'rows' | 'columns'): string {
  const row = (w: number) =>
    `<div class="sk-row"><span class="sk sk-icon"></span><span class="sk-lines"><span class="sk sk-line" data-w="${w}"></span><span class="sk sk-line sk-short"></span></span></div>`
  if (kind === 'rows')
    return `<div class="skeleton" aria-busy="true" aria-label="Loading board"><span class="sk sk-head"></span>${[92, 70, 84, 60, 88, 74].map(row).join('')}</div>`
  return `<div class="columns skeleton" aria-busy="true" aria-label="Loading board">${[3, 2, 1, 1, 3].map((n) => `<div class="column"><span class="sk sk-head"></span>${SKELETON_CARD.repeat(n)}</div>`).join('')}</div>`
}

/** The list's empty state: for a search, for filters (`filtered`) that hide every card, or for
 * the tab's statuses (`tab`, null for the board without cards). */
export function emptyHtml(tab: Tab | null, query: string, filtered = false): string {
  if (query.trim()) {
    return `<div class="empty">${ICON.search}<p class="empty-title">No cards match “${esc(query.trim())}”</p><button class="link-btn" type="button" data-action="clear-search">Clear search</button></div>`
  }
  if (filtered) {
    return `<div class="empty">${ICON.filter}<p class="empty-title">No cards match the filters</p><button class="link-btn" type="button" data-action="clear-filters">Clear filters</button></div>`
  }
  const text: Record<Tab, [string, string]> = {
    active: ['Nothing in flight', 'Cards in progress, in review or blocked show here.'],
    next: ['Nothing waiting', 'Pending cards show here.'],
    done: ['Nothing done yet', 'Closed cards show here, newest first.'],
    all: ['No cards yet', 'Ask an agent to make some, for example:'],
  }
  const [title, sub] = text[tab ?? 'all']
  const ask =
    (tab ?? 'all') === 'all'
      ? '<p class="empty-ask">“Make cards from docs/plan.md”</p><p class="empty-ask">“Turn this ticket into cards”</p>'
      : ''
  return `<div class="empty">${ICON.inbox}<p class="empty-title">${title}</p><p class="empty-sub">${sub}</p>${ask}</div>`
}

export type DetailState = {
  busy: boolean
  /** The write in flight, so its button shows the spinner. */
  pending: 'move' | 'size' | 'note' | 'close' | null
  noteDraft: string
  /** `Ctrl` or `⌘`, for the key hints. */
  mod: string
  surface: 'sidebar' | 'tab'
  /** The board's own statuses, in column order: the status control offers only these. */
  statuses: readonly Status[]
  /** The phases of the card's project, so the Phase row names the phase. */
  phases?: readonly Phase[]
  /** Sizes are on: the Size row shows the card's size and opens the size menu. */
  sizes?: boolean
  /** Send to agent: offered on a card of a board the worker resolved. */
  canSend: boolean
  /** The board's file: with the card id and the note's index, the key of its rendered Markdown. */
  board?: string
  /** The find bar, when open: its query. The count is written by the page once the card is drawn. */
  find?: { query: string } | null
  /** The description is taller than DESC_FOLD_PX: measured by the page once it is drawn. */
  descLong?: boolean
  /** A long description shown in full, until the card's detail closes. */
  descOpen?: boolean
  /** The live state of the board's sessions (`kanban.sessions`). */
  live?: LiveSessions
  /** Every earlier session listed, not only the newest SESSIONS_SHOWN, until the detail closes. */
  sessionsOpen?: boolean
  /** The agent session id of a Resume in flight. */
  resuming?: string | null
  /** The agent session id just copied, whose icon shows a tick for a moment. */
  copied?: string | null
  /** The notes' images by path (ui/images.ts); one it does not hold is still loading. */
  image?: (path: string) => ImageState | undefined
}

/** The height a long description folds to, in px (ui/app.css, .d-desc-body.is-folded). */
export const DESC_FOLD_PX = 120

const spinner = '<span class="spinner" aria-hidden="true"></span>'

function depHtml(all: readonly Card[], id: string, c?: Card): string {
  const d = byId(all, id) ?? c?.linkCards?.find((x) => x.id === id)
  if (!d)
    return `<span class="dep is-missing" title="Not on the board">${statusIcon('pending')}<span class="dep-id">${esc(id)}</span><span class="dep-title">Not on the board</span></span>`
  return `<button class="dep" type="button" data-open="${esc(d.id)}" title="${esc(d.title)}">${statusIcon(d.status)}<span class="dep-id">${esc(d.id)}</span><span class="dep-title">${esc(d.title)}</span></button>`
}

/** Where a target is: the focused workspace. */
const placeOf = (t: SendTarget) => `in ${t.workspace}`

/** The send menu: the sessions in the focused workspace, then a new agent there, each under its
 * header. The items come from the targets and the card's `sessions`, so the list can change without
 * the menu. A session recorded on the card carries an On this card badge. */
export function sendMenuGroups(
  targets: readonly SendTarget[],
  surface: Surface = 'chat',
  recorded: readonly Session[] = [],
): MenuGroup[] {
  const item = (t: SendTarget): MenuItem => ({
    value: t.key,
    label: t.label,
    detail: targetDetail(t, surface),
    icon: targetIcon(t),
    ...(onCard(t, recorded) ? { badge: 'On this card' } : {}),
    ...(t.kind === 'new'
      ? { describe: `Opens in ${surfaceName(surface)}. Left and Right switch it.` }
      : {}),
  })
  const sessions = targets.filter((t) => t.kind !== 'new')
  const fresh = targets.filter((t) => t.kind === 'new')
  return [
    ...(sessions.length ? [{ label: 'Sessions', items: sessions.map(item) }] : []),
    ...(fresh.length ? [{ label: 'New', items: fresh.map(item) }] : []),
  ]
}

const surfaceName = (s: Surface) => (s === 'terminal' ? 'Terminal' : 'Chat')
const surfaceIcon = (s: Surface) => (s === 'terminal' ? ICON.terminal : ICON.chat)

/** The footer of the send menu, when it holds a new agent: Open in, Chat | Terminal. It applies to
 * the new agents only, and Left and Right on one of their rows step through it. */
export function sendMenuFooter(
  targets: readonly SendTarget[],
  surface: Surface,
  set: (s: Surface) => void,
  canChat = true,
): MenuFooter | undefined {
  const fresh = targets.filter((t) => t.kind === 'new').map((t) => t.key)
  if (!fresh.length) return undefined
  return {
    label: 'Open in',
    value: surface,
    forItems: fresh,
    options: [
      {
        value: 'chat',
        label: 'Chat',
        icon: ICON.chat,
        title: canChat
          ? 'Chat: start the agent as a chat in Orca'
          : "Orca's command-line tool was not found here, so a chat cannot start",
        disabled: !canChat,
      },
      {
        value: 'terminal',
        label: 'Terminal',
        icon: ICON.terminal,
        title: 'Terminal: start the agent in a terminal',
      },
    ],
    set: (v) => set(v === 'terminal' ? 'terminal' : 'chat'),
    said: (v) => `Opens in ${surfaceName(v === 'terminal' ? 'terminal' : 'chat')}`,
  }
}

/** A target's second line: how it takes the prompt, and where it is. A new agent names the surface
 * it opens in. */
export function targetDetail(t: SendTarget, surface: Surface = 'chat'): string {
  if (t.kind === 'chat')
    return t.state === 'idle'
      ? `Idle chat, ${placeOf(t)}`
      : `Working chat, the prompt queues, ${placeOf(t)}`
  return `${surfaceName(surface)}, ${placeOf(t)}`
}
const targetIcon = (t: SendTarget): string => (t.kind === 'chat' ? ICON.chat : ICON.plus)

/** The last line of the send menu when the workspace has terminal agents running. */
export const TERMINALS_NOTE =
  "Agents already running in a terminal can't take a card. Start a new one."

/** Show for a terminal session. `id` is unique on the page and stable across redraws (built from
 * the session key), so focus stays on it. */
const showBtn = (terminal: string, id: string, cls = '') =>
  `<button class="link-btn${cls}" type="button" id="${esc(id)}" data-action="show-session" data-terminal="${esc(terminal)}">Show</button>`

/** `in <workspace>`, or '' when the session names no workspace Orca knows. */
const inPlace = (s: Session, live?: LiveSessions) => {
  const place = placeName(s, live)
  return place ? ` in <span class="nw">${esc(place)}</span>` : ''
}

/** On hover over a session's name: Orca's title, if any, then the agent, kind and workspace
 * (`Claude chat in web-app`). */
const nameHover = (r: SessionRow, live?: LiveSessions) => {
  const place = placeName(r.session, live)
  const what = `${sessionName(r.session)}${place ? ` in ${place}` : ''}`
  return r.live?.title ? `${r.live.title}\n${what}` : what
}

/** What a live terminal session's title does when clicked, as the attributes of its button: what
 * Show does. '' for a chat, which Orca cannot bring forward, and for a closed session. */
const titleAct = (r: SessionRow): string => {
  const s = r.session
  if (s.kind !== 'terminal' || !s.terminal || !isLive(r.live?.state)) return ''
  return ` id="${esc(`agent-title-${sessionKey(s)}`)}" data-action="show-session" data-terminal="${esc(s.terminal)}"`
}

/** A session's name on one line, then `after` (where it runs, when it took the card): the name gives
 * way first, with an ellipsis, so what follows stays in view. With `act` (titleAct) the name is a
 * button, a live terminal's; the rest is plain text. */
const nameLine = (
  r: SessionRow,
  name: string,
  after: string,
  live?: LiveSessions,
  cls = '',
  act = '',
) => {
  const title = act
    ? `<button class="agent-title agent-title-btn" type="button"${act}>${esc(name)}</button>`
    : `<span class="agent-title">${esc(name)}</span>`
  return `<span class="agent-name${cls}" title="${esc(nameHover(r, live))}">${title}${after ? `<span class="agent-after">${esc(after)}</span>` : ''}</span>`
}

/** Above the target picker while the card's session is live: who is on it (Orca's title for it, else
 * the agent), its state and where, and Show for a terminal. */
export function sendGuardHtml(r: SessionRow | null, live?: LiveSessions): string {
  if (!r || !isLive(r.live?.state)) return ''
  const s = r.session
  const show =
    s.kind === 'terminal' && s.terminal ? showBtn(s.terminal, `guard-show-${sessionKey(s)}`) : ''
  return `<div class="send-guard" role="status">${ICON.warn}<span class="send-guard-text">${nameLine(r, r.live?.title || agentName(s) || 'An agent', ' is already on this card', live, ' send-guard-name')}<span class="send-guard-place">${agentChip(r)}${inPlace(s, live).trim()}</span></span>${show}</div>`
}

/** How many earlier sessions the Agent row lists before "N more". */
export const SESSIONS_SHOWN = 3

/** The Agent row of the card detail: the session the card is on (its state and how long it has
 * been in it, Show for a live terminal; closed, when it took the card and Resume for a closed
 * terminal), then the earlier sessions, newest first. An earlier
 * line leaves out the agent and the workspace when they are those of the line above. A session
 * that records the agent's own id copies it from its icon. */
export function sessionsPropHtml(
  c: Card,
  s: Pick<DetailState, 'live' | 'sessionsOpen' | 'resuming' | 'copied'>,
): string {
  const rows = cardSessions(c, s.live)
  if (!rows.length) return ''
  const via = (x: Session) =>
    esc(`${x.via === 'sent' ? 'Sent from the board' : 'Picked up by the agent'}, ${x.at}`)
  // While its resume runs, the spinner takes the word's place and the link keeps the word's width;
  // the hidden word leaves the accessible name, so the label carries it.
  const resume = (r: SessionRow) =>
    canResume(r)
      ? `<button class="link-btn agent-act" type="button" id="${esc(`agent-resume-${sessionKey(r.session)}`)}" data-action="resume-session" data-resume="${esc(r.session.resume)}"${s.resuming ? ' disabled' : ''}${s.resuming === r.session.resume ? ` aria-busy="true" aria-label="Resume"><span class="link-label">Resume</span>${spinner}` : '>Resume'}</button>`
      : ''
  const kindIcon = (x: Session) => (x.kind === 'terminal' ? ICON.terminal : ICON.chat)
  // The icon of a session with the agent's own id is a button of the same size that copies the id:
  // the copy glyph takes the icon's place while the pointer is on the line or the button has focus,
  // and a tick once copied.
  const icon = (x: Session) => {
    if (!x.resume) return kindIcon(x)
    const done = s.copied === x.resume
    return `<button class="agent-copy${done ? ' is-copied' : ''}" type="button" id="${esc(`agent-copy-${sessionKey(x)}`)}" data-action="copy-session" data-resume="${esc(x.resume)}" title="${done ? 'Copied' : 'Copy session ID'}" aria-label="Copy session ID">${kindIcon(x)}${done ? ICON.check : ICON.copy}</button>`
  }
  const show = (r: SessionRow) =>
    r.session.kind === 'terminal' && r.session.terminal && isLive(r.live?.state)
      ? showBtn(r.session.terminal, `agent-show-${sessionKey(r.session)}`, ' agent-act')
      : ''

  const [head, ...rest] = rows
  const h = head.session
  const headLive = isLive(head.live?.state)
  const closed = head.live?.state === 'closed'
  const place = placeName(h, s.live)
  // Line 2: the state and how long (or when it took the card), then where it runs.
  const state = `${
    headLive
      ? `${agentChip(head)}${head.live?.since != null ? `<span class="agent-since">${esc(howLong(head.live.since))}</span>` : ''}`
      : `<span class="agent-since">${closed ? 'Closed, took' : 'Took'} the card ${esc(friendlyDate(h.at))}</span>`
  }${place ? `<span class="agent-since agent-where">in ${esc(place)}</span>` : ''}`
  const where = (x: Session) => (placeName(x, s.live) ? ` in ${placeName(x, s.live)}` : '')
  const headHtml = `<div class="agent-cur${headLive ? '' : ' is-closed'}" title="${via(h)}"><div class="agent-line"><span class="m-item">${icon(h)}${nameLine(head, displayName(head), '', s.live, '', titleAct(head))}</span><span class="agent-state">${state}</span></div>${show(head)}${resume(head)}</div>`

  const shown = s.sessionsOpen ? rest : rest.slice(0, SESSIONS_SHOWN)
  const lines = shown.map((r, i) => {
    const x = r.session
    const above = i ? shown[i - 1].session : h
    const name = r.live?.title
      ? r.live.title
      : (x.agent ?? '') === (above.agent ?? '')
        ? x.kind === 'chat'
          ? 'Chat'
          : 'Terminal'
        : sessionName(x)
    const place = placeName(x, s.live) === placeName(above, s.live) ? '' : where(x)
    const live = isLive(r.live?.state)
    // A live line has its chip: the date gives the title its room.
    const after = live ? place : `${place}, ${friendlyDate(x.at)}`
    return `<div class="agent-hist${live ? '' : ' is-closed'}" title="${via(x)}"><span class="m-item">${icon(x)}${nameLine(r, name, after, s.live, '', titleAct(r))}</span>${live ? `<span class="agent-state">${agentChip(r)}</span>${show(r)}` : resume(r)}</div>`
  })
  const more =
    rest.length > shown.length
      ? `<div class="agent-hist"><button class="link-btn agent-more" type="button" data-action="more-sessions">${rest.length - shown.length} more</button></div>`
      : ''
  return prop('Agent', `<div class="agent-val">${headHtml}${lines.join('')}${more}</div>`, true)
}

/** A dialog's content (ui/app.ts puts it in `#dialog-box`, the box of `#card-dialog`): the title
 * that labels the dialog, the card it acts on, its body, then a key hint and its buttons. */
function dialogHtml(title: string, c: Card, body: string, hint: string, buttons: string): string {
  return `<div class="dlg-head"><h2 class="dlg-title" id="dialog-title">${esc(title)}</h2><p class="dlg-card"><span class="card-id">${esc(c.id)}</span><span class="dlg-card-title">${esc(c.title)}</span></p></div><div class="dlg-body">${body}</div><div class="dlg-foot">${hint ? `<span class="hint">${hint}</span>` : ''}<span class="dlg-actions">${buttons}</span></div>`
}

/** Turning off the agent skill while copies are edited (`edited`, their skills folders): the dialog
 * asks first, since turning off deletes the edits. Its buttons wait while the turn off runs (`busy`). */
export function skillOffDialogHtml(edited: string[], busy: boolean): string {
  const off = busy ? ' disabled' : ''
  const where = edited.map((d) => `<code>${esc(d)}</code>`).join(' and ')
  return `<div class="dlg-head"><h2 class="dlg-title" id="dialog-title">Turn off the agent skill?</h2></div><div class="dlg-body"><p class="dlg-text">You edited the skill in ${where}. Turning it off deletes your changes.</p></div><div class="dlg-foot"><span class="dlg-actions"><button class="btn ghost" type="button" data-action="cancel-skill-off"${off}>Cancel</button><button class="btn primary" type="button" data-action="agents-off-confirm"${off}>Turn off</button></span></div>`
}

/** What the send dialog draws: the preview (`sending`) or, once sent, the receipt (`sent`). `error`:
 * why the last send failed, shown in the dialog, which stays open to try again. */
export type SendDialog = {
  sending: Sending | null
  sent: Sent | null
  /** `Ctrl` or `⌘`, for the send hint. */
  mod: string
  error: string
  live?: LiveSessions
}

/** Send to agent, as a dialog. The preview: the card's live session (sendGuardHtml), the target
 * picker, the worker's prompt (it scrolls in its own box), the optional field whose text goes after
 * the prompt on the same line (drawn while loading too, off while loading or sending), Cancel and
 * Send. After a send, the receipt (sentHtml) and a button that shuts the dialog. */
export function sendDialogHtml(c: Card, d: SendDialog): string {
  const error = d.error ? errorHtml(d.error, 'dismiss') : ''
  const s = d.sending
  if (!s) {
    const receipt = d.sent ? sentHtml(d.sent) : ''
    return dialogHtml(
      'Send to agent',
      c,
      receipt + error,
      '',
      '<button class="btn primary" type="button" data-action="dismiss-sent">Close</button>',
    )
  }
  const t = s.targets.find((x) => x.key === s.choice)
  const field = s.loading
    ? `<div class="send-target is-loading"><span class="sk sk-line" data-w="60"></span></div>`
    : t
      ? // A new agent always opens the menu: its Open in row is the only place to pick Chat or Terminal.
        s.targets.length > 1 || t.kind === 'new'
        ? `<button class="send-target" type="button" id="send-target" data-menu="send-target" aria-haspopup="listbox" aria-expanded="false" aria-label="Send to: ${esc(t.label)}, ${esc(targetDetail(t, s.surface))}" title="Pick where the card goes"${s.pending ? ' disabled' : ''}>${targetIcon(t)}<span class="send-target-text"><span class="send-target-name">${esc(t.label)}</span><span class="send-target-place">${esc(targetDetail(t, s.surface))}</span></span>${t.kind === 'new' ? `<span class="send-surface" title="Opens in ${surfaceName(s.surface)}">${surfaceIcon(s.surface)}</span>` : ''}${ICON.chevron}</button>`
        : `<div class="send-target is-only" id="send-target" tabindex="-1">${targetIcon(t)}<span class="send-target-text"><span class="send-target-name">${esc(t.label)}</span><span class="send-target-place">${esc(targetDetail(t))}</span></span></div>`
      : `<div class="send-target is-empty">${ICON.warn}<span class="send-target-text"><span class="send-target-name">No agent to send to</span><span class="send-target-place">Focus a workspace on this machine in Orca, then open this again</span></span></div>`
  const prompt = s.loading
    ? '<div class="send-prompt"><span class="sk sk-line"></span><span class="sk sk-line sk-short"></span></div>'
    : `<p class="send-prompt" id="send-prompt">${esc(s.prompt)}</p>`
  const ready = !s.loading && !s.pending && !!t
  const extra = `<label class="d-label send-extra-label" for="send-extra">Add to the prompt <span class="n">optional</span></label><div class="dlg-field"><textarea class="input" id="send-extra" rows="2" maxlength="${SEND_EXTRA_MAX}" placeholder="More for the agent, sent after the prompt"${s.loading || s.pending ? ' disabled' : ''}>${esc(s.extra)}</textarea></div>`
  const guard = sendGuardHtml(liveSession(c, d.live), d.live)
  return dialogHtml(
    'Send to agent',
    c,
    `${guard}<div class="d-label">Send to</div>${field}<div class="d-label send-prompt-label" id="send-prompt-label">Prompt</div>${prompt}${extra}${error}`,
    `<kbd>${esc(d.mod)}</kbd><kbd>Enter</kbd> to send`,
    `<button class="btn ghost" type="button" data-action="cancel-send"${s.pending ? ' disabled' : ''}>Cancel</button><button class="btn primary" type="button" data-action="send"${ready ? '' : ' disabled'}>${s.pending ? spinner : ICON.send}Send</button>`,
  )
}

/** What the Close card dialog draws: the verdict typed so far, whether the close is being written
 * (`writing`, its spinner) or any write runs (`busy`, the controls wait), and why the last close
 * failed. `changed`: the fields of the card edited while the dialog was open, when a close was
 * refused for it. `gone`: the card left the board while the dialog was open. */
export type CloseDialog = {
  verdict: string
  writing: boolean
  busy: boolean
  error: string
  changed?: CardField[] | null
  gone?: boolean
}

/** "title", "title and check", "title, description and check". */
const fieldsText = (changed: CardField[]): { text: string; many: boolean } => {
  const names = [...changed]
  const last = names.pop() ?? ''
  return { text: names.length ? `${names.join(', ')} and ${last}` : last, many: !!names.length }
}

/** The notice above the verdict after a refused close. */
function closeChangedHtml(changed: CardField[]): string {
  const { text, many } = fieldsText(changed)
  return `<div class="send-guard close-changed" role="status">${ICON.warn}<span class="send-guard-text"><span class="send-guard-name">This card changed while the dialog was open</span><span class="send-guard-place close-changed-why">Its ${esc(text)} ${many ? 'were' : 'was'} edited. Close card now closes it as it is.</span></span></div>`
}

/** The notice above the verdict when nothing is left to close: the card was closed elsewhere, or
 * left the board, while the dialog was open. */
function closeShutHtml(name: string, why: string, verdict: string): string {
  const kept = verdict.trim() ? ' The verdict stays here to copy.' : ''
  return `<div class="send-guard close-changed" role="status">${ICON.warn}<span class="send-guard-text"><span class="send-guard-name">${name}</span><span class="send-guard-place close-changed-why">${why}${kept}</span></span></div>`
}

/** Close card, as a dialog: the optional verdict, Cancel and Close card. Enter closes the card from
 * the verdict, Shift+Enter breaks a line in it. A card closed elsewhere, or gone from the board,
 * keeps the verdict read-only with Close card off, for Cancel. */
export function closeDialogHtml(c: Card, d: CloseDialog): string {
  const off = d.busy ? ' disabled' : ''
  const shut = d.gone
    ? closeShutHtml(
        'This card is no longer on the board',
        'It was removed while the dialog was open.',
        d.verdict,
      )
    : c.status === 'done'
      ? closeShutHtml(
          'This card is already Done',
          'It was closed while the dialog was open.',
          d.verdict,
        )
      : ''
  const notice = shut || (d.changed?.length ? closeChangedHtml(d.changed) : '')
  return dialogHtml(
    'Close card',
    c,
    `${notice}<label class="d-label" for="verdict-draft">Verdict${shut ? '' : ' <span class="n">optional</span>'}</label><div class="dlg-field"><textarea class="input" id="verdict-draft" rows="3" maxlength="4000" placeholder="What was checked, and how it held"${shut ? ' readonly' : ''}${off}>${esc(d.verdict)}</textarea></div>${d.error ? errorHtml(d.error, 'dismiss') : ''}`,
    shut
      ? ''
      : `<span class="nw"><kbd>Enter</kbd> to close<span class="sep" aria-hidden="true">·</span></span><span class="nw"><kbd>Shift</kbd><kbd>Enter</kbd> new line</span>`,
    `<button class="btn ghost" type="button" data-action="cancel-close"${off}>Cancel</button><button class="btn success" type="button" data-action="close"${shut ? ' disabled' : off}>${d.writing ? spinner : ICON.check}Close card</button>`,
  )
}

/** Whether the receipt is a warning rather than a plain success: Orca could not confirm the prompt
 * reached a new agent, or says it did not, or the card shows neither the session nor the move. */
export function sentWarns(s: Sent): boolean {
  const delivery = s.target.kind === 'new' ? s.started?.delivery : undefined
  return delivery === 'unconfirmed' || delivery === 'not-delivered' || !!s.cardError
}

/** After a send: where the card went, with a way to look at that terminal. A new agent says what
 * started; when Orca could not confirm the prompt arrived, or says it did not, the line is a warning
 * (it started, but sending again is the person's call). */
export function sentHtml(s: Sent): string {
  // A working chat queues the prompt behind its turn; a chat has no terminal to show.
  let verb = s.target.kind === 'chat' && s.target.state === 'working' ? 'Queued for' : 'Sent to'
  let what = s.target.label
  let after = ''
  const warn = sentWarns(s)
  const st = s.started
  if (s.target.kind === 'new' && st) {
    const name = s.target.agentName
    const agent = /\bagents?\b/i.test(name) ? name : `${name} agent`
    const line = (t: string) => `<span class="sent-why">${t}</span>`
    what = st.surface === 'chat' ? `a new ${name} chat` : `a new ${agent} (terminal)`
    if (st.delivery === 'pending') {
      // The host's terminal launch: Orca hands the agent the prompt, on the command line that starts it
      // or typed in once it is up, never confirmed.
      verb = 'Started'
      what = `a new ${agent} in a terminal`
      after = line('Orca hands it the prompt as it starts.')
    } else if (st.delivery === 'unconfirmed') {
      verb = 'Started'
      after = line('Orca could not confirm the prompt arrived: look there before sending again.')
    } else if (st.delivery === 'not-delivered') {
      verb = 'Started'
      after = line('The prompt did not reach it.')
    }
    if (st.why) after += line(`Orca opened a terminal instead of a chat: ${esc(st.why)}`)
    if (st.warning) after += line(esc(st.warning))
  }
  // The prompt went out, but the card shows neither the session nor the move.
  if (s.cardError) {
    after += `<span class="sent-why">${esc(s.cardError)}</span>`
  }
  const show = s.terminalId
    ? '<button class="link-btn" type="button" data-action="show-agent">Show</button>'
    : ''
  return `<div class="sent${warn ? ' is-warn' : ''}" role="status">${warn ? ICON.warn : ICON.checkCircle}<span class="sent-text">${verb} ${esc(what)} <span class="sent-place">${esc(`in ${s.target.workspace}`)}</span>${after}</span>${show}</div>`
}

/** `2 · Switch Over and Retire`, or the number alone when the board names no such phase. */
const phaseLabel = (n: number, phases: readonly Phase[]): string => {
  const name = phases.find((p) => p.n === n)?.name
  return name ? `${n} · ${name}` : String(n)
}

/** The Size row's button: the card's size, or Set size, opening the size menu (ui/menu.ts). */
function sizeButton(c: Card, s: DetailState): string {
  const size = c.size && SIZES.includes(c.size) ? c.size : null
  const shown = size ? sizePill(size, ' aria-hidden="true"') : '<span>Set size</span>'
  // Never disabled, so it keeps focus through its own write: while a write runs it opens no menu.
  // Its spinner takes the chevron's place, so the pill stays put.
  const saving = s.pending === 'size'
  return `<button class="size-pick${size ? '' : ' is-none'}" type="button" id="size-pick" data-menu="size" aria-haspopup="listbox" aria-expanded="false" aria-label="Size: ${size ?? 'none'}" title="Change the size"${saving ? ' aria-busy="true"' : ''}>${shown}${saving ? spinner : ICON.chevron}</button>`
}

const prop = (name: string, value: string, top = false) =>
  `<div class="prop${top ? ' prop-top' : ''}"><dt>${name}</dt><dd>${value}</dd></div>`

/** The card detail: the same screen in the sidebar and in the tab's modal. */
/** Find in the open card: a field, the match count and the previous, next and close buttons. */
export function findBarHtml(query: string, mod: string): string {
  const btn = (action: string, label: string, key: string, icon: string) =>
    `<button class="icon-btn sm" type="button" data-action="${action}" title="${label} (${key})" aria-label="${label}">${icon}</button>`
  return `<div class="find-wrap"><div class="search find" role="search">${ICON.search}<input id="find-input" type="text" autocomplete="off" spellcheck="false" placeholder="Find in card" aria-label="Find in card" title="Find in card (${esc(mod)}+F)" value="${esc(query)}" /><span id="find-count" class="find-count" aria-live="polite"></span>${btn('find-prev', 'Previous match', 'Shift+Enter', ICON.chevronUp)}${btn('find-next', 'Next match', 'Enter', ICON.chevron)}${btn('find-close', 'Close find', 'Esc', ICON.close)}</div></div>`
}

/** A note's images under its text: a thumbnail that opens the image, its place while it
 * loads, or a line of text for one that cannot be shown. */
function noteImagesHtml(paths: readonly string[], image: DetailState['image']): string {
  if (!paths.length) return ''
  const one = (path: string, i: number) => {
    const s = image?.(path)
    if (s?.state === 'failed')
      return `<p class="note-image-failed">${ICON.warn}<span>This image is missing or cannot be read.</span></p>`
    if (s?.state !== 'ready')
      return '<span class="sk note-image" role="img" aria-label="Loading image"></span>'
    const label = `Open image${paths.length > 1 ? ` ${i + 1} of ${paths.length}` : ''}`
    return `<button class="note-image" type="button" data-action="open-image" data-image="${esc(path)}" aria-haspopup="dialog" aria-label="${label}" title="${label}"><img src="${esc(s.url)}" alt="" /></button>`
  }
  return `<div class="note-images">${paths.map(one).join('')}</div>`
}

/** An open image over the page (ui/app.ts puts it in `#image-view`), with the controls ui/zoom.ts
 * runs. `place` is where it stands among its note's images. */
export function imageViewHtml(
  id: string,
  url: string,
  place: { at: number; of: number } = { at: 1, of: 1 },
): string {
  const name =
    place.of > 1 ? `<span class="image-word">Image </span>${place.at} of ${place.of}` : 'Image'
  const btn = (action: string, label: string, key: string, icon: string) =>
    `<button class="icon-btn" type="button" data-action="${action}" title="${label} (${key})" aria-label="${label}">${icon}</button>`
  const level =
    '<button class="image-level" type="button" data-action="zoom-fit" title="Fit to window (0)"></button>'
  const steps =
    place.of > 1
      ? btn('image-prev', 'Previous image', 'Left arrow', ICON.chevronLeft) +
        btn('image-next', 'Next image', 'Right arrow', ICON.chevronRight)
      : ''
  return `<div class="image-bar"><span class="image-title">${ICON.image}<span>${name}</span></span>${steps}<span class="image-gap"></span>${btn('zoom-out', 'Zoom out', '-', ICON.zoomOut)}${level}${btn('zoom-in', 'Zoom in', '+', ICON.zoomIn)}${btn('close-image', 'Close image', 'Esc', ICON.close)}</div><div class="image-scroll" id="image-scroll" tabindex="0" role="group" aria-label="Image"><img src="${esc(url)}" alt="Image on a note of ${esc(id)}" draggable="false" /></div>`
}

export function detailHtml(all: readonly Card[], c: Card, s: DetailState): string {
  // A write disables the other write controls while it runs: the store takes one at a time. A size
  // write takes a moment, so they keep their look then (`.is-sizing` in ui/app.css).
  const writes = s.busy ? ' disabled' : ''
  // Send to agent sits in the header, in reach however long the notes run; it opens the send dialog.
  const sendBtn =
    s.canSend && !finished(c.status)
      ? `<button class="d-act" type="button" data-action="start-send" aria-haspopup="dialog" title="Preview the prompt and pick an agent">${ICON.send}Send to agent</button>`
      : ''
  const head =
    s.surface === 'sidebar'
      ? `<div class="d-bar"><button class="back" type="button" data-action="back" title="Back to the board (Esc)">${ICON.back}Board</button><span class="d-bar-end"><span class="d-id">${esc(c.id)}</span>${sendBtn}</span></div>`
      : `<div class="d-bar"><span class="d-id">${esc(c.id)}</span><span class="d-bar-end">${sendBtn}<button class="icon-btn" type="button" data-action="back" title="Close (Esc)" aria-label="Close detail">${ICON.close}</button></span></div>`

  const status = `<div class="d-status" role="radiogroup" aria-label="Status">${s.statuses
    .map((st) => {
      const on = st === c.status
      return `<button class="choice" type="button" role="radio" data-move="${st}" data-status="${st}" aria-checked="${on}"${writes}${on ? ' tabindex="0"' : ''}>${s.pending === 'move' && on ? spinner : statusIcon(st)}<span>${STATUS_LABEL[st]}</span></button>`
    })
    .join('')}</div>`

  const parent = c.parent ? depHtml(all, c.parent, c) : ''
  const props = [
    prop('Project', projectTag(c.project)),
    c.phase != null
      ? prop('Phase', `<span class="m-text">${esc(phaseLabel(c.phase, s.phases ?? []))}</span>`)
      : '',
    c.model ? prop('Done by', modelTag(c.model)) : '',
    s.sizes ? prop('Size', sizeButton(c, s)) : '',
    c.ref ? prop('Ref', refHtml(c.ref)) : '',
    c.repo
      ? prop(
          'Repo',
          `<span class="m-item">${ICON.repo}<span class="m-text">${esc(c.repo)}</span></span>`,
        )
      : '',
    parent ? prop('Parent', `<div class="deps">${parent}</div>`, true) : '',
    c.deps.length
      ? prop(
          `Deps <span class="n">${c.deps.length - unmetDeps(all, c).length}/${c.deps.length}</span>`,
          `<div class="deps">${c.deps.map((d) => depHtml(all, d, c)).join('')}</div>`,
          true,
        )
      : '',
    sessionsPropHtml(c, s),
  ].join('')

  const md = (part: string | number, text: string) =>
    markdownCache.html(`${s.board ?? ''}\n${c.id}\n${part}`, text)
  const folded = !!s.descLong && !s.descOpen
  const description = c.description?.trim()
    ? `<section class="d-section"><h3 class="d-label">Description</h3><div class="d-desc"><div class="d-desc-body md${folded ? ' is-folded' : ''}" id="desc-body">${md('description', c.description)}</div>${s.descLong ? `<button class="link-btn" type="button" data-action="desc-toggle" aria-expanded="${!folded}" aria-controls="desc-body">${folded ? 'Show more' : 'Show less'}</button>` : ''}</div></section>`
    : ''
  const check = c.check
    ? `<section class="d-section"><h3 class="d-label">Check</h3><div class="d-check md">${md('check', c.check)}</div></section>`
    : ''
  const verdict =
    c.status === 'done'
      ? `<div class="verdict">${ICON.checkCircle}<div class="verdict-body"><div class="verdict-label">Completed</div>${c.verdict ? `<div class="verdict-text md">${md('verdict', c.verdict)}</div>` : ''}</div></div>`
      : ''

  const composer = `<div class="composer"><textarea class="input" id="note-draft" data-draft="note" rows="2" placeholder="Add a note" aria-label="Note"${writes}>${esc(s.noteDraft)}</textarea><div class="composer-foot"><span class="hint"><kbd>${esc(s.mod)}</kbd><kbd>Enter</kbd> to add</span><button class="btn primary${s.noteDraft.trim() ? ' has-draft' : ''}" type="button" data-action="note"${s.busy || !s.noteDraft.trim() ? ' disabled' : ''}>${s.pending === 'note' ? spinner : ''}Add note</button></div></div>`
  const notes = c.notes.length
    ? `<ol class="timeline">${c.notes
        .map(
          (n, i) =>
            `<li class="note"><time class="note-at" title="${esc(n.at)}">${esc(friendlyDate(n.at))}</time><div class="note-text md">${md(i, n.text)}</div>${noteImagesHtml(n.images ?? [], s.image)}</li>`,
        )
        .reverse()
        .join('')}</ol>`
    : '<p class="muted-line">No notes yet.</p>'

  const closeArea = finished(c.status)
    ? ''
    : `<button class="btn outline close-card" type="button" data-action="start-close" aria-haspopup="dialog"${writes}>${ICON.checkCircle}Close card</button>`

  return `<article class="detail${s.pending === 'size' ? ' is-sizing' : ''}" data-id="${esc(c.id)}" aria-label="Card ${esc(c.id)}"><div class="d-head">${head}${s.find ? findBarHtml(s.find.query, s.mod) : ''}<h1 class="d-title">${esc(c.title)}</h1>${status}</div><div class="d-body"><dl class="props">${props}</dl>${verdict}${description}${check}<section class="d-section"><h3 class="d-label">Notes <span class="n">${c.notes.length}</span></h3>${composer}${notes}</section>${closeArea ? `<div class="d-foot">${closeArea}</div>` : ''}</div></article>`
}

/** The detail while its card loads: same frame, placeholder lines. */
export function detailSkeletonHtml(id: string, surface: 'sidebar' | 'tab'): string {
  const head =
    surface === 'sidebar'
      ? `<div class="d-bar"><button class="back" type="button" data-action="back">${ICON.back}Board</button><span class="d-id">${esc(id)}</span></div>`
      : `<div class="d-bar"><span class="d-id">${esc(id)}</span><button class="icon-btn" type="button" data-action="back" aria-label="Close detail">${ICON.close}</button></div>`
  return `<article class="detail" aria-busy="true"><div class="d-head">${head}</div><div class="d-body"><div class="skeleton"><span class="sk sk-title"></span><span class="sk sk-title sk-mid"></span><span class="sk sk-status"></span>${'<span class="sk sk-line"></span>'.repeat(4)}</div></div></article>`
}
