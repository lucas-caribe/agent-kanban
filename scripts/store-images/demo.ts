// The demo board `lumen`, built by running the real kanban CLI in a throwaway home, so the cards and
// every line a terminal shows come from the CLI itself. Nothing here touches the real home or store.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Card, CardSize, Phase } from '../../ui/model'

const CLI = fileURLToPath(new URL('../../cli/kanban', import.meta.url))
/** Where a person's launcher lives; the throwaway store's path is shown as this. */
export const SHOWN_STORE = '~/.local/share/agent-kanban'
export const SHOWN_LAUNCHER = `${SHOWN_STORE}/bin/kanban`

export const BOARD = 'lumen'
export const PROJECT = 'web'
export const REPO = 'lumen-web'
export const PHASES: Phase[] = [
  { n: 1, name: 'Foundations' },
  { n: 2, name: 'Public beta' },
  { n: 3, name: 'Launch' },
]

type Seed = {
  title: string
  status: 'pending' | 'progress' | 'review' | 'blocked' | 'done'
  model: string
  ref?: string
  deps?: string
  check?: string
  /** Set after the terminal steps, so only the sizes image shows it. */
  size: CardSize
  phase: number
}
// In card order: web-1 to web-19. Phases 1 and 2 hold the work so far; phase 3 is still empty.
const SEEDS: Seed[] = [
  {
    title: 'Project setup and CI',
    status: 'done',
    model: 'sonnet',
    ref: 'LUM-101',
    size: 'M',
    phase: 1,
  },
  {
    title: 'Sign-in and sessions',
    status: 'done',
    model: 'opus',
    ref: 'LUM-108',
    size: 'L',
    phase: 1,
  },
  { title: 'Note editor', status: 'done', model: 'opus', ref: 'LUM-112', size: 'L', phase: 1 },
  {
    title: 'Note list and search',
    status: 'done',
    model: 'sonnet',
    ref: 'LUM-118',
    size: 'M',
    phase: 1,
  },
  {
    title: 'Autosave for notes',
    status: 'done',
    model: 'sonnet',
    ref: 'LUM-121',
    size: 'S',
    phase: 1,
  },
  {
    title: 'Share a note with a read-only link',
    status: 'progress',
    model: 'opus',
    ref: 'LUM-142',
    size: 'M',
    phase: 2,
  },
  {
    title: 'Offline mode for the editor',
    status: 'progress',
    model: 'opus',
    ref: 'LUM-150',
    check: 'edits made offline sync on reconnect without conflicts',
    size: 'L',
    phase: 2,
  },
  {
    title: 'Image paste in notes',
    status: 'review',
    model: 'sonnet',
    ref: 'LUM-151',
    size: 'S',
    phase: 2,
  },
  {
    title: 'Onboarding checklist',
    status: 'review',
    model: 'sonnet',
    ref: 'LUM-155',
    size: 'M',
    phase: 2,
  },
  {
    title: 'Search across all notes',
    status: 'pending',
    model: 'opus',
    ref: 'LUM-147',
    deps: 'web-9',
    size: 'L',
    phase: 2,
  },
  {
    title: 'Billing page with plan upgrades',
    status: 'pending',
    model: 'sonnet',
    ref: 'LUM-160',
    size: 'XL',
    phase: 2,
  },
  {
    title: 'Fix scroll jump when a note reloads',
    status: 'blocked',
    model: 'haiku',
    ref: 'LUM-163',
    size: 'S',
    phase: 2,
  },
  {
    title: 'Accessibility pass on the sidebar',
    status: 'pending',
    model: 'sonnet',
    ref: 'LUM-158',
    size: 'M',
    phase: 2,
  },
  {
    title: 'Export a note as Markdown or PDF',
    status: 'done',
    model: 'sonnet',
    ref: 'LUM-149',
    size: 'M',
    phase: 2,
  },
  { title: 'Release notes for the beta', status: 'pending', model: 'haiku', size: 'XS', phase: 2 },
  {
    title: 'Comments on a shared note',
    status: 'pending',
    model: 'sonnet',
    ref: 'LUM-165',
    size: 'L',
    phase: 2,
  },
  {
    title: 'Dark mode contrast fixes',
    status: 'done',
    model: 'haiku',
    ref: 'LUM-157',
    size: 'S',
    phase: 2,
  },
  {
    title: 'Keyboard shortcuts',
    status: 'done',
    model: 'haiku',
    ref: 'LUM-130',
    size: 'S',
    phase: 1,
  },
  {
    title: 'Empty states for new accounts',
    status: 'done',
    model: 'sonnet',
    ref: 'LUM-134',
    size: 'S',
    phase: 1,
  },
]

/** The four cards an agent adds to phase 3 from docs/launch-plan.md. */
const PLANNED = [
  { title: 'Pricing page with plan comparison', model: 'sonnet', ref: 'LUM-171' },
  { title: 'Invite teammates by email', model: 'opus', ref: 'LUM-172' },
  { title: 'Status page for the API', model: 'haiku', ref: 'LUM-173' },
  { title: 'Launch announcement post', model: 'sonnet', ref: 'LUM-174', deps: 'web-20' },
]

const NOTE = 'Edits queue in IndexedDB and replay on reconnect; conflict test added'

export type Demo = {
  /** The board before the plan is imported. */
  cards: Card[]
  /** The same board with the plan's four cards in phase 3. */
  planned: Card[]
  /** The cards after the agent in the terminal noted and moved web-7. */
  after: Card[]
  /** The same cards with sizes on and each seed's size set. */
  sized: Card[]
  /** Each `kanban add` of the plan: its arguments as typed, and the id the CLI printed. */
  adds: { args: string[]; id: string }[]
  /** What the terminal session shows: the typed command and the CLI's output, lines scrubbed. */
  terminal: { cmd: string; out: string[] }[]
}

/** Runs the CLI as an agent would: from the board's folder, with only this home and store. */
export function buildDemo(): Demo {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'store-images-')))
  try {
    const store = join(root, 'store')
    const folder = join(root, REPO)
    mkdirSync(join(store, 'bin'), { recursive: true })
    mkdirSync(folder)
    mkdirSync(join(root, 'home'))
    // The agents' launcher exists, so the CLI names it where it tells an agent what to run.
    writeFileSync(join(store, 'bin', 'kanban'), '#!/bin/sh\n')
    const env = {
      PATH: process.env.PATH ?? '/usr/bin:/bin',
      HOME: join(root, 'home'),
      KANBAN_HOME: store,
      LANG: 'C.UTF-8',
    }
    const run = (...args: string[]) =>
      execFileSync('python3', ['-I', CLI, ...args], { cwd: folder, env, encoding: 'utf8' })
    const scrub = (text: string) => {
      const out = text.split(store).join(SHOWN_STORE)
      if (out.includes(root)) throw new Error('the CLI output names a path of the throwaway home')
      return out
    }
    const cards = (): Card[] => JSON.parse(run('list', '-a', '--json')).cards

    run('init', BOARD)
    for (const p of PHASES) run('phase', PROJECT, 'add', p.name)
    run('phase', PROJECT, 'current', '2')
    const add = (
      s: { title: string; model: string; ref?: string; deps?: string; check?: string },
      phase: number,
    ) => {
      const args = [
        'add',
        PROJECT,
        s.title,
        '--phase',
        String(phase),
        '--model',
        s.model,
        '--repo',
        REPO,
        ...(s.ref ? ['--ref', s.ref] : []),
        ...(s.deps ? ['--deps', s.deps] : []),
        ...(s.check ? ['--check', s.check] : []),
      ]
      return { args, id: run(...args).trim() }
    }
    SEEDS.forEach((s, i) => {
      const { id } = add(s, s.phase)
      if (id !== `${PROJECT}-${i + 1}`) throw new Error(`card ${i + 1} got the id ${id}`)
      if (s.status !== 'pending') run('move', id, s.status)
    })
    const base = cards()

    const adds = PLANNED.map((c) => add(c, 3))
    adds.forEach((a, i) => {
      if (a.id !== `${PROJECT}-${20 + i}`) throw new Error(`planned card ${i} got the id ${a.id}`)
    })
    const planned = cards()

    const terminal: Demo['terminal'] = []
    const step = (args: string[]) =>
      terminal.push({
        cmd: ['kanban', ...args].map((a) => (/[\s;]/.test(a) ? `"${a}"` : a)).join(' '),
        out: scrub(run('--board', BOARD, ...args))
          .split('\n')
          .filter(Boolean),
      })
    step(['show', 'web-7'])
    step(['note', 'web-7', NOTE])
    step(['move', 'web-7', 'review'])
    const unplanned = () => cards().filter((c) => !adds.some((a) => a.id === c.id))
    const after = unplanned()

    // Last, as `show` prints a card's size: the terminal above stays as it is without sizes.
    run('sizes', 'on')
    SEEDS.forEach((s, i) => run('set', `${PROJECT}-${i + 1}`, 'size', s.size))
    return { cards: base, planned, after, sized: unplanned(), adds, terminal }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
