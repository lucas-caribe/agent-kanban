// The markup both surfaces draw, read as strings.
import { assert, test } from 'orca/testing'
import type { Card, Status } from '../model'
import { phaseSteps } from '../model'
import {
  chipKeys,
  chipsHtml,
  focusAfterDrop,
  displayActive,
  displayPanelHtml,
  emptyHtml,
  sizesText,
  orderText,
  whoText,
  cardHtml,
  cardMenuGroups,
  cardSizeFooter,
  depsChip,
  closeDialogHtml,
  columnHtml,
  detailHtml,
  esc,
  footFocus,
  footHtml,
  skillOffDialogHtml,
  setupHtml,
  groupHtml,
  imageViewHtml,
  noBoardHtml,
  noBoardSteps,
  noFollowHtml,
  phaseBarHtml,
  phaseStepsHtml,
  phasesHtml,
  projectMenuGroups,
  rowHtml,
  sizeMenuGroups,
  sizeTag,
  summaryHtml,
  tabsHtml,
  titleHtml,
  type DetailState,
} from '../view'
import { chooseFooter, footerKey, menuFooterHtml, menuListHtml, itemsOf } from '../menu'
import { markdownCache } from '../markdown'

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
const detail: DetailState = {
  busy: false,
  pending: null,
  noteDraft: '',
  mod: 'Ctrl',
  surface: 'sidebar',
  statuses: ['pending', 'progress', 'review', 'blocked', 'done', 'archived'],
  canSend: true,
}

test('the title stays plain text; the check and notes render as Markdown, escaped first', () => {
  const c = card('web-1', 'review', {
    title: '**bold** <img src=x onerror=alert(1)>',
    check: '**bold** <b>x</b>',
    notes: [{ at: '2026-12-10 09:30', text: 'line one\n<script>no</script> *em*' }],
  })
  const html = detailHtml([c], c, detail)
  assert.equal(html.includes('<img'), false)
  assert.equal(html.includes('<script>'), false)
  assert.equal(html.includes('<b>'), false)
  assert.ok(html.includes('<h1 class="d-title">**bold** &lt;img src=x onerror=alert(1)&gt;</h1>'))
  assert.ok(
    html.includes(
      '<div class="d-check md"><p><strong>bold</strong> &lt;b&gt;x&lt;/b&gt;</p></div>',
    ),
  )
  assert.ok(
    html.includes(
      '<div class="note-text md"><p>line one<br>&lt;script&gt;no&lt;/script&gt; <em>em</em></p></div>',
    ),
  )
  assert.equal(esc(`"'&`), '&quot;&#39;&amp;')
})

test('each note and the check are cached under board, card and index: a redraw renders nothing again', () => {
  const c = card('web-1', 'pending', {
    check: 'all *green*',
    notes: [
      { at: '2026-12-01 10:00', text: 'one' },
      { at: '2026-12-02 10:00', text: '`two`' },
    ],
  })
  const before = markdownCache.size
  const a = detailHtml([c], c, { ...detail, board: '/a.json' })
  assert.equal(markdownCache.size, before + 3)
  assert.equal(detailHtml([c], c, { ...detail, board: '/a.json' }), a)
  assert.equal(markdownCache.size, before + 3)
  detailHtml([c], c, { ...detail, board: '/b.json' })
  assert.equal(markdownCache.size, before + 6)
  assert.ok(a.indexOf('<code>two</code>') < a.indexOf('<p>one</p>'))
})

test('notes run newest first', () => {
  const c = card('web-1', 'pending', {
    notes: [
      { at: '2026-12-01 10:00', text: 'first' },
      { at: '2026-12-02 10:00', text: 'second' },
    ],
  })
  const html = detailHtml([c], c, detail)
  assert.ok(html.indexOf('second') < html.indexOf('first'))
})

test('a row is one button that opens its card, with a red deps chip while a dep is open', () => {
  const all = [
    card('web-1', 'done'),
    card('web-2', 'pending'),
    card('web-3', 'progress', {
      deps: ['web-1', 'web-2'],
      model: 'you',
      ref: 'ACME-1',
      repo: 'site-backend',
    }),
  ]
  const html = rowHtml(all, all[2])
  assert.ok(html.startsWith('<button class="row" type="button" data-open="web-3"'))
  assert.ok(html.includes('deps 1/2'))
  assert.ok(html.includes('class="m-you"'))
  assert.ok(html.includes('ACME-1') && html.includes('site-backend'))
  const met = [card('web-1', 'done'), card('web-4', 'pending', { deps: ['web-1'] })]
  assert.equal(rowHtml(met, met[1]).includes('deps'), false)
  assert.equal(rowHtml(met, met[1], { project: false }).includes('m-project'), false)
})

test('the deps chip is purple when every dep left is in review, red otherwise, absent when all are done', () => {
  const all = [
    card('web-1', 'done'),
    card('web-2', 'review'),
    card('web-3', 'review'),
    card('web-4', 'pending'),
  ]
  const of = (deps: string[], extra: Partial<Card> = {}) =>
    depsChip(all, card('web-9', 'pending', { deps, ...extra }))
  for (const html of [of(['web-1', 'web-2', 'web-3']), of(['web-2'])]) {
    assert.ok(html.startsWith('<span class="m-deps" data-review'))
    assert.ok(html.includes('deps in review') && !/deps \d/.test(html))
  }
  assert.ok(of(['web-1', 'web-2', 'web-3']).includes('title="In review: web-2, web-3"'))
  // A mix of review and another status, and an id the board does not know, stay red with a count.
  const mixed = of(['web-1', 'web-2', 'web-4'])
  assert.ok(mixed.startsWith('<span class="m-deps" title="Waiting on web-2, web-4"'))
  assert.ok(mixed.includes('deps 1/3'))
  const unknown = of(['web-2', 'web-99'])
  assert.ok(!unknown.includes('data-review') && unknown.includes('deps 0/2'))
  // The CLI's unmet list names the deps left; their status still comes from the board.
  assert.ok(of(['web-1', 'web-2'], { unmet: ['web-2'] }).includes('deps in review'))
  assert.equal(of(['web-1']), '')
  assert.equal(of([]), '')
})

test('a card says who does the work, on the row and in the detail', () => {
  const tips = {
    you: 'Your own task',
    main: 'The session working the card does it itself',
    sonnet: 'A sonnet subagent',
    opus: 'An opus subagent',
  }
  for (const [model, tip] of Object.entries(tips)) {
    const c = card('web-1', 'pending', { model })
    const row = rowHtml([c], c)
    assert.ok(row.includes(`title="${tip}"`), `row ${model}`)
    const html = detailHtml([c], c, detail)
    assert.ok(html.includes('<dt>Done by</dt>'), model)
    assert.ok(/<dt>Done by<\/dt><dd><span class="m-(you|model)" title="[^"]*"/.test(html), model)
    assert.ok(html.includes(`title="${tip}"`), `detail ${model}`)
  }
  const odd = card('web-1', 'pending', { model: 'x"<b>' })
  assert.ok(!rowHtml([odd], odd).includes('<b>'))
  const none = card('web-1', 'pending', { model: null })
  assert.ok(!detailHtml([none], none, detail).includes('Done by'))
})

/** The Ref line of a card's detail. */
const refProp = (ref: string) => {
  const c = card('web-1', 'pending', { ref })
  return /<dt>Ref<\/dt><dd>(.*?)<\/dd>/.exec(detailHtml([c], c, detail))?.[1] ?? ''
}

test("the detail's ref links to what it names, under its short label, with the URL in its title", () => {
  const jira = 'https://acme.atlassian.net/browse/CAMP-2313'
  const html = refProp(jira)
  assert.ok(html.startsWith(`<a class="m-item ref-link" href="${jira}" title="${jira}"><svg`))
  assert.ok(html.endsWith('<span class="m-text">CAMP-2313</span></a>'))
  assert.ok(refProp('acme/web#56').includes('href="https://github.com/acme/web/issues/56"'))
  assert.ok(refProp('acme/web#56').includes('<span class="m-text">acme/web#56</span></a>'))
  const sentry = refProp('https://sentry.io/acme/issues/48213/?q=a&b=c')
  assert.ok(sentry.includes('href="https://sentry.io/acme/issues/48213/?q=a&amp;b=c"'))
  assert.ok(sentry.includes('<span class="m-text">sentry.io/acme/issues/48213</span>'))
})

test("the detail's ref stays plain text when it names no URL", () => {
  for (const ref of ['CAMP-2313', 'docs/plan.md', 'javascript:alert(1)']) {
    const html = refProp(ref)
    assert.ok(html.startsWith('<span class="m-item"><svg'), ref)
    assert.ok(html.endsWith(`<span class="m-text">${esc(ref)}</span></span>`), ref)
    assert.equal(html.includes('<a'), false, ref)
  }
})

test('the meta line shows the short label, which filters the list to it, with no button inside the row', () => {
  const jira = 'https://acme.atlassian.net/browse/CAMP-2313'
  const c = card('web-1', 'pending', { ref: jira })
  for (const html of [rowHtml([c], c), cardHtml([c], c)]) {
    assert.ok(
      html.includes(
        `<span class="m-item m-ref" data-action="filter-ticket" data-value="CAMP-2313" title="Filter by CAMP-2313"><svg class="i" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 5.25`,
      ),
      'the ticket icon',
    )
    assert.ok(html.includes('<span class="m-text">CAMP-2313</span>'))
    assert.equal(html.includes('<a'), false)
    assert.equal(html.match(/<button/g)?.length, 1)
  }
})

test('a ref shaped like a URL reaches the page escaped, in its link and its label', () => {
  const evil = 'https://x.io/"><img/src=x/onerror=alert(1)>?selectedIssue="><img>'
  const c = card('web-1', 'pending', { ref: evil })
  for (const html of [rowHtml([c], c), detailHtml([c], c, detail)])
    assert.equal(html.includes('<img'), false)
})

test('done groups and columns show the newest 20 and offer the rest', () => {
  const list = Array.from({ length: 22 }, (_, i) =>
    card(`web-${i}`, 'done', {
      notes: [{ at: `2026-12-${String(i + 1).padStart(2, '0')} 10:00`, text: 'x' }],
    }),
  )
  const group = groupHtml(list, 'done', list, { showAll: false, project: true })
  assert.equal(group.split('<button class="row').length - 1, 20)
  assert.ok(group.includes('Show all 22'))
  const column = columnHtml(list, 'done', list, { showAll: true, project: true, openId: 'web-3' })
  assert.equal(column.split('data-open=').length - 1, 22)
  assert.ok(column.includes('Show newest 20'))
  assert.ok(column.includes('class="card is-done is-open"'))
})

test('the summary counts done of the non-archived cards', () => {
  const html = summaryHtml([
    card('a', 'done'),
    card('b', 'pending'),
    card('c', 'archived'),
    card('d', 'progress'),
  ])
  assert.ok(html.includes('1 of 3 done'))
  assert.ok(html.includes('33%'))
  assert.equal(html.includes('data-status="archived"'), false)
})

test('tabs carry their counts and the selected one', () => {
  const html = tabsHtml('next', { active: 3, next: 14, done: 82, all: 103 })
  assert.ok(
    html.includes(
      'data-tab="next" aria-selected="true"><span>Next</span><span class="n">14</span>',
    ),
  )
})

test('the detail offers every status as the move, deps that open their card, and the verdict when done', () => {
  const all = [
    card('web-1', 'done'),
    card('web-2', 'done', { deps: ['web-1'], verdict: 'held', parent: 'web-1' }),
  ]
  const html = detailHtml(all, all[1], detail)
  for (const s of ['pending', 'progress', 'review', 'blocked', 'done', 'archived'])
    assert.ok(html.includes(`data-move="${s}"`), s)
  assert.ok(html.includes('data-move="done" data-status="done" aria-checked="true"'))
  assert.ok(html.includes('<button class="dep" type="button" data-open="web-1"'))
  assert.ok(html.includes('class="verdict"') && html.includes('held'))
  assert.ok(
    html.includes(
      '<div class="verdict-label">Completed</div><div class="verdict-text md"><p>held</p></div>',
    ),
  )
  // A done card has nothing left to close.
  assert.equal(html.includes('data-action="start-close"'), false)
})

test('a done card shows Completed with no verdict text when it has none; the verdict is escaped', () => {
  const bare = card('web-1', 'done')
  const html = detailHtml([bare], bare, detail)
  assert.ok(html.includes('<div class="verdict-label">Completed</div>'))
  assert.equal(html.includes('verdict-text'), false)
  const evil = card('web-2', 'done', { verdict: '<b>x</b>' })
  const shown = detailHtml([evil], evil, detail)
  assert.ok(shown.includes('<div class="verdict-text md"><p>&lt;b&gt;x&lt;/b&gt;</p></div>'))
  assert.equal(shown.includes('<b>x</b>'), false)
  const open = card('web-3', 'review')
  assert.equal(detailHtml([open], open, detail).includes('class="verdict"'), false)
})

test('while a write runs every write control is disabled', () => {
  const c = card('web-1', 'pending')
  const html = detailHtml([c], c, { ...detail, busy: true, pending: 'note', noteDraft: 'x' })
  assert.ok(/data-action="note" disabled/.test(html))
  assert.ok(/data-move="review"[^>]* disabled/.test(html))
  assert.ok(/data-draft="note"[^>]* disabled/.test(html))
  assert.ok(/data-action="start-close"[^>]* disabled/.test(html))
})

test('Close card opens a dialog: the detail holds only its button, which says so', () => {
  const c = card('web-1', 'review')
  const html = detailHtml([c], c, detail)
  assert.match(
    html,
    /<div class="d-foot"><button class="btn outline close-card" type="button" data-action="start-close" aria-haspopup="dialog">/,
  )
  assert.equal(html.includes('verdict-draft'), false)
  assert.ok(/data-action="note" disabled/.test(html))
})

test('the Close card dialog: a title for its label, the card, an optional verdict, Cancel and Close card', () => {
  const c = card('web-1', 'review', { title: '<img src=x onerror=alert(1)>' })
  const base = { verdict: '', writing: false, busy: false, error: '' }
  const open = closeDialogHtml(c, base)
  assert.match(
    open,
    /^<div class="dlg-head"><h2 class="dlg-title" id="dialog-title">Close card<\/h2>/,
  )
  assert.ok(open.includes('<span class="card-id">web-1</span>'))
  assert.equal(open.includes('<img'), false)
  assert.ok(
    open.includes(
      '<label class="label" for="verdict-draft">Verdict <span class="n">optional</span></label>',
    ),
  )
  assert.match(open, /<textarea class="input" id="verdict-draft"[^>]*><\/textarea>/)
  // An empty verdict closes the card: nothing waits on it.
  assert.equal(/data-action="close" disabled/.test(open), false)
  assert.ok(open.includes('<kbd>Enter</kbd> to close'))
  assert.ok(open.includes('data-action="cancel-close"'))
  const typed = closeDialogHtml(c, { ...base, verdict: 'Checked <b>' })
  assert.ok(typed.includes('>Checked &lt;b&gt;</textarea>'))
  // While the close is written every control waits and Close card spins.
  const writing = closeDialogHtml(c, { ...base, writing: true, busy: true })
  assert.match(writing, /id="verdict-draft"[^>]* disabled>/)
  assert.match(writing, /data-action="cancel-close" disabled>/)
  assert.match(writing, /data-action="close" disabled><span class="spinner"/)
  // A failed close shows why, inside the dialog.
  const failed = closeDialogHtml(c, { ...base, error: 'board <locked>' })
  assert.match(failed, /<div class="error" role="alert">.*board &lt;locked&gt;/)
  assert.equal(open.includes('class="error"'), false)
})

test('the Close card dialog says what changed under it, in words, above the verdict', () => {
  const c = card('web-1', 'review')
  const base = { verdict: 'ok', writing: false, busy: false, error: '' }
  const notice = (changed: any) => closeDialogHtml(c, { ...base, changed })
  const first = notice(['title', 'check'])
  assert.match(first, /<div class="send-guard close-changed" role="status">/)
  assert.ok(first.includes('This card changed while the dialog was open'))
  assert.ok(first.includes('Its title and check were edited. Close card now closes it as it is.'))
  assert.ok(first.indexOf('role="status"') < first.indexOf('for="verdict-draft"'))
  assert.ok(notice(['title']).includes('Its title was edited.'))
  assert.ok(
    notice(['title', 'description', 'check']).includes('Its title, description and check were'),
  )
  assert.ok(notice(['<b>' as any]).includes('Its &lt;b&gt; was edited.'))
  for (const none of [undefined, null, []])
    assert.equal(notice(none).includes('role="status"'), false)
})

test('the Close card dialog of a card closed elsewhere, or gone from the board, keeps the verdict to copy with Close card off', () => {
  const base = { verdict: 'Checked <b>', writing: false, busy: false, error: '' }
  const done = closeDialogHtml(card('web-1', 'done'), { ...base, changed: ['title'] })
  assert.ok(done.includes('This card is already Done'))
  assert.ok(
    done.includes('It was closed while the dialog was open. The verdict stays here to copy.'),
  )
  assert.equal(done.includes('This card changed'), false)
  const gone = closeDialogHtml(card('web-1', 'review'), { ...base, gone: true })
  assert.ok(gone.includes('This card is no longer on the board'))
  assert.ok(gone.includes('It was removed while the dialog was open.'))
  for (const h of [done, gone]) {
    assert.ok(h.indexOf('role="status"') < h.indexOf('for="verdict-draft"'))
    assert.match(h, /id="verdict-draft"[^>]* readonly>Checked &lt;b&gt;<\/textarea>/)
    assert.match(h, /data-action="close" disabled>/)
    assert.match(h, /data-action="cancel-close">/)
    assert.equal(h.includes('to close'), false)
    assert.equal(h.includes('optional'), false)
  }
  // With no verdict typed there is nothing to copy.
  const blank = closeDialogHtml(card('web-1', 'done'), { ...base, verdict: '' })
  assert.equal(blank.includes('to copy'), false)
  // While a write runs Cancel waits too.
  const busy = closeDialogHtml(card('web-1', 'done'), { ...base, busy: true })
  assert.match(busy, /data-action="cancel-close" disabled>/)
})

test('the tab detail closes with a button, the sidebar one goes back', () => {
  const c = card('web-1', 'pending')
  assert.ok(detailHtml([c], c, detail).includes('class="back"'))
  assert.ok(detailHtml([c], c, { ...detail, surface: 'tab' }).includes('aria-label="Close detail"'))
  assert.ok(cardHtml([c], c).includes('data-open="web-1"'))
})

test('the header names the board; a workspace without one offers to create it', () => {
  const title = titleHtml(
    { name: 'arcade', file: '/p/arcade/.kanban.json' },
    ['arcade', 'orca'],
    '',
  )
  assert.ok(title.includes('arcade') && title.includes('id="project"'))
  assert.equal(
    titleHtml({ name: 'x', file: '/x/.kanban.json' }, [], '').includes('id="project"'),
    false,
  )
  const empty = noBoardHtml({ name: 'bare', root: '/home/someone/bare', local: true })
  assert.ok(empty.includes('bare has no board yet') && empty.includes('~/bare'))
  assert.equal(empty.includes('data-action="init"'), false)
  assert.equal(noBoardHtml(null).includes('data-action="init"'), false)
})

test('a workspace on another host says boards are local only and offers no init', () => {
  const remote = noBoardHtml({ name: 'gpu-box', root: '/srv/app', local: false })
  assert.ok(
    remote.includes('gpu-box is on another host') && remote.includes('Boards are local only'),
  )
  assert.equal(remote.includes('data-action="init"'), false)
})

const bare = { name: 'bare', root: '/home/someone/bare', local: true }

test('the no-board screen with the skill off has two steps: Turn on, then ask an agent in the folder', () => {
  const html = noBoardHtml(bare, { on: false, problem: null, asked: false }, false, '')
  assert.ok(html.includes('<ol class="steps">'))
  const [first, second] = html.split('<li class="step">').slice(1)
  assert.ok(first.includes('Let agents use your boards'))
  assert.ok(
    first.includes(
      '<button class="btn primary" type="button" data-action="agents-on">Turn on</button>',
    ),
  )
  assert.ok(!first.includes('agents-later') && !html.includes('Not now'))
  assert.ok(second.includes('Ask an agent to track the work') && second.includes('~/bare'))
  assert.ok(second.includes('“Make cards from docs/plan.md”'))
  assert.ok(second.includes('“Add a card for the login bug”'))
  assert.ok(!html.includes('data-action="init"') && !html.includes('Create board'))
  // The same once the person said Not now: the steps do not depend on `asked`.
  assert.equal(noBoardHtml(bare, { on: false, problem: null, asked: true }, false, ''), html)
})

test('the no-board Turn on waits while a write runs, shows a failed press, and gives way to a problem', () => {
  const off = { on: false, problem: null, asked: true }
  assert.ok(noBoardHtml(bare, off, true, '').includes('data-action="agents-on" disabled>Turn on'))
  const failed = noBoardHtml(bare, off, false, 'EACCES: <denied>')
  assert.ok(failed.includes('<p class="step-error" role="alert">EACCES: &lt;denied&gt;</p>'))
  assert.ok(failed.includes('data-action="agents-on"'))
  const problem = "~/.claude/skills/agent-kanban is not Agent Kanban's"
  const blocked = noBoardHtml(bare, { on: false, problem, asked: true }, false, '')
  assert.ok(blocked.includes(`<p class="step-problem">${esc(problem)}</p>`))
  assert.ok(!blocked.includes('data-action="agents-on"'))
  assert.ok(blocked.includes('class="steps"'))
})

test('the no-board steps stand in for the setup card only on a loaded local workspace without a board', () => {
  assert.equal(noBoardSteps(true, false, { local: true }), true)
  assert.equal(noBoardSteps(false, false, { local: true }), false)
  assert.equal(noBoardSteps(true, true, { local: true }), false)
  assert.equal(noBoardSteps(true, false, { local: false }), false)
  assert.equal(noBoardSteps(true, false, null), false)
})

test('the no-board screen with the skill on, or not yet answered, is only the unnumbered ask step', () => {
  // A copy agents still read while no folder can take the skill counts as on: nothing to turn on.
  const read = { on: false, problem: '<p>', stranded: ['<read>'], asked: false }
  for (const agents of [{ on: true, problem: null, asked: true }, null, read]) {
    const html = noBoardHtml(bare, agents, false, 'ignored')
    assert.ok(!html.includes('class="steps"') && !html.includes('data-action'))
    assert.ok(!html.includes('role="alert"'))
    assert.ok(html.includes('~/bare') && html.includes('“Make cards from docs/plan.md”'))
    assert.ok(html.includes('class="empty no-board" tabindex="-1"'))
  }
})

test('every card field reaches the page escaped, the status included', () => {
  const evil = '"><img src=x onerror=alert(1)>'
  const c = {
    id: 'web-1',
    project: evil,
    title: evil,
    status: evil as any,
    model: evil,
    ref: evil,
    repo: evil,
    deps: [evil],
    check: evil,
    parent: evil,
    notes: [{ at: evil, text: evil }],
    verdict: evil,
  }
  const state: DetailState = {
    busy: false,
    pending: null,
    noteDraft: evil,
    mod: 'Ctrl',
    surface: 'tab',
    statuses: ['pending', 'done'],
    canSend: true,
  }
  const dialog = closeDialogHtml(c, { verdict: evil, writing: false, busy: false, error: evil })
  for (const html of [rowHtml([c], c), cardHtml([c], c), detailHtml([c], c, state), dialog])
    assert.equal(html.includes('<img'), false)
})

test('a group header folds its group: collapsed, only the header with its dot and count shows', () => {
  const list = [card('web-1', 'review'), card('web-2', 'review')]
  const open = groupHtml(list, 'review', list, { showAll: false, project: true })
  assert.ok(
    open.includes('data-group="review" aria-expanded="true"') && open.includes('class="row'),
  )
  const shut = groupHtml(list, 'review', list, { showAll: false, project: true, collapsed: true })
  assert.ok(
    shut.includes('aria-expanded="false"') &&
      shut.includes('<span class="n">2</span>') &&
      shut.includes('class="dot"'),
  )
  assert.equal(shut.includes('class="row'), false)
})

test('the column header folds it; folded, it keeps its header, hides its cards behind one box, and still takes drops', () => {
  const one = [card('web-1', 'done')]
  const three = [card('web-1', 'done'), card('web-2', 'done'), card('web-3', 'done')]
  const open = columnHtml(three, 'done', three, { showAll: false, project: true, openId: null })
  assert.ok(
    open.includes('class="column-head" type="button" data-fold="done" aria-expanded="true"') &&
      open.includes('class="chev"'),
  )
  const shut = columnHtml(three, 'done', three, {
    showAll: false,
    project: true,
    openId: null,
    collapsed: true,
  })
  // The drop code finds targets by `.column[data-status]`.
  assert.ok(shut.includes('class="column is-collapsed" data-status="done"'))
  assert.ok(
    shut.includes('data-fold="done" aria-expanded="false"') &&
      shut.includes('<span class="n">3</span>'),
  )
  assert.ok(
    shut.includes('class="column-empty column-folded" type="button" data-fold="done"') &&
      shut.includes('3 cards hidden'),
  )
  assert.equal(shut.includes('data-open'), false)
  assert.ok(
    columnHtml(one, 'done', one, {
      showAll: false,
      project: true,
      openId: null,
      collapsed: true,
    }).includes('>1 card hidden<'),
  )
})

test('a dropped or closed card leads its new column, pending while it writes', () => {
  const cards = Array.from({ length: 25 }, (_, i) => card(`web-${i}`, 'done'))
  const pending = columnHtml(cards, 'done', cards, {
    showAll: false,
    project: true,
    openId: null,
    pendingId: 'web-24',
  })
  // First, even past the newest-20 cap of Done.
  assert.equal(pending.match(/data-open="([^"]+)"/)?.[1], 'web-24')
  assert.ok(pending.includes('is-pending') && pending.includes('aria-busy="true"'))
})

test("the status control offers only the board's own statuses", () => {
  const c = card('x-1', 'review')
  const studio = detailHtml([c], c, detail)
  assert.ok(studio.includes('data-move="blocked"'))
  const fewer = detailHtml([c], c, {
    ...detail,
    statuses: ['pending', 'progress', 'review', 'done', 'archived'],
  })
  assert.equal(fewer.includes('data-move="blocked"'), false)
  assert.equal((fewer.match(/data-move=/g) ?? []).length, 5)
})

const phases = [
  { n: 1, name: 'First' },
  { n: 2, name: 'Second' },
  { n: 3, name: 'Third' },
]
const phased = [
  card('a', 'done', { phase: 1 }),
  card('b', 'archived', { phase: 1 }),
  card('c', 'progress', { phase: 2 }),
  card('d', 'done', { phase: 2 }),
  card('e', 'pending', { phase: 3 }),
]

test('each phase step shows its state by icon and label, not by colour', () => {
  const steps = phaseSteps(phases, 2, phased)
  const html = phaseStepsHtml(steps, 2, false)
  const step = (n: number) => html.slice(html.indexOf(`data-phase="${n}"`)).split('</button>')[0]
  assert.ok(
    step(1).includes('data-state="done"') &&
      step(1).includes('data-status="done"') &&
      step(1).includes('Phase 1, First, done, 1 of 1 done'),
  )
  assert.ok(
    step(2).includes('data-state="current"') &&
      step(2).includes('data-status="progress"') &&
      step(2).includes('aria-selected="true"'),
  )
  assert.ok(
    step(3).includes('data-state="todo"') &&
      step(3).includes('data-status="pending"') &&
      step(3).includes('aria-selected="false"'),
  )
  assert.equal((html.match(/aria-selected="true"/g) ?? []).length, 1)
  assert.equal(html.includes('ph-name'), false)
  assert.ok(phaseStepsHtml(steps, 2, true).includes('<span class="ph-name">Second</span>'))
  assert.equal(html.includes('class="bar'), false)
})

test('the steps form a tablist with one tab stop: the selected step, or the current one in the all view', () => {
  const steps = phaseSteps(phases, 2, phased)
  const tabStops = (html: string) =>
    [...html.matchAll(/data-phase="(\d)"[^>]*tabindex="0"/g)].map((m) => m[1])
  const picked = phaseStepsHtml(steps, 3, false)
  assert.ok(picked.includes('role="tablist"') && picked.includes('role="tab"'))
  assert.deepEqual(tabStops(picked), ['3'])
  const all = phaseStepsHtml(steps, 'all', false)
  assert.deepEqual(tabStops(all), ['2'])
  assert.equal(all.includes('aria-selected="true"'), false)
})

test('the picked phase has a full-width bar with its name, a Current tag, the done count and the counts', () => {
  const steps = phaseSteps(phases, 2, phased)
  const bar = phaseBarHtml(
    phased.filter((c) => c.phase === 2),
    2,
    steps,
    false,
  )
  assert.ok(bar.includes('2 <span class="sep">·</span> Second') && bar.includes('ph-tag">Current'))
  assert.ok(bar.includes('1 of 2 done <span class="sep">·</span> 50%'))
  assert.ok(bar.includes('aria-label="Phase 2 Second, 1 of 2 done, 50%"'))
  assert.equal(
    phaseBarHtml(
      phased.filter((c) => c.phase === 3),
      3,
      steps,
      false,
    ).includes('ph-tag'),
    false,
  )
  assert.ok(
    phaseBarHtml(
      phased.filter((c) => c.phase === 2),
      2,
      steps,
      true,
    ).includes('ph-sel is-wide'),
  )
})

test('the all-phases view: the board name is pressed, no step is selected, the bar reads All phases, cards carry a phase tag', () => {
  const steps = phaseSteps(phases, 2, phased)
  const html = phasesHtml(phased, steps, 'all', false)
  assert.equal(html.includes('aria-selected="true"'), false)
  assert.ok(html.includes('aria-label="All phases, 2 of 4 done, 50%"'))
  const board = { name: 'arcade', file: '/p/.kanban.json' }
  assert.ok(
    titleHtml(board, ['arcade'], '', { all: true }).includes(
      'data-action="all-phases" aria-pressed="true"',
    ),
  )
  assert.ok(titleHtml(board, ['arcade'], '', { all: false }).includes('aria-pressed="false"'))
  assert.ok(rowHtml(phased, phased[2], { project: false, phases }).includes('Phase 2'))
  assert.equal(rowHtml(phased, phased[2], { project: false }).includes('m-phase'), false)
  assert.ok(
    cardHtml(phased, phased[4], { project: false, phases }).includes('title="Phase 3, Third"'),
  )
})

test('the project picker hides on a one-project board and stays on the personal board; only phases bring a step row', () => {
  const board = { name: 'b', file: '/p/.kanban.json' }
  const one = titleHtml(board, ['arcade'], '', { all: false })
  assert.equal(one.includes('id="project"'), false)
  assert.equal(one.includes('crumb-sep'), false)
  const personal = titleHtml(board, ['orca', 'web', 'studio'], '')
  assert.ok(personal.includes('id="project"') && personal.includes('crumb-sep'))
  assert.equal(personal.includes('data-action="all-phases"'), false)
  assert.equal(personal.includes('<button class="board-name'), false)
  // No phases: the summary draws, as before, with no step row.
  const cards = [card('x', 'done'), card('y', 'pending')]
  assert.equal(summaryHtml(cards).includes('data-phase'), false)
  assert.deepEqual(phaseSteps([], null, cards), [])
})

test("the detail names the card's phase by number and name, or the number alone when the board has no such phase", () => {
  const c = card('web-1', 'pending', { phase: 2 })
  const phases = [
    { n: 1, name: 'Rebuild' },
    { n: 2, name: 'Switch Over & Retire' },
  ]
  for (const surface of ['sidebar', 'tab'] as const) {
    assert.match(
      detailHtml([c], c, { ...detail, surface, phases }),
      /<dt>Phase<\/dt><dd><span class="m-text">2 · Switch Over &amp; Retire<\/span><\/dd>/,
    )
  }
  assert.match(
    detailHtml([c], c, detail),
    /<dt>Phase<\/dt><dd><span class="m-text">2<\/span><\/dd>/,
  )
})

test('the panel with no project for its workspace says why and points at the picker, which asks for a pick', () => {
  const none = noFollowHtml('projects', [])
  assert.match(
    none,
    /<p class="empty-title">No project matches this workspace<\/p><p class="empty-sub">Pick one from the menu above\.<\/p>/,
  )
  assert.ok(!none.includes('projects'))
  assert.ok(!none.includes('<button'))
  const tie = noFollowHtml('shared<x>', ['orca', 'pantry', 'web'])
  assert.match(tie, /<p class="empty-title">Several projects match this workspace<\/p>/)
  const many = noFollowHtml('shared', ['api', 'cli', 'orca', 'pantry', 'web'])
  assert.match(many, /is named as often by api, cli, orca and 2 more\. Pick one/)
  assert.ok(!many.includes('pantry'))
  assert.match(
    tie,
    /<code>shared&lt;x&gt;<\/code> is named as often by orca, pantry and web\. Pick one from the menu above\./,
  )
  // Waiting for a pick, the picker shows even with one project, since the message points at it.
  assert.match(
    titleHtml({ name: 'b', file: '/b' }, ['solo'], '', undefined, true),
    /data-menu="project"/,
  )
  const picker = titleHtml(
    { name: 'projects', file: '/s/projects.json' },
    ['orca', 'web'],
    '',
    undefined,
    true,
  )
  assert.match(
    picker,
    /<button class="picker is-unpicked" type="button" id="project" data-menu="project" aria-haspopup="listbox" aria-expanded="false" aria-label="Project: Pick a project"/,
  )
  assert.match(picker, /<span class="picker-label">Pick a project<\/span>/)
  assert.ok(!picker.includes('class="sq"'))
  // A picked board reads as before: All projects, or the project with its mark.
  assert.match(
    titleHtml({ name: 'projects', file: '/s/projects.json' }, ['orca', 'web'], '', undefined),
    /<span class="picker-label">All projects<\/span>/,
  )
  assert.match(
    titleHtml({ name: 'projects', file: '/s/projects.json' }, ['orca', 'web'], 'web', undefined),
    /class="sq"[^>]*><\/i><span class="picker-label">web<\/span>/,
  )
  // Its menu: All projects, then each project with its mark; nothing is current while unpicked.
  const groups = projectMenuGroups(['orca', 'web'])
  assert.deepEqual(
    groups[0].items.map((i) => i.value),
    ['*', 'orca', 'web'],
  )
  assert.equal(groups[0].label, undefined)
  const list = menuListHtml('project', { label: 'Project', groups, current: null }, 0)
  assert.equal((list.match(/aria-selected="true"/g) ?? []).length, 0)
  assert.ok(!list.includes('menu-head'))
})

test('the panel footer says whether agents know about the boards, with a switch, and nothing to press when something else is there', () => {
  const on = footHtml(
    'Board updated today 14:02',
    true,
    { on: true, problem: null, asked: true },
    false,
    '',
  )
  assert.match(on, /^<div class="foot-time">Board updated today 14:02<\/div>/)
  assert.match(
    on,
    />Agents know about your boards<\/span><button [^>]*role="switch" aria-checked="true" aria-labelledby="foot-agents-text" data-action="agents-off"[^>]*><\/button>/,
  )
  const off = footHtml(
    '',
    true,
    { on: false, problem: null, asked: true },
    true,
    'EACCES: permission denied',
  )
  assert.ok(!/Board updated/.test(off))
  assert.match(
    off,
    /Agents don't know about your boards: they won't add or work cards<\/span><button [^>]*role="switch" aria-checked="false"[^>]*data-action="agents-on"[^>]*disabled><\/button>/,
  )
  assert.match(off, /<p class="foot-error" role="alert">EACCES: permission denied<\/p>$/)
  const other = footHtml(
    '',
    true,
    { on: false, problem: 'something else is at ~/.claude/skills/agent-kanban', asked: true },
    false,
    '',
  )
  assert.match(
    other,
    /Agents don't know about your boards: something else is at ~\/\.claude\/skills\/agent-kanban<\/span>/,
  )
  assert.ok(!/<button/.test(other))
  // A folder left out while the other takes the skill: the switch stays, and a line below names
  // the agents left out.
  const gap = footHtml(
    '',
    true,
    { on: true, problem: null, gap: 'Not written for Claude Code: <x>', asked: true },
    false,
    '',
  )
  assert.match(
    gap,
    /aria-checked="true"[^>]*data-action="agents-off"[^>]*><\/button><\/div><p class="foot-gap">Not written for Claude Code: &lt;x&gt;<\/p>$/,
  )
  // Until the worker answers there is no agents line.
  assert.equal(footHtml('', true, null, false, ''), '')
})

test('the footer names each copy agents still read that the switch cannot reach, in place of the problem line when there is no switch', () => {
  const read = ['Read by Claude Code: <a>', 'Read by other agents: <b>']
  const withSwitch = footHtml(
    '',
    true,
    { on: false, problem: null, gap: 'Not written: <c>', stranded: read, asked: true },
    false,
    '',
  )
  assert.match(
    withSwitch,
    /data-action="agents-on"[^>]*><\/button><\/div><p class="foot-gap">Read by Claude Code: &lt;a&gt;<\/p><p class="foot-gap">Read by other agents: &lt;b&gt;<\/p><p class="foot-gap">Not written: &lt;c&gt;<\/p>$/,
  )
  const without = footHtml(
    '',
    true,
    { on: false, problem: '<p>', gap: 'Not written: <c>', stranded: read, asked: true },
    false,
    '',
  )
  assert.ok(!/<button|know about your boards|&lt;p&gt;/.test(without))
  assert.match(
    without,
    /<span class="foot-agents-text">Read by Claude Code: &lt;a&gt;<\/span><\/div><p class="foot-gap">Read by other agents: &lt;b&gt;<\/p><p class="foot-gap">Not written: &lt;c&gt;<\/p>$/,
  )
})

test("the footer's off text says what agents will not do, and its tooltip adds that Send to agent and the CLI still work", () => {
  const off = footHtml('', false, { on: false, problem: null, asked: true }, false, '')
  assert.match(off, />Agents don't know about your boards: they won't add or work cards<\/span>/)
  const tip = /id="foot-agents-text" title="([^"]*)"/.exec(off)![1]
  assert.match(
    tip,
    /A skill in ~\/\.claude\/skills\/agent-kanban for Claude Code, and the same in ~\/\.agents\/skills\/agent-kanban for Codex, Gemini CLI[^]*\n\nSend to agent and the kanban CLI still work without it\.$/,
  )
  const on = footHtml('', false, { on: true, problem: null, asked: true }, false, '')
  assert.ok(!on.includes('still work without it'))
})

test('the setup card is offered only while agents are off and the person has not chosen, with Turn on and Not now', () => {
  const unasked = { on: false, problem: null, asked: false }
  const card = setupHtml(unasked, false, '')
  assert.match(card, /Let agents use your boards/)
  assert.match(
    card,
    /Claude Code, Codex, Gemini CLI[^]*“track this”[^]*“work web-12”[^]*<code>~\/\.claude\/skills<\/code> and <code>~\/\.agents\/skills<\/code>[^]*switch at the bottom/,
  )
  assert.match(card, /data-action="agents-on">Turn on<\/button>/)
  assert.match(card, /data-action="agents-later">Not now<\/button>/)
  assert.ok(!/disabled|role="alert"/.test(card))
  for (const hidden of [
    null,
    { on: true, problem: null, asked: false },
    { on: false, problem: null, asked: true },
    // No folder can take the skill, and agents still read a copy the footer names.
    { on: false, problem: '<p>', stranded: ['<read>'], asked: false },
  ])
    assert.equal(setupHtml(hidden, false, ''), '')
  // With a copy out of reach and a folder that can take the skill, Turn on is still offered.
  assert.match(
    setupHtml({ on: false, problem: null, stranded: ['<read>'], asked: false }, false, ''),
    /data-action="agents-on">Turn on/,
  )
})

test('the setup card shows a problem in place of Turn on, waits while a write runs, and shows a failed press, which the footer then leaves out', () => {
  const problem = 'something else is at ~/.agents/skills/agent-kanban'
  const blocked = setupHtml({ on: false, problem, asked: false }, false, '')
  assert.ok(blocked.includes(`<p class="setup-problem">${problem}</p>`))
  assert.ok(!blocked.includes('Turn on'))
  assert.match(blocked, /data-action="agents-later">Not now<\/button>/)
  const busy = setupHtml({ on: false, problem: null, asked: false }, true, '')
  assert.equal((busy.match(/ disabled>/g) ?? []).length, 2)
  const unasked = { on: false, problem: null, asked: false }
  const failed = setupHtml(unasked, false, 'EACCES: permission denied')
  assert.match(failed, /<p class="setup-error" role="alert">EACCES: permission denied<\/p>/)
  assert.ok(!footHtml('', false, unasked, false, 'EACCES').includes('foot-error'))
  assert.ok(
    footHtml('', false, { ...unasked, asked: true }, false, 'EACCES').includes('foot-error'),
  )
})

test("the setup card's buttons take focus back through footFocus: while busy, once enabled again after a failure, and not once focus moves", () => {
  // Pressed: the card repaints with the buttons disabled.
  assert.deepEqual(footFocus('button', false, false), { focus: false, pending: true })
  // The failure repaints them enabled, and focus is still on the body.
  assert.deepEqual(footFocus('body', true, true), { focus: true, pending: false })
  // The person clicked elsewhere meanwhile.
  assert.deepEqual(footFocus('other', true, true), { focus: false, pending: false })
})

test('the panel footer says when the board was updated only while cards are listed, and keeps the agents line in every state', () => {
  for (const agents of [
    { on: true, problem: null, asked: true },
    { on: false, problem: null, asked: true },
  ]) {
    const empty = footHtml('Board updated today 14:02', false, agents, false, '')
    assert.ok(!/Board updated/.test(empty))
    assert.match(empty, /^<div class="foot-agents[^"]*">/)
    assert.match(
      empty,
      agents.on
        ? /aria-checked="true"[^>]*data-action="agents-off"/
        : /aria-checked="false"[^>]*data-action="agents-on"/,
    )
    const listed = footHtml('Board updated today 14:02', true, agents, false, '')
    assert.match(
      listed,
      /^<div class="foot-time">Board updated today 14:02<\/div><div class="foot-agents/,
    )
  }
})

test('the footer switch takes focus back after a press repaints it, until focus goes elsewhere', () => {
  // Pressed: the old button had focus, the new one is disabled while the write runs.
  assert.deepEqual(footFocus('button', false, false), { focus: false, pending: true })
  assert.deepEqual(footFocus('body', true, false), { focus: false, pending: true })
  assert.deepEqual(footFocus('body', true, true), { focus: true, pending: false })
  assert.deepEqual(footFocus('button', false, true), { focus: true, pending: false })
  // Focus moved to another control, or never was on the button: left alone.
  assert.deepEqual(footFocus('other', true, true), { focus: false, pending: false })
  assert.deepEqual(footFocus('body', false, true), { focus: false, pending: false })
})

test('the find bar is in the detail only while open, labelled, with its query escaped', () => {
  const c = card('web-1', 'pending')
  assert.ok(!detailHtml([c], c, detail).includes('find-input'))
  const h = detailHtml([c], c, { ...detail, find: { query: '"<b>' } })
  assert.ok(h.includes('value="&quot;&lt;b&gt;"'))
  assert.ok(h.includes('aria-label="Find in card"'))
  assert.ok(h.includes('id="find-count" class="find-count" aria-live="polite"'))
  assert.ok(h.includes('aria-label="Previous match"') && h.includes('(Shift+Enter)'))
  assert.ok(h.includes('aria-label="Next match"') && h.includes('title="Next match (Enter)"'))
  assert.ok(h.includes('aria-label="Close find"'))
})

test('the description is a section between the props and the check, rendered as Markdown', () => {
  const c = card('web-1', 'pending', {
    description: 'Why *it* matters.\n\n- `a`\n- b',
    check: 'Holds',
  })
  const html = detailHtml([c], c, detail)
  const at = html.indexOf('<h3 class="label">Description</h3>')
  assert.ok(at > html.indexOf('</dl>'))
  assert.ok(at < html.indexOf('<h3 class="label">Check</h3>'))
  assert.ok(
    html.includes('<div class="d-desc-body md" id="desc-body"><p>Why <em>it</em> matters.</p>'),
  )
  assert.ok(html.includes('<li><code>a</code></li>'))
  assert.equal(html.includes('desc-toggle'), false)
  assert.equal(html.includes('is-folded'), false)
})

test('a card without a description has no section and no heading', () => {
  for (const description of [undefined, null, '', '  \n']) {
    const c = card('web-1', 'pending', { description })
    const html = detailHtml([c], c, detail)
    assert.equal(html.includes('Description'), false)
    assert.equal(html.includes('d-desc'), false)
  }
})

test('a long description is folded with a Show more button, and Show less once open', () => {
  const c = card('web-1', 'pending', { description: 'Long text' })
  const folded = detailHtml([c], c, { ...detail, descLong: true })
  assert.ok(folded.includes('class="d-desc-body md is-folded" id="desc-body"'))
  assert.ok(
    folded.includes(
      '<button class="link-btn" type="button" data-action="desc-toggle" aria-expanded="false" aria-controls="desc-body">Show more</button>',
    ),
  )
  const open = detailHtml([c], c, { ...detail, descLong: true, descOpen: true })
  assert.equal(open.includes('is-folded'), false)
  assert.ok(open.includes('aria-expanded="true" aria-controls="desc-body">Show less</button>'))
})

test('a done card shows the verdict as Markdown inside the Completed box', () => {
  const done = card('web-1', 'done', {
    verdict: 'Checked `Set-Cookie`:\n\n- `Secure` is set\n- `HttpOnly` is set',
  })
  const html = detailHtml([done], done, detail)
  const box = html.slice(html.indexOf('class="verdict"'), html.indexOf('class="d-section"'))
  assert.ok(box.includes('<code>Set-Cookie</code>'))
  assert.ok(
    box.includes(
      '<ul><li><code>Secure</code> is set</li><li><code>HttpOnly</code> is set</li></ul>',
    ),
  )
  assert.equal(box.includes('`'), false)
})

test('with sizes on, a sized card shows its size as the last item of its line, on the row and the card', () => {
  const sized = card('web-1', 'pending', { repo: 'web-app', model: 'sonnet', size: 'M' })
  const pill = '<span class="m-size" data-size="M" title="Size M">M</span>'
  for (const html of [
    rowHtml([sized], sized, { sizes: true }),
    cardHtml([sized], sized, { sizes: true }),
    columnHtml([sized], 'pending', [sized], {
      showAll: false,
      project: false,
      openId: null,
      sizes: true,
    }),
    groupHtml([sized], 'pending', [sized], { showAll: false, project: false, sizes: true }),
  ]) {
    assert.ok(html.includes(pill), html)
    assert.ok(html.includes(`${pill}</span></span>`), 'the pill closes the second line')
  }
  // Sizes off, or a card without a size, or with a size the pages do not know: no pill.
  const unsized = card('web-2', 'pending', { model: 'sonnet' })
  const odd = card('web-3', 'pending', { model: 'sonnet', size: 'XXL' as any })
  assert.ok(!rowHtml([sized], sized).includes('m-size'))
  assert.ok(!cardHtml([sized], sized, { sizes: false }).includes('m-size'))
  assert.ok(!rowHtml([unsized], unsized, { sizes: true }).includes('m-size'))
  assert.ok(!rowHtml([odd], odd, { sizes: true }).includes('m-size'))
  assert.equal(sizeTag(null), '')
  // A sized card with nothing else holds the pill alone, at the end of its second line.
  const bare = card('web-4', 'pending', { size: 'XS' })
  assert.ok(
    rowHtml([bare], bare, { project: false, sizes: true }).includes(
      '<span class="meta"><span class="meta-line"></span><span class="meta-line"><span class="m-size" data-size="XS" title="Size XS">XS</span></span></span>',
    ),
  )
})

test('every card has two lines under its title: who works it and how it stands, then what it points at', () => {
  const all = [
    card('web-1', 'pending'),
    card('web-2', 'progress', {
      model: 'sonnet',
      deps: ['web-1'],
      ref: 'ACME-1',
      repo: 'site-backend',
      phase: 2,
      size: 'L',
    }),
  ]
  const opts = { phases: [{ n: 2, name: 'Account settings' }], sizes: true }
  for (const html of [rowHtml(all, all[1], opts), cardHtml(all, all[1], opts)]) {
    const second = html.indexOf('<span class="meta-line">', html.indexOf('class="meta-line"') + 1)
    const at = (name: string) => html.indexOf(`class="${name}"`)
    assert.ok(html.includes('<span class="meta"><span class="meta-line"><span class="m-model"'))
    assert.ok(at('m-model') < at('m-deps') && at('m-deps') < second, 'model and deps first')
    assert.ok(second < at('m-project'), 'then the project')
    for (const [a, b] of [
      ['m-project', 'm-item m-phase'],
      ['m-item m-phase', 'm-item m-ref'],
      ['m-item m-ref', 'm-item m-repo'],
      ['m-item m-repo', 'm-size'],
    ])
      assert.ok(at(a) < at(b), `${a} before ${b}`)
  }
  // A card with none of these keeps both lines, empty, so it is as tall as one that fills them.
  const empty =
    '<span class="meta"><span class="meta-line"></span><span class="meta-line"></span></span>'
  assert.ok(rowHtml(all, all[0], { project: false }).endsWith(`${empty}</span></button>`))
  assert.ok(cardHtml(all, all[0], { project: false, sizes: true }).endsWith(`${empty}</button>`))
})

test('with sizes on, the detail has a Size row whose button opens the size menu; off, it has none', () => {
  const sized = card('web-1', 'pending', { model: 'sonnet', size: 'XL' })
  const unsized = card('web-2', 'pending', { model: 'sonnet' })
  const on = { ...detail, sizes: true }
  const row = detailHtml([sized], sized, on)
  assert.ok(row.includes('<dt>Size</dt>'))
  assert.match(
    row,
    /<button class="size-pick" type="button" id="size-pick" data-menu="size" aria-haspopup="listbox" aria-expanded="false" aria-label="Size: XL"/,
  )
  assert.ok(row.includes('<span class="m-size" data-size="XL" aria-hidden="true">XL</span>'))
  // Under Done by, above the repo and ref.
  assert.ok(row.indexOf('<dt>Done by</dt>') < row.indexOf('<dt>Size</dt>'))
  const none = detailHtml([unsized], unsized, on)
  assert.ok(none.includes('class="size-pick is-none"'))
  assert.ok(none.includes('aria-label="Size: none"'))
  assert.ok(none.includes('<span>Set size</span>'))
  assert.ok(!detailHtml([sized], sized, detail).includes('Size'))
  // While its write runs it shows the spinner and stays enabled, so it keeps focus; other writes
  // leave it as it is.
  const saving = detailHtml([sized], sized, { ...on, busy: true, pending: 'size' })
  assert.match(
    saving,
    /id="size-pick"[^>]*aria-busy="true"><span class="m-size"[^>]*>XL<\/span><span class="spinner"[^>]*><\/span><\/button>/,
  )
  assert.ok(!/id="size-pick"[^>]*disabled/.test(saving))
  const noting = detailHtml([sized], sized, { ...on, busy: true, pending: 'note' })
  assert.ok(!/id="size-pick"[^>]*aria-busy/.test(noting))
  // A size write disables the other write controls like any write, and marks the card so they keep
  // their look (ui/props.css); another write does not.
  const sizing = detailHtml([sized], sized, { ...on, busy: true, pending: 'size' })
  assert.ok(sizing.startsWith('<article class="detail is-sizing"'))
  assert.match(sizing, /data-move="done"[^>]*disabled/)
  assert.match(sizing, /class="btn outline close-card"[^>]*disabled/)
  assert.match(sizing, /id="note-draft"[^>]*disabled/)
  assert.ok(noting.startsWith('<article class="detail"'))
  // Add note says whether it has a draft to send, so a size write keeps its filled look (ui/props.css).
  const drafted = detailHtml([sized], sized, { ...on, busy: true, pending: 'size', noteDraft: 'x' })
  assert.match(
    drafted,
    /<button class="btn primary has-draft" type="button" data-action="note" disabled>/,
  )
  assert.match(sizing, /<button class="btn primary" type="button" data-action="note" disabled>/)
  assert.ok(detailHtml([sized], sized, on).startsWith('<article class="detail"'))
})

test('the size menu offers the five sizes as pills, smallest first, then No size', () => {
  const groups = sizeMenuGroups()
  assert.deepEqual(
    groups.map((g) => g.items.map((it) => it.value)),
    [['XS', 'S', 'M', 'L', 'XL'], ['']],
  )
  assert.deepEqual(
    groups.flatMap((g) => g.items.map((it) => it.label)),
    ['XS', 'S', 'M', 'L', 'XL', 'No size'],
  )
  const list = menuListHtml('size', { label: 'Size', groups, current: 'L' }, 3)
  assert.ok(list.includes('id="size-list"'))
  assert.ok(
    list.includes(
      '<span class="menu-icon"><span class="m-size" data-size="L" aria-hidden="true">L</span></span>',
    ),
  )
  assert.match(
    list,
    /aria-selected="true"[^>]*><span class="menu-icon"><span class="m-size" data-size="L"/,
  )
  assert.ok(!list.includes('menu-detail'), 'no descriptions')
})

const STATUS_ORDER: Status[] = ['pending', 'progress', 'review', 'blocked', 'done']

test('the card menu moves to each status of the board, sends and copies', () => {
  const groups = cardMenuGroups(card('board-1', 'review'), STATUS_ORDER, true)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].label, 'Move to')
  assert.deepEqual(
    groups[0].items.map((it) => [it.value, it.label]),
    [
      ['move:pending', 'Pending'],
      ['move:progress', 'In progress'],
      ['move:review', 'In review'],
      ['move:blocked', 'Blocked'],
      ['move:done', 'Done…'],
    ],
  )
  // Each status icon is hidden from screen readers, which read the label.
  assert.ok(groups[0].items.every((it) => it.icon?.startsWith('<span aria-hidden="true">')))
  assert.equal(groups[1].label, undefined)
  assert.deepEqual(
    groups[1].items.map((it) => [it.value, it.label]),
    [
      ['send', 'Send to agent…'],
      ['copy', 'Copy ID'],
    ],
  )
  // The card's own status is the menu's current item, checked and where the keyboard starts.
  const list = menuListHtml('card', { label: 'Card', groups, current: 'move:review' }, 2)
  assert.match(list, /id="card-opt-2"[^>]*aria-selected="true"/)
})

test('the card menu follows the board: its statuses in order, no Send for a done card or without a board', () => {
  const values = (g: ReturnType<typeof cardMenuGroups>) => itemsOf(g).map((it) => it.value)
  assert.deepEqual(values(cardMenuGroups(card('a-1', 'done'), STATUS_ORDER, true)), [
    ...STATUS_ORDER.map((s) => `move:${s}`),
    'copy',
  ])
  assert.deepEqual(values(cardMenuGroups(card('a-1', 'archived'), ['pending', 'done'], true)), [
    'move:pending',
    'move:done',
    'copy',
  ])
  assert.ok(!values(cardMenuGroups(card('a-1', 'pending'), STATUS_ORDER, false)).includes('send'))
  assert.ok(values(cardMenuGroups(card('a-1', 'pending'), STATUS_ORDER, true)).includes('send'))
})

test('the card menu footer is the size, one pressed, set from any item', () => {
  const set: string[] = []
  const f = cardSizeFooter({ size: 'L' }, (s) => set.push(s))
  assert.equal(f.label, 'Size')
  assert.equal(f.forItems, undefined)
  assert.deepEqual(
    f.options.map((o) => o.label),
    ['XS', 'S', 'M', 'L', 'XL', 'No size'],
  )
  assert.equal(f.value, 'L')
  assert.equal(footerKey(f, 'move:pending', 'ArrowRight'), 'XL')
  assert.equal(chooseFooter(f, 'S'), 'Size S')
  assert.equal(chooseFooter(f, 'huge'), null)
  assert.equal(chooseFooter(f, ''), 'No size')
  assert.deepEqual(set, ['S', ''])
  assert.equal(
    footerKey(
      cardSizeFooter({ size: 'XL' }, () => {}),
      undefined,
      'ArrowRight',
    ),
    '',
  )
  // No size is pressed for a card without a size, and Left steps back to XL.
  const none = cardSizeFooter({}, () => {})
  assert.match(menuFooterHtml(none), /data-foot="" aria-pressed="true">No size</)
  assert.equal(footerKey(none, undefined, 'ArrowLeft'), 'XL')
  assert.equal(footerKey(none, undefined, 'ArrowRight'), '')
})

test('the status picker names each status as the rest of the panel does', () => {
  const c = card('board-1', 'progress')
  const h = detailHtml([c], c, detail)
  for (const name of ['In progress', 'In review'])
    assert.ok(h.includes(`<span>${name}</span></button>`), name)
})

// Sort and filter.
type Sort = { by: 'id' | 'size' | 'activity'; desc: boolean }
type Filters = {
  sizes: ('' | 'XS' | 'S' | 'M' | 'L' | 'XL')[]
  who: string[]
  tickets: string[]
  ready: boolean
}
type Tickets = { shown: string[]; more: number; open: boolean } | null
const view = (
  extra: { sort?: Sort; sizes?: boolean; filters?: Partial<Filters>; tickets?: Tickets } = {},
) => ({
  sort: extra.sort ?? { by: 'id' as const, desc: false },
  sizes: extra.sizes ?? true,
  filters: { sizes: [], who: [], tickets: [], ready: false, ...extra.filters },
  models: ['you', 'main', 'opus', ''],
  tickets: extra.tickets ?? null,
})
const pressedValues = (h: string, action: string) =>
  [
    ...h.matchAll(
      new RegExp(
        `data-action="${action}" data-value="([^"]*)"(?: data-size="\\w+")? aria-pressed="true"`,
        'g',
      ),
    ),
  ].map((m) => m[1])

test('the panel: the sort field and direction, the size and model toggles, the switch, then Reset', () => {
  const idle = displayPanelHtml(view())
  assert.deepEqual(pressedValues(idle, 'sort-by'), ['id'])
  assert.ok(/data-action="sort-flip" aria-label="Lowest first" title="Lowest first">/.test(idle))
  for (const v of ['id', 'size', 'activity']) assert.ok(idle.includes(`data-value="${v}"`), v)
  assert.deepEqual(pressedValues(idle, 'toggle-size'), [])
  assert.ok(idle.includes('data-value="" aria-pressed="false">None<'))
  assert.ok(idle.includes('data-value="XS" data-size="XS" aria-pressed="false">XS<'))
  // The models offered, `you` with its icon, then None for cards without one.
  assert.deepEqual(
    [...idle.matchAll(/data-action="toggle-who" data-value="([^"]*)"/g)].map((m) => m[1]),
    ['you', 'main', 'opus', ''],
  )
  assert.ok(/data-value="you" aria-pressed="false"><svg/.test(idle))
  // Each field is a group named by its label, with Clear only while it has picks.
  assert.ok(idle.includes('role="group" aria-labelledby="dp-size-label"'))
  assert.ok(!idle.includes('data-action="clear-size"') && !idle.includes('data-action="clear-who"'))
  assert.ok(idle.includes('role="switch" aria-checked="false" data-action="ready"'))
  assert.ok(/data-action="reset-display" disabled/.test(idle))
  const set = displayPanelHtml(
    view({
      sort: { by: 'size', desc: true },
      filters: { sizes: ['', 'XS'], who: ['opus', 'you'], ready: true },
    }),
  )
  assert.deepEqual(pressedValues(set, 'sort-by'), ['size'])
  assert.ok(/aria-label="Largest first" title="Largest first">/.test(set))
  assert.deepEqual(pressedValues(set, 'toggle-size'), ['XS', ''])
  assert.deepEqual(pressedValues(set, 'toggle-who'), ['you', 'opus'])
  assert.ok(set.includes('data-action="clear-size" aria-label="Clear Size"'))
  assert.ok(set.includes('data-action="clear-who" aria-label="Clear Who"'))
  assert.ok(set.includes('aria-checked="true" data-action="ready"'))
  assert.ok(!/data-action="reset-display" disabled/.test(set))
})

test('the Ticket field: a toggle per ticket shown, one for the rest, and the line on the cards', () => {
  // None under All projects, or with no ticket to offer.
  assert.ok(!displayPanelHtml(view()).includes('dp-ticket-label'))
  const none = displayPanelHtml(view({ tickets: { shown: [], more: 0, open: false } }))
  assert.ok(!none.includes('dp-ticket-label'))
  const shown = ['ACME-1', 'docs/<a>.md']
  const h = displayPanelHtml(
    view({ filters: { tickets: ['ACME-1'] }, tickets: { shown, more: 3, open: false } }),
  )
  assert.deepEqual(pressedValues(h, 'toggle-ticket'), ['ACME-1'])
  assert.ok(h.includes('data-value="docs/&lt;a&gt;.md" aria-pressed="false"><svg'))
  assert.ok(h.includes('data-action="more-tickets" aria-expanded="false">+3 more<'))
  assert.ok(h.includes('data-action="clear-ticket" aria-label="Clear Ticket"'))
  assert.ok(h.includes('For any other, click the ticket on a card.'))
  const at = (s: string) => h.indexOf(s)
  assert.ok(at('dp-who-label') < at('dp-ticket-label') && at('dp-ticket-label') < at('dp-ready'))
  const open = displayPanelHtml(view({ tickets: { shown, more: 3, open: true } }))
  assert.ok(open.includes('data-action="more-tickets" aria-expanded="true">Show fewer<'))
  const all = displayPanelHtml(view({ tickets: { shown, more: 0, open: false } }))
  assert.ok(!all.includes('more-tickets') && !all.includes('clear-ticket'))
})

test('the direction says the order in words, its arrow up for ascending', () => {
  const say = (sort: Sort) =>
    /data-action="sort-flip" aria-label="([^"]+)"/.exec(displayPanelHtml(view({ sort })))?.[1]
  assert.equal(say({ by: 'id', desc: true }), 'Highest first')
  assert.equal(say({ by: 'size', desc: false }), 'Smallest first')
  assert.equal(say({ by: 'activity', desc: true }), 'Newest first')
  assert.equal(say({ by: 'activity', desc: false }), 'Oldest first')
  assert.equal(orderText({ by: 'activity', desc: true }), 'Newest first')
})

test('with sizes off the panel has no Size field and the sort no Size field', () => {
  const off = displayPanelHtml(view({ sizes: false }))
  assert.ok(!off.includes('toggle-size') && !off.includes('data-value="size"'))
  assert.ok(off.includes('toggle-who') && off.includes('data-value="activity"'))
})

test('a chip per choice set, each opening the panel and dropped by its x, then Clear', () => {
  assert.equal(chipsHtml(view()), '')
  assert.equal(displayActive(view()), false)
  assert.equal(displayActive(view({ sort: { by: 'id', desc: true } })), true)
  assert.equal(displayActive(view({ sort: { by: 'activity', desc: true } })), true)
  const h = chipsHtml(
    view({
      sort: { by: 'size', desc: false },
      filters: { sizes: ['S', 'XS'], who: [''], tickets: ['ACME-1', 'ACME-2'], ready: true },
    }),
  )
  assert.ok(/aria-label="Sort: Size, smallest first">Sort: Size<svg/.test(h))
  assert.ok(h.includes('aria-label="Remove Sort: Size, smallest first"'))
  assert.ok(/aria-label="Size XS, S">Size XS, S</.test(h))
  assert.ok(/aria-label="Who No model">Who No model</.test(h))
  assert.ok(h.includes('aria-label="Ticket ACME-1, ACME-2">Ticket ACME-1, ACME-2<'))
  assert.ok(/aria-label="Ready to start">Ready to start</.test(h))
  // Each chip's button carries its own key, so a repaint keeps focus on that chip.
  assert.deepEqual(
    [
      ...h.matchAll(
        /data-chip="(\w+)"><button class="chip-btn" type="button" data-action="open-display" data-value="(\w+)"/g,
      ),
    ].map((m) => [m[1], m[2]]),
    [
      ['sort', 'sort'],
      ['size', 'size'],
      ['who', 'who'],
      ['ticket', 'ticket'],
      ['ready', 'ready'],
    ],
  )
  for (const drop of ['drop-sort', 'drop-size', 'drop-who', 'drop-ticket', 'drop-ready'])
    assert.ok(h.includes(`data-action="${drop}"`), drop)
  assert.ok(h.includes('aria-label="Remove Size XS, S"'))
  assert.ok(/data-action="reset-display">Clear</.test(h))
})

test('sizes and models read in order, with No size and No model last', () => {
  assert.equal(sizesText(['', 'XL', 'XS']), 'XS, XL, No size')
  assert.equal(whoText(['sonnet', '', 'main', 'you']), 'you, main, sonnet, No model')
})

test('filters that hide every card say so and offer to clear them; a search speaks first', () => {
  const h = emptyHtml('next', '', true)
  assert.ok(h.includes('No cards match the filters'))
  assert.ok(h.includes('data-action="clear-filters"'))
  assert.ok(emptyHtml('next', 'zzz', true).includes('data-action="clear-search"'))
  assert.ok(emptyHtml('next', '').includes('Nothing waiting'))
})

test('a dropped chip hands focus to the chip after it, else Clear, else the sort and filter button', () => {
  const d = view({ sort: { by: 'size', desc: false }, filters: { sizes: ['S'], ready: true } })
  assert.deepEqual(chipKeys(d), ['sort', 'size', 'ready'])
  assert.deepEqual(
    [...chipsHtml(d).matchAll(/data-chip="(\w+)"/g)].map((m) => m[1]),
    chipKeys(d),
  )
  assert.equal(focusAfterDrop(['sort', 'size', 'ready'], 'size', ['sort', 'ready']), 'ready')
  assert.equal(focusAfterDrop(['sort', 'size', 'ready'], 'ready', ['sort', 'size']), 'clear')
  assert.equal(focusAfterDrop(['who'], 'who', []), 'toggle')
})

test('the skill dialog names each edited copy, and its buttons wait while the turn off runs', () => {
  const d = skillOffDialogHtml(['~/.claude/<skills>'], false)
  assert.match(d, /<h2 class="dlg-title" id="dialog-title">Turn off the agent skill\?<\/h2>/)
  assert.match(
    d,
    /You edited the skill in <code>~\/\.claude\/&lt;skills&gt;<\/code>\. Turning it off deletes your changes\./,
  )
  assert.match(
    d,
    /<button class="btn ghost" type="button" data-action="cancel-skill-off">Cancel<\/button><button class="btn primary" type="button" data-action="agents-off-confirm">Turn off<\/button>/,
  )
  assert.match(
    skillOffDialogHtml(['~/.claude/skills', '~/.agents/skills'], false),
    /You edited the skill in <code>~\/\.claude\/skills<\/code> and <code>~\/\.agents\/skills<\/code>\. Turning it off/,
  )
  assert.equal(skillOffDialogHtml(['~/.claude/skills'], true).match(/ disabled>/g)?.length, 2)
})

test('a note’s images show under its text: a thumbnail, a loading place or a plain message', () => {
  const c = card('web-1', 'progress', {
    notes: [
      { at: '2026-12-10 11:18', text: 'Plain' },
      { at: '2026-12-10 11:19', text: 'Shots', images: ['f/"a".png', 'f/b.png', 'f/c.png'] },
    ],
  })
  const html = detailHtml([c], c, {
    ...detail,
    image: (p) =>
      p === 'f/"a".png'
        ? { state: 'ready', url: 'blob:x' }
        : p === 'f/c.png'
          ? { state: 'failed' }
          : { state: 'loading' },
  })
  assert.equal(html.match(/class="note-images"/g)?.length, 1)
  assert.ok(html.includes('data-action="open-image" data-image="f/&quot;a&quot;.png"'))
  assert.ok(html.includes('aria-label="Open image 1 of 3"'))
  assert.equal(html.match(/<img /g)?.length, 1)
  assert.ok(html.includes('<img src="blob:x" alt="" />'))
  assert.ok(html.includes('aria-label="Loading image"'))
  assert.ok(html.includes('This image is missing or cannot be read.'))
  // Without a loader every image is a loading place, never a broken icon.
  assert.ok(!detailHtml([c], c, detail).includes('<img'))
})

test('an open image has zoom and Close buttons and a scroller that takes focus', () => {
  const html = imageViewHtml('web-<1>', 'blob:"x')
  assert.ok(html.includes('aria-label="Close image"'))
  for (const label of ['Zoom in', 'Zoom out']) assert.ok(html.includes(`aria-label="${label}"`))
  assert.ok(html.includes('id="image-scroll" tabindex="0"'))
  assert.ok(html.includes('src="blob:&quot;x"'))
  assert.ok(html.includes('<span>Image</span>'))
  assert.ok(!html.includes('image-next'), 'a lone image has no arrows')
  assert.ok(imageViewHtml('web-1', 'x', { at: 1, of: 2 }).includes('aria-label="Next image"'))
  assert.ok(imageViewHtml('web-1', 'x', { at: 2, of: 3 }).includes('Image </span>2 of 3'))
  assert.ok(!html.includes('web-<1>'))
})
