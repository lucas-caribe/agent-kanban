// Every preview state renders without a browser and shows the element it exists for. When
// ui/view.ts or a page shell changes shape, this fails until scripts/preview/pages.ts follows.
import { assert, test } from 'orca/testing'
import { renderPages } from '../pages'

const pages = renderPages('file:///app.css')
// Tolerant of case, attributes and whitespace in the tags.
const scripts = (h: string) =>
  [...h.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\b[^>]*>/gi)].map((m) => m[1])
const scriptTags = (h: string) => h.match(/<script\b[^>]*>/gi) ?? []

test('the preview has a page for each state, with distinct names', () => {
  assert.ok(pages.length >= 30)
  assert.equal(new Set(pages.map((p) => p.name)).size, pages.length)
})

for (const p of pages) {
  test(`preview page ${p.name} renders and shows ${p.key}`, () => {
    assert.ok(p.html.includes(p.key), `${p.name} lacks ${p.key}`)
    assert.deepEqual(scriptTags(p.html).slice(1), [], 'only the one inline script')
    assert.ok(
      scriptTags(p.html).every((t) => t === '<script>'),
      'no module or external script',
    )
    assert.ok(!/data-icon=/.test(p.html), 'every icon placeholder is filled')
  })
}

const html = (name: string) => pages.find((p) => p.name === name)!.html
const count = (h: string, tab: string) =>
  new RegExp(`data-tab="${tab}"[^>]*>[\\s\\S]*?<span class="n">(\\d+)`).exec(h)?.[1]

test('no page-specific text reaches a script: every page carries the same one', () => {
  const bodies = new Set(pages.flatMap((p) => scripts(p.html)))
  assert.equal(bodies.size, 1)
  for (const p of pages) assert.equal(scripts(p.html).length, 1, p.name)
  const typed = html('detail-composer-typed')
  assert.ok(typed.includes('data-focus="note-draft"'))
  assert.ok(typed.includes('The form saves now.'))
  assert.ok(!scripts(typed).join().includes('saves'))
  assert.ok(html('sidebar-search-typed').includes('data-value="sign"'))
})

test('the no-board page has no summary and no tabs, as the app draws it', () => {
  const h = html('sidebar-no-board')
  assert.ok(h.includes('No board'))
  assert.ok(!h.includes('class="summary"'))
  assert.ok(!h.includes('data-tab='))
})

test('the empty Next page counts 0 beside its empty list', () => {
  const h = html('sidebar-empty-next')
  assert.equal(count(h, 'next'), '0')
  assert.ok(h.includes('class="empty"'))
  assert.ok(!h.includes('class="card'))
})

test('each tab detail page marks the card its detail shows', () => {
  for (const [name, id] of [
    ['tab-detail-focus', 'web-4'],
    ['tab-detail-done', 'web-8'],
    ['tab-dialog-close', 'web-4'],
    ['tab-detail-error', 'web-4'],
    ['tab-detail-long-desc', 'web-4'],
    ['tab-detail-scrolled', 'web-4'],
  ]) {
    const h = html(name)
    const open = [...h.matchAll(/class="card[^"]*is-open[^"]*"[^>]*data-open="([^"]+)"/g)]
    assert.deepEqual(
      open.map((m) => m[1]),
      [id],
      name,
    )
  }
})

test('the typed-search page shows what the app filter yields', () => {
  const h = html('sidebar-search-typed')
  assert.ok(h.includes('data-value="sign"'))
  // "sign" matches only web-1, which is in progress: Next has no match, Active has one.
  assert.equal(count(h, 'next'), '0')
  assert.equal(count(h, 'active'), '1')
  assert.ok(h.includes('class="empty'))
  assert.ok(!h.includes('data-open="web-5"'))
})

test('before the cards load, both surfaces show the skeleton header, and the error replaces the list', () => {
  for (const name of ['sidebar-error-retry', 'tab-error', 'sidebar-loading', 'tab-loading']) {
    const h = html(name)
    assert.ok(h.includes('sk sk-name'), `${name}: skeleton title`)
    assert.ok(h.includes('sk sk-text'), `${name}: skeleton summary`)
    assert.ok(!h.includes('summary-text'), name)
    assert.ok(!h.includes('data-tab='), `${name}: no tabs`)
    assert.ok(!h.includes('Updated today'), `${name}: nothing updated yet`)
    assert.ok(!h.includes('Board updated'), `${name}: nothing updated yet`)
  }
  for (const name of ['sidebar-error-retry', 'tab-error']) {
    const h = html(name)
    assert.ok(h.includes('data-action="retry"'), `${name}: Retry`)
    assert.ok(!h.includes('class="columns"') && !h.includes('class="card'), name)
  }
  for (const name of ['sidebar-loading', 'tab-loading']) {
    assert.ok(html(name).includes('is-spinning'), `${name}: Refresh spins`)
    assert.ok(!html(name).includes('data-action="retry"'), name)
  }
})

test('the no-board page disables what needs a board, Open included, since agents create boards', () => {
  const h = html('sidebar-no-board')
  for (const id of ['search-toggle', 'search', 'open-tab'])
    assert.ok(h.includes(`id="${id}" disabled`), id)
  assert.ok(!h.includes('Board updated'))
})

test('the no-board states stand in for the setup card, offer Turn on only with the skill off, and never offer Create board', () => {
  for (const theme of ['', '-light']) {
    for (const name of ['sidebar-no-board', 'sidebar-no-board-off', 'tab-no-board-off']) {
      const h = html(`${name}${theme}`)
      assert.ok(!h.includes('class="setup"'), name)
      assert.ok(!h.includes('data-action="init"'), name)
    }
    assert.ok(!html(`sidebar-no-board${theme}`).includes('data-action="agents-on"'))
    assert.ok(!html(`tab-no-board${theme}`).includes('class="steps"'))
    for (const name of ['sidebar-no-board-off', 'tab-no-board-off', 'sidebar-no-board-error'])
      assert.ok(html(`${name}${theme}`).includes('class="steps"'), name)
    assert.ok(html(`sidebar-no-board-busy${theme}`).includes('data-action="agents-on" disabled'))
    assert.ok(html(`sidebar-no-board-problem${theme}`).includes('class="step-problem"'))
    assert.ok(!html(`sidebar-no-board-problem${theme}`).includes('data-action="agents-on"'))
    assert.ok(html(`tab-no-board-error${theme}`).includes('role="alert"'))
  }
})

test('the footer names the update only while cards are listed', () => {
  assert.ok(html('sidebar-list').includes('Board updated today'))
  for (const name of [
    'sidebar-empty-next',
    'sidebar-empty-all',
    'sidebar-empty-search',
    'sidebar-search-typed',
    'sidebar-no-board',
  ])
    assert.ok(!html(name).includes('Board updated'), name)
  assert.ok(html('sidebar-empty-next').includes('Agents know about your boards'))
})

test('the Search button is pressed while the search row is open', () => {
  for (const name of ['sidebar-search-focus', 'sidebar-search-typed', 'sidebar-empty-search'])
    assert.ok(html(name).includes('aria-pressed="true"'), name)
  assert.ok(html('sidebar-list').includes('aria-pressed="false"'))
})

test('the find states carry the query as a data attribute, never in the script', () => {
  for (const name of [
    'detail-find',
    'detail-find-spanning',
    'detail-find-code',
    'detail-find-none',
    'tab-detail-find',
  ]) {
    const h = html(name)
    assert.ok(/data-find="(settings|settings form|retries|zzz)"/.test(h), name)
    assert.ok(h.includes('id="find-count"'), name)
    assert.ok(!/settings|zzz/.test(scripts(h).join()), name)
  }
})

test('the new-agent states show the surface on the closed field and the Open in footer in the open menu', () => {
  const pressed = (name: string, surface: string) =>
    new RegExp(`data-foot="${surface}" aria-pressed="true"`).test(html(name))
  for (const name of ['dialog-send-menu-chat', 'tab-dialog-send-menu-chat'])
    assert.ok(pressed(name, 'chat'), name)
  assert.ok(pressed('dialog-send-menu-terminal', 'terminal'))
  assert.ok(html('dialog-send-menu-chat').includes('Chat, in web'))
  assert.ok(html('dialog-send-menu-terminal').includes('Terminal, in web'))
  // With no Orca command line, Chat is disabled and Terminal is the pick.
  assert.match(
    html('dialog-send-menu-no-chat'),
    /data-foot="chat" aria-pressed="false"[^>]* disabled>/,
  )
  assert.ok(html('dialog-send-menu-no-chat').includes('data-foot="terminal" aria-pressed="true"'))
  assert.ok(html('dialog-send-menu-session').includes('Sessions'))
  assert.ok(html('dialog-send-menu-session').includes('>New<'))
  // The note under the menu shows only when the preview says terminal agents run.
  for (const name of ['dialog-send-menu-note', 'tab-dialog-send-menu-note']) {
    assert.ok(
      html(name).includes('Agents already running in a terminal can&#39;t take a card.'),
      name,
    )
    assert.ok(
      html(name).indexOf('class="menu-note"') > html(name).indexOf('class="menu-foot"'),
      name,
    )
    assert.ok(html(`${name}-light`).includes('class="menu-note"'), name)
  }
  assert.ok(!html('dialog-send-menu-chat').includes('menu-note'))
  for (const name of ['dialog-send', 'tab-dialog-send'])
    assert.ok(html(name).includes('class="send-surface"'), name)
  assert.ok(!html('dialog-send-chat').includes('send-surface'))
  assert.ok(!html('dialog-send').includes('menu-foot'))
  // The field under the prompt: empty with its placeholder, filled, and off while loading or sending.
  for (const name of ['dialog-send', 'tab-dialog-send', 'dialog-send-light'])
    assert.ok(
      html(name).includes('placeholder="More for the agent, sent after the prompt"></textarea>'),
      name,
    )
  for (const name of ['dialog-send-loading', 'dialog-send-pending'])
    assert.ok(/id="send-extra"[^>]* disabled/.test(html(name)), name)
  assert.ok(!/id="send-extra"[^>]* disabled/.test(html('dialog-send')))
  for (const name of ['dialog-send-extra', 'dialog-send-extra-light'])
    assert.ok(html(name).includes('leave billing alone.</textarea>'), name)
  assert.ok(html('dialog-sent-new-chat').includes('Sent to a new Claude chat'))
  assert.ok(html('dialog-sent-new-fallback').includes('Orca opened a terminal instead of a chat'))
  assert.ok(html('dialog-sent-new-unconfirmed').includes('could not confirm the prompt arrived'))
  assert.ok(html('dialog-sent-new-unconfirmed').includes('class="sent is-warn"'))
  assert.ok(html('dialog-sent-new-terminal').includes('Orca hands it the prompt as it starts.'))
  assert.ok(!html('dialog-sent-new-terminal').includes('is-warn'))
  assert.ok(html('dialog-sent-new-warning').includes('Setup scripts are still running.'))
  assert.ok(html('dialog-sent-new-not-delivered').includes('The prompt did not reach it'))
  assert.ok(html('tab-dialog-sent-new-chat').includes('Sent to a new Claude chat'))
})

test('every dialog page opens the dialog over its page, in both themes, with an open menu inside it', () => {
  const dialogs = pages.filter((p) => /^(tab-)?dialog-/.test(p.name))
  assert.ok(dialogs.length >= 40)
  for (const p of dialogs) {
    assert.ok(/id="card-dialog"[^>]*aria-modal="true"[^>]*>/.test(p.html), p.name)
    assert.ok(!/id="card-dialog"[^>]* hidden/.test(p.html), `${p.name}: the dialog shows`)
    assert.ok(p.html.includes('id="dialog-title"'), p.name)
    if (!p.name.endsWith('-light')) assert.ok(html(`${p.name}-light`).includes('class="light"'))
    if (p.html.includes('class="menu-pop"'))
      assert.ok(
        p.html.indexOf('class="menu-pop"') > p.html.indexOf('id="card-dialog"'),
        `${p.name}: the menu sits in the dialog`,
      )
  }
  // A drop on Done asks over the board, with no card modal open.
  assert.ok(/id="detail-modal"[^>]*\n\s*hidden/.test(html('tab-dialog-close-drop')))
  assert.ok(!/id="detail-modal"[^>]*\n\s*hidden/.test(html('tab-dialog-close')))
  // The detail under a dialog keeps its own layout: no box of the dialog's in it.
  for (const name of ['dialog-send', 'dialog-close', 'tab-dialog-send', 'tab-dialog-close']) {
    const detail = html(name).split('id="card-dialog"')[0]
    assert.ok(!detail.includes('id="send-target"') && !detail.includes('id="verdict-draft"'), name)
  }
})

test('the description pages draw the section, the fold and the toggle the app does', () => {
  const some = html('desc-section')
  assert.ok(some.includes('<h3 class="d-label">Description</h3>'))
  assert.ok(some.includes('<code>getPrForBranch</code>'))
  assert.ok(!some.includes('desc-toggle'))
  const folded = html('desc-section-long')
  assert.ok(folded.includes('is-folded'))
  assert.ok(folded.includes('aria-expanded="false" aria-controls="desc-body">Show more'))
  const open = html('desc-section-long-open')
  assert.ok(!open.includes('is-folded'))
  assert.ok(open.includes('aria-expanded="true" aria-controls="desc-body">Show less'))
  const none = html('desc-none')
  assert.ok(!none.includes('Description'))
  assert.ok(none.includes('Stale PR label on build alerts'))
})

test('the agent pages draw each live state, in both themes', () => {
  for (const p of pages.filter((x) => x.name.startsWith('agent-') && !x.name.endsWith('-light'))) {
    const light = html(`${p.name}-light`)
    assert.ok(light.includes('<html lang="en" class="light">'), p.name)
    assert.equal(light.replace('class="light"', 'class="dark"'), p.html, p.name)
  }
  const list = html('agent-list')
  for (const state of ['working', 'needs-you', 'idle'])
    assert.ok(list.includes(`data-state="${state}"`), state)
  assert.equal([...list.matchAll(/class="row is-attn"/g)].length, 1)
  // web-1 and web-3 record the same working chat; only web-1, in progress, carries its chip.
  const rowOf = (id: string) =>
    list.split('<button class="row').find((r) => r.includes(`>${id}<`)) ?? ''
  assert.ok(rowOf('web-1').includes('class="m-agent"'))
  assert.ok(rowOf('web-3') && !rowOf('web-3').includes('m-agent'))
  assert.ok(html('agent-tab').includes('class="card is-attn"'))
  assert.ok(!html('agent-detail-chat').includes('show-session'))
  assert.ok(html('agent-detail-terminal').includes('show-session'))
  assert.ok(!html('agent-detail-chat').includes('agent-title-btn'))
  assert.ok(pages.every((p) => !p.html.includes('open-workspace')))
  assert.ok(html('agent-detail-title-focus').includes('data-focus="agent-title-terminal:t6#r6"'))
  assert.ok(!html('agent-detail-closed').includes('agent-title-btn'))
  assert.ok(html('agent-detail-closed').includes('Closed, took the card'))
  // A terminal cleared into another conversation: the live entry first, the old one closed below it.
  assert.match(
    html('agent-detail-cleared'),
    /data-action="show-session" data-terminal="t6"[^]*class="agent-hist is-closed"[^]*data-resume="r16"/,
  )
  assert.ok(html('agent-detail-history').includes('Codex terminal in'))
  assert.ok(!html('agent-detail-history').includes('more-sessions'))
  assert.ok(html('agent-detail-more').includes('2 more'))
  assert.ok(html('dialog-send-guard-menu').includes('class="menu-badge">On this card'))
  assert.ok(
    !html('dialog-send-guard-chat')
      .split('id="card-dialog"')[1]
      .includes('data-action="show-session" data-terminal="t3"'),
  )
})

test('the sort and filter states draw the button, panel, chips and counts the app does', () => {
  // Pressed only while something is set; the panel open only where it is.
  assert.ok(/id="display-toggle"\s+class="icon-btn is-on"/.test(html('display-chips')))
  assert.ok(!/id="display-toggle"\s+class="icon-btn is-on"/.test(html('display-panel')))
  assert.ok(!/id="display-panel"[^>]*\shidden/.test(html('display-panel')))
  assert.ok(/id="display-panel"[^>]*\shidden/.test(html('display-chips')))
  // XS, S and M, ready to start: web-1 (M) and web-5 (XS); web-2 (S) waits on web-1; web-7 and
  // web-8 are done. Active counts web-1, Next web-5.
  const chips = html('display-chips')
  assert.equal(count(chips, 'active'), '1')
  assert.equal(count(chips, 'next'), '1')
  assert.ok(chips.includes('aria-label="Sort: Size, largest first"'))
  // The pressed toggles and the fields' Clear links.
  const set = html('display-panel-set')
  assert.ok(set.includes('data-value="XS" data-size="XS" aria-pressed="true"'))
  assert.ok(set.includes('data-value="opus" aria-pressed="true"'))
  assert.ok(set.includes('data-action="clear-size"'))
  assert.ok(!html('display-panel').includes('data-action="clear-size"'))
  // A remembered size sort with sizes off: no Size field or Size sort, ID ascending, nothing pressed.
  const off = html('display-sizes-off')
  assert.ok(!off.includes('toggle-size') && !off.includes('data-value="size"'))
  assert.ok(off.includes('data-value="id" aria-pressed="true"'))
  assert.ok(off.includes('aria-label="Lowest first"'))
  assert.ok(!off.includes('class="chips"'))
  assert.ok(!/id="display-toggle"\s+class="icon-btn is-on"/.test(off))
  for (const name of ['display-no-match', 'display-tab-no-match'])
    assert.ok(html(name).includes('No cards match the filters'), name)
})

test('the ticket states draw the filter, its chip and the panel field the app does', () => {
  for (const p of pages.filter((p) => p.name.startsWith('ticket-') && p.name.includes('hover')))
    assert.ok(p.hover?.includes('.m-ref') && p.html.includes('title="Filter by CAMP-2313"'), p.name)
  // web-1, web-2, web-4 and the done web-8.
  const kept = html('ticket-filtered')
  assert.equal(count(kept, 'all'), '4')
  assert.ok(kept.includes('aria-label="Ticket CAMP-2313"'))
  const panel = html('ticket-panel')
  assert.equal(panel.match(/data-action="toggle-ticket"/g)?.length, 6)
  assert.ok(panel.includes('aria-expanded="false">+2 more<'))
  assert.equal(html('ticket-panel-more').match(/data-action="toggle-ticket"/g)?.length, 8)
  assert.ok(!html('ticket-panel-all-projects').includes('toggle-ticket'))
})

test('the short sort and filter states open the panel in a window it cannot fit in', () => {
  for (const name of ['display-short', 'display-tab-short'])
    for (const state of [name, `${name}-light`]) {
      assert.ok(!/id="display-panel"[^>]*\shidden/.test(html(state)), state)
      // Under a header of 40px or more, the whole panel needs over 300px.
      assert.ok(pages.find((p) => p.name === state)!.height <= 300, state)
    }
})
