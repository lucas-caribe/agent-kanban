// One 1600x1000 HTML frame per store image: the headline and the mock chat or terminal are plain
// HTML and CSS here, and each plugin panel is a real page from scripts/preview/pages.ts shown in an
// iframe at its own scale, so its text stays sharp. The manifest's images and these frames stay in
// step (tests/frames.test.ts).
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildPrompt } from '../../src/send'
import type { SendTarget } from '../../src/protocol'
import { projectsOf, type Card } from '../../ui/model'
import * as v from '../../ui/view'
import { builders, detailBase, sendBase, sizeMenuOpen } from '../preview/pages'
import { BOARD, PHASES, REPO, SHOWN_LAUNCHER, type Demo } from './demo'

export const WIDTH = 1600
export const HEIGHT = 1000

/** A page the frame shows in an iframe, written next to the frame. */
export type Frame = { name: string; html: string; pages: { file: string; html: string }[] }
export type Ctx = { demo: Demo; cssUrl: string }

// Apostrophes may appear in a file URL but would end the quoted strings it goes into.
const url = (path: string) =>
  pathToFileURL(fileURLToPath(new URL(path, import.meta.url))).href.replace(/'/g, '%27')
const ICON = url('../../images/icon.svg')
const FRAME_CSS = url('./frame.css')
const STILL =
  '<style>*,::before,::after{animation:none!important;transition:none!important}</style>'

/** The page, once, in an iframe of `vw` by `vh` CSS pixels drawn at `scale`, inside a clipped box at
 * (left, top) that may reach past the frame's edge: what is cut off there is cropped by the frame. */
function panel(
  c: Frame,
  html: string,
  box: { left: number; top: number; width: number; height: number },
  view: { vw: number; vh: number; scale: number },
): string {
  const file = `${c.name}-${c.pages.length + 1}.html`
  // A still shows the page at rest: with no animation (a menu's fade in) the shot never catches one
  // part way.
  c.pages.push({ file, html: html.replace('</head>', () => `${STILL}</head>`) })
  return `<div class="panel" style="left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px"><iframe src="./${file}" width="${view.vw}" height="${view.vh}" style="transform:scale(${view.scale})" scrolling="no"></iframe></div>`
}

// The size reaches frame.css as custom properties, so the constants stay its only source.
const framePage = (name: string, body: string) =>
  `<!doctype html><html lang="en" style="--frame-w:${WIDTH}px;--frame-h:${HEIGHT}px"><head><meta charset="utf-8"><title>${v.esc(name)}</title><link rel="stylesheet" href="${FRAME_CSS}"></head><body>${body}</body></html>`
const headline = (text: string, at: string) => `<h1 style="${at}">${v.esc(text)}</h1>`

/** The lumen board's `web` project, scoped as the pages draw it. */
const web = (cards: Card[]) => cards.filter((c) => c.project === 'web')
const phased = (choice: number) => ({ list: PHASES, current: 2, choice })
const info = { name: BOARD, file: `~/.local/share/agent-kanban/${BOARD}.json` }

function image(name: string, make: (f: Frame, ctx: Ctx) => string) {
  return (ctx: Ctx): Frame => {
    const f: Frame = { name, html: '', pages: [] }
    f.html = framePage(name, make(f, ctx))
    return f
  }
}

export const FRAMES: Record<string, (ctx: Ctx) => Frame> = {
  cover: image('cover', (f, { demo, cssUrl }) => {
    const { tab } = builders(cssUrl)
    const page = tab({
      cards: web(demo.cards),
      info,
      projects: projectsOf(demo.cards),
      phases: phased(2),
    })
    const bar = [
      ['#4fb57d', 111],
      ['#a48df4', 44],
      ['#e3b341', 44],
      ['#f2695e', 22],
      ['#8b98ac', 88],
    ]
      .map(([c, w]) => `<i style="width:${w}px;background:${c}"></i>`)
      .join('')
    return (
      `<img class="abs icon" src="${ICON}" width="130" height="130" style="left:111px;top:249px">` +
      `<div class="abs title" style="left:108px;top:420px">Agent Kanban</div>` +
      `<div class="abs tagline" style="left:112px;top:552px">Stop asking agents for status</div>` +
      `<div class="abs bar" style="left:112px;top:651px">${bar}</div>` +
      panel(
        f,
        page,
        { left: 790, top: 150, width: 860, height: 900 },
        { vw: 1500, vh: 700, scale: 1.35 },
      )
    )
  }),

  plans: image('plans', (f, { demo, cssUrl }) => {
    const { tab } = builders(cssUrl)
    const page = tab({
      cards: web(demo.planned),
      info,
      projects: projectsOf(demo.planned),
      phases: phased(3),
    })
    const rows = demo.adds
      .map((a) => `<div class="row"><span class="m">${v.esc(a.id)}</span>${v.esc(a.args[2])}</div>`)
      .join('')
    return (
      headline('Your plans become cards', 'left:100px;top:82px') +
      `<div class="win" style="left:100px;top:230px;width:640px;height:540px">` +
      `<div class="win-bar"><span class="dot"></span><b>Agent</b><span>in ${REPO}</span></div>` +
      `<div class="chat"><div class="bubble">Make cards from <code>docs/launch-plan.md</code> for the Launch phase</div>` +
      `<p>Four items in the plan are new. Adding them to phase 3.</p>` +
      `<div class="code"><div class="m">kanban add</div>${rows}</div>` +
      `<p>Done. The announcement post waits on the pricing page.</p></div></div>` +
      panel(
        f,
        page,
        { left: 790, top: 230, width: 860, height: 820 },
        { vw: 1500, vh: 650, scale: 1.35 },
      )
    )
  }),

  cli: image('cli', (f, { demo, cssUrl }) => {
    const { sidebar } = builders(cssUrl)
    // The note's time is fixed (its date is today's, so it reads "Today"), whatever the clock says.
    const d = new Date()
    const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    const after = demo.after.map((c) => ({
      ...c,
      notes: c.notes.map((n) => ({ ...n, at: `${day} 11:02` })),
    }))
    const web7 = after.find((c) => c.id === 'web-7')!
    const page = sidebar({
      cards: web(after),
      info,
      projects: projectsOf(after),
      phases: phased(2),
      detail: v.detailHtml(after, web7, { ...detailBase, surface: 'sidebar', phases: PHASES }),
    })
    // The card's fields only: show's closing line about the commands is left out.
    const out = demo.terminal
      .map((t) => {
        const lines = t.out
          .filter((l) => !l.startsWith('Update it with'))
          .map((l) => {
            const i = l.indexOf(': ')
            return i > 0 && /^[a-z]+$/.test(l.slice(0, i))
              ? `<span class="k">${v.esc(l.slice(0, i + 1))}</span> ${v.esc(l.slice(i + 2))}`
              : v.esc(l)
          })
          .join('\n')
        return `<span class="p">$</span> ${v.esc(t.cmd)}${lines ? `\n${lines}` : ''}`
      })
      .join('\n')
    return (
      headline('The agent updates its own card', 'left:100px;top:82px;width:820px') +
      `<div class="win" style="left:100px;top:300px;width:820px;height:600px">` +
      `<div class="win-bar"><span class="dots"><i></i><i></i><i></i></span><span>${REPO}</span></div>` +
      `<div class="term">${out}\n<span class="p">$</span> <span class="cursor"></span></div></div>` +
      panel(
        f,
        page,
        { left: 1017, top: 70, width: 433, height: 866 },
        { vw: 360, vh: 720, scale: 1.2028 },
      )
    )
  }),

  'send-to-agent': image('send-to-agent', (f, { demo, cssUrl }) => {
    const { tab } = builders(cssUrl)
    const web6 = demo.cards.find((c) => c.id === 'web-6')!
    const chat: SendTarget = {
      kind: 'chat',
      key: 'chat:c1',
      sessionId: 'c1',
      state: 'idle',
      workspaceId: 'w1',
      workspace: REPO,
      label: 'Claude Code',
    }
    const newAgent: SendTarget = {
      kind: 'new',
      key: 'new',
      agent: 'claude',
      agentName: 'Claude',
      workspaceId: 'w1',
      workspace: REPO,
      label: 'New Claude agent',
    }
    const detail = v.detailHtml(web(demo.cards), web6, {
      ...detailBase,
      surface: 'tab',
      phases: PHASES,
    })
    const dialog = v.sendDialogHtml(web6, {
      ...sendBase,
      sending: {
        id: web6.id,
        loading: false,
        pending: false,
        prompt: buildPrompt(web6.id, BOARD, SHOWN_LAUNCHER),
        targets: [chat, newAgent],
        choice: chat.key,
        surface: 'chat',
        canChat: true,
        extra: '',
      },
    })
    const page = tab({
      cards: web(demo.cards),
      info,
      projects: projectsOf(demo.cards),
      phases: phased(2),
      open: web6.id,
      detail,
      dialog,
    })
    return (
      headline('Delegate a card without writing a prompt', 'left:100px;top:322px;width:420px') +
      panel(
        f,
        page,
        { left: 560, top: 70, width: 1000, height: 960 },
        { vw: 714, vh: 740, scale: 1.4 },
      )
    )
  }),

  board: image('board', (f, { demo, cssUrl }) => {
    const { tab } = builders(cssUrl)
    const page = tab({
      cards: web(demo.cards),
      info,
      projects: projectsOf(demo.cards),
      phases: phased(2),
    })
    return (
      headline("See what's stuck before anyone asks", 'left:100px;top:82px') +
      panel(
        f,
        page,
        { left: 100, top: 300, width: 1502, height: 760 },
        { vw: 1388, vh: 700, scale: 1.08 },
      )
    )
  }),

  sizes: image('sizes', (f, { demo, cssUrl }) => {
    const { sidebar, tab } = builders(cssUrl)
    const cards = web(demo.sized)
    const board = tab({
      cards,
      info,
      projects: projectsOf(demo.sized),
      phases: phased(2),
      sizes: true,
    })
    const web6 = cards.find((c) => c.id === 'web-6')!
    const card = sidebar({
      cards,
      info,
      projects: projectsOf(demo.sized),
      phases: phased(2),
      sizes: true,
      detail: v.detailHtml(cards, web6, {
        ...detailBase,
        surface: 'sidebar',
        phases: PHASES,
        sizes: true,
      }),
    })
    // The sidebar stands in front of the board's last columns, and both run off the bottom: the
    // board's right edge stays behind the sidebar.
    return (
      headline('Every card sized, by the agent or by you', 'left:100px;top:82px;width:820px') +
      panel(
        f,
        board,
        { left: 100, top: 300, width: 1250, height: 760 },
        { vw: 1388, vh: 700, scale: 1.08 },
      ) +
      panel(
        f,
        sizeMenuOpen(card, web6.size ?? ''),
        { left: 1017, top: 70, width: 433, height: 960 },
        { vw: 360, vh: 800, scale: 1.2028 },
      )
    )
  }),

  sidebar: image('sidebar', (f, { demo, cssUrl }) => {
    const { sidebar } = builders(cssUrl)
    const page = sidebar({
      cards: web(demo.cards),
      info,
      projects: projectsOf(demo.cards),
      phases: phased(2),
      tab: 'active',
    })
    return (
      headline("It follows whatever you're working on", 'left:100px;top:322px;width:480px') +
      panel(
        f,
        page,
        { left: 660, top: 90, width: 885, height: 960 },
        { vw: 360, vh: 400, scale: 2.4583 },
      )
    )
  }),
}
