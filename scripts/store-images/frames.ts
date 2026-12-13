// One 1600x1000 HTML frame per store image: the headline and the mock chat or terminal are plain
// HTML and CSS here, and each plugin panel is a real page from scripts/preview/pages.ts shown in an
// iframe at its own scale, so its text stays sharp. The manifest's images and these frames stay in
// step (frames.test.ts).
import { fileURLToPath, pathToFileURL } from 'node:url'
import { buildPrompt } from '../../src/send'
import type { SendTarget } from '../../src/protocol'
import type { Card } from '../../ui/model'
import * as v from '../../ui/view'
import { builders, detailBase } from '../preview/pages'
import { BOARD, PHASES, REPO, SHOWN_LAUNCHER, type Demo } from './demo'

export const WIDTH = 1600
export const HEIGHT = 1000

/** A page the frame shows in an iframe, written next to the frame. */
export type Frame = { name: string; html: string; pages: { file: string; html: string }[] }
export type Ctx = { demo: Demo; cssUrl: string }

// Apostrophes may appear in a file URL but would end the CSS strings it goes into.
const url = (path: string) =>
  pathToFileURL(fileURLToPath(new URL(path, import.meta.url))).href.replace(/'/g, '%27')
const FONTS = url('../../ui/fonts/')
const ICON = url('../../images/icon.svg')

const FRAME_CSS = `
@font-face{font-family:'Geist';src:url('${FONTS}geist-latin.woff2') format('woff2');font-weight:100 900}
@font-face{font-family:'Geist Mono';src:url('${FONTS}geist-mono-latin.woff2') format('woff2');font-weight:100 900}
*{box-sizing:border-box}
html,body{margin:0;width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden}
body{position:relative;background:
  radial-gradient(1000px 640px at 0 0,rgba(70,74,84,.42),transparent 70%),
  radial-gradient(900px 520px at 100% 100%,rgba(70,76,130,.10),transparent 70%),
  radial-gradient(800px 420px at 0 100%,rgba(130,100,200,.06),transparent 70%),
  linear-gradient(#111317,#0a0a0a 75%);
  color:#f2f2f2;font-family:'Geist',sans-serif;-webkit-font-smoothing:antialiased}
.abs{position:absolute}
h1{position:absolute;margin:0;font-weight:600;font-size:64px;line-height:66px;letter-spacing:-.035em;color:#fafafa}
.panel{position:absolute;overflow:hidden;border:1px solid rgba(255,255,255,.12);border-radius:18px;background:#0a0a0a;box-shadow:0 30px 90px rgba(0,0,0,.55)}
.panel iframe{display:block;border:0;transform-origin:0 0;background:#0a0a0a}
.win{position:absolute;overflow:hidden;border:1px solid rgba(255,255,255,.12);border-radius:16px;background:#0a0a0a;box-shadow:0 30px 90px rgba(0,0,0,.55)}
.win-bar{display:flex;align-items:center;gap:10px;height:46px;padding:0 20px;border-bottom:1px solid rgba(255,255,255,.1);background:#0e0e10;color:#9c9ca4;font-size:17px}
.dots{display:flex;gap:9px}.dots i{width:13px;height:13px;border-radius:50%;background:#2c2c30}
.dot{width:9px;height:9px;border-radius:50%;background:#4fb57d}
.win-bar b{color:#e6e6ea;font-weight:500}
.mono{font-family:'Geist Mono',monospace}
.chat{padding:22px 22px;font-size:18px;line-height:28px;color:#ececee}
.chat p{margin:0 0 18px}
.bubble{margin:0 0 20px auto;max-width:486px;padding:14px 18px;border:1px solid rgba(255,255,255,.12);border-radius:12px;background:#161618}
.bubble code{font-family:'Geist Mono',monospace;font-size:16px}
.code{margin:0 0 18px;padding:14px 16px;border:1px solid rgba(255,255,255,.1);border-radius:8px;background:#0e0e10;font-family:'Geist Mono',monospace;font-size:15px;line-height:27px;color:#e8e8ea;white-space:pre-wrap}
.code .m{color:#8a8a92}
.code .row{display:flex;gap:26px;font-family:'Geist',sans-serif;font-size:17px;line-height:27px;color:#ececee}
.code .row .m{font-family:'Geist Mono',monospace;font-size:16px;min-width:52px}
.term{padding:20px 24px;font-family:'Geist Mono',monospace;font-size:16px;line-height:26px;color:#f0f0f2;white-space:pre-wrap;overflow-wrap:anywhere}
.term .k{color:#8a8a92}.term .p{color:#8a8a92}
.cursor{display:inline-block;width:10px;height:19px;margin-bottom:-3px;background:#e6e6ea}
`

/** The page, once, in an iframe of `vw` by `vh` CSS pixels drawn at `scale`, inside a clipped box at
 * (left, top) that may reach past the frame's edge: what is cut off there is cropped by the frame. */
function panel(
  c: Frame,
  html: string,
  box: { left: number; top: number; width: number; height: number },
  view: { vw: number; vh: number; scale: number },
): string {
  const file = `${c.name}-${c.pages.length + 1}.html`
  c.pages.push({ file, html })
  return `<div class="panel" style="left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px"><iframe src="./${file}" width="${view.vw}" height="${view.vh}" style="transform:scale(${view.scale})" scrolling="no"></iframe></div>`
}

const framePage = (name: string, body: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${v.esc(name)}</title><style>${FRAME_CSS}</style></head><body>${body}</body></html>`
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
    const page = tab({ cards: web(demo.cards), info, phases: phased(2) })
    const bar = [
      ['#4fb57d', 111],
      ['#a48df4', 44],
      ['#e3b341', 44],
      ['#f2695e', 22],
      ['#8b98ac', 88],
    ]
      .map(
        ([c, w]) =>
          `<i style="display:block;width:${w}px;height:6px;border-radius:3px;background:${c}"></i>`,
      )
      .join('')
    return (
      `<img class="abs" src="${ICON}" width="130" height="130" style="left:111px;top:249px;border-radius:30px;box-shadow:0 0 0 1px rgba(255,255,255,.1),0 18px 40px rgba(0,0,0,.5)">` +
      `<div class="abs" style="left:108px;top:420px;font-size:96px;line-height:110px;font-weight:600;letter-spacing:-.04em;color:#fafafa;white-space:nowrap">Agent Kanban</div>` +
      `<div class="abs" style="left:112px;top:552px;font-size:36px;line-height:56px;letter-spacing:-.01em;color:#a4a5ad">Stop asking agents for status</div>` +
      `<div class="abs" style="left:112px;top:651px;display:flex;gap:6px">${bar}</div>` +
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
    const page = tab({ cards: web(demo.planned), info, phases: phased(3) })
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
        { left: 990, top: 70, width: 460, height: 866 },
        { vw: 360, vh: 677, scale: 1.2778 },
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
      workspaceId: 'w1',
      workspace: REPO,
      label: 'New Claude agent',
    }
    const detail = v.detailHtml(web(demo.cards), web6, {
      ...detailBase,
      surface: 'tab',
      phases: PHASES,
      sending: {
        id: web6.id,
        loading: false,
        pending: false,
        prompt: buildPrompt(web6.id, BOARD, SHOWN_LAUNCHER),
        targets: [chat, newAgent],
        choice: chat.key,
        surface: 'chat',
        canChat: true,
      },
    })
    const page = tab({ cards: web(demo.cards), info, phases: phased(2), open: web6.id, detail })
    return (
      headline('Delegate a card without writing a prompt', 'left:100px;top:322px;width:420px') +
      panel(
        f,
        page,
        { left: 560, top: 70, width: 1000, height: 960 },
        { vw: 625, vh: 760, scale: 1.6 },
      )
    )
  }),

  board: image('board', (f, { demo, cssUrl }) => {
    const { tab } = builders(cssUrl)
    const page = tab({ cards: web(demo.cards), info, phases: phased(2) })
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

  sidebar: image('sidebar', (f, { demo, cssUrl }) => {
    const { sidebar } = builders(cssUrl)
    const page = sidebar({ cards: web(demo.cards), info, phases: phased(2), tab: 'active' })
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
