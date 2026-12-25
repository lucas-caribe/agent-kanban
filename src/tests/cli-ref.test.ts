// The bundled kanban CLI's ref rule: a ticket key, a URL or a GitHub owner/repo#n, refused
// anything else by `add --ref` and `set <id> ref`, and old refs on a board left alone.
import './testenv'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { command, isolatedEnv, rawBoardFile, readBoardFile } from './testenv'
import { findCli } from '../worker'

const CLI = findCli()
const skip = !existsSync(CLI)

/** A board file with `cards` on it (moved to two files by a first read), and the CLI run against it. */
function boardOf(cards: object[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'kanban-ref-'))
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify({ updated: null, cards }))
  const run = (...args: string[]): { out: string; err: string; code: number } => {
    try {
      return {
        out: execFileSync(...command(CLI, args), {
          cwd: dir,
          env: isolatedEnv({ KANBAN_FILE: file }),
          encoding: 'utf8',
          stdio: 'pipe',
        }),
        err: '',
        code: 0,
      }
    } catch (e: any) {
      return { out: String(e.stdout), err: String(e.stderr), code: e.status as number }
    }
  }
  assert.equal(run('list').code, 0)
  return {
    run,
    raw: () => rawBoardFile(file),
    read: () => readBoardFile(file),
  }
}

const card = (extra: object = {}) => ({
  id: 'web-1',
  project: 'web',
  title: 'Stale PR label',
  status: 'pending',
  notes: [],
  ...extra,
})

const VALID = [
  'CAMP-2313',
  'MY_PROJ-12',
  'https://sentry.io/issues/42',
  'lucas/agent-kanban#57',
  'HTTPS://Example.com/a',
  'vercel/next.js#123',
]
const ADD_MESSAGE =
  'kanban: A ref is a ticket key (ACME-123), a URL or a GitHub owner/repo#12; leave it out when there is none. Put the card the work comes from in --parent, the cards it waits on in --deps (their ids), and files in --description.'
const SET_MESSAGE =
  'kanban: A ref is a ticket key (ACME-123), a URL or a GitHub owner/repo#12. Put the card the work comes from in its parent (kanban set web-1 parent <id>), the cards it waits on in its deps (kanban set web-1 deps <id>,<id>), and files in its description (set replaces the description, so keep its text).'
const REFUSED = ['docs/plan.md', 'infra/main.tf', 'web-3', 'after CAMP-2310']

test(
  'add --ref and set ref accept a ticket key, a URL and a GitHub ref, stored stripped',
  { skip },
  () => {
    for (const ref of VALID) {
      const b = boardOf([card()])
      assert.equal(b.run('add', 'web', 'Other work', '--ref', `  ${ref} `).code, 0, ref)
      assert.equal(b.read().cards[1].ref, ref)
      assert.equal(b.run('set', 'web-1', 'ref', `  ${ref} `).code, 0, ref)
      assert.equal(b.read().cards[0].ref, ref)
    }
  },
)

test('add --ref and set ref refuse anything else and save nothing', { skip }, () => {
  for (const ref of REFUSED) {
    const b = boardOf([card({ ref: 'CAMP-1' })])
    const before = b.raw()
    const added = b.run('add', 'web', 'Other work', '--ref', ref)
    assert.notEqual(added.code, 0, ref)
    assert.equal(added.err.trim(), ADD_MESSAGE)
    assert.equal(b.raw(), before, ref)
    const set = b.run('set', 'web-1', 'ref', ref)
    assert.notEqual(set.code, 0, ref)
    assert.equal(set.err.trim(), SET_MESSAGE)
    assert.equal(b.raw(), before, ref)
  }
})

test('an empty ref clears it on set and adds a card without one on add', { skip }, () => {
  const b = boardOf([card({ ref: 'CAMP-1' })])
  assert.equal(b.run('set', 'web-1', 'ref', '  ').code, 0)
  assert.ok(!b.read().cards[0].ref)
  assert.equal(b.run('add', 'web', 'Other work', '--ref', '').code, 0)
  assert.ok(!('ref' in b.read().cards[1]))
})

test('a card with an old ref still loads and takes other changes', { skip }, () => {
  const b = boardOf([card({ ref: 'docs/plan.md' })])
  assert.equal(JSON.parse(b.run('show', 'web-1', '--json').out).ref, 'docs/plan.md')
  assert.match(b.run('show', 'web-1').out, /docs\/plan\.md/)
  assert.equal(JSON.parse(b.run('list', '--json').out).cards[0].ref, 'docs/plan.md')
  assert.equal(b.run('set', 'web-1', 'title', 'New title').code, 0)
  assert.equal(b.read().cards[0].title, 'New title')
  assert.equal(b.read().cards[0].ref, 'docs/plan.md')
})
