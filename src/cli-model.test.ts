// The bundled kanban CLI's model rule: `add --model` and `set <id> model` take you, main or any
// model's short name, in lower case, refuse a malformed one with the same message, and an empty
// model clears it. A tier's name is refused with the models of that tier.
import './testenv'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { isolatedEnv, readBoardFile, rawBoardFile } from './testenv'
import { findCli } from './worker'

const CLI = findCli()
const skip = !existsSync(CLI)

/** A board file with `cards` on it (moved to two files by a first read), and the CLI run against it. */
function boardOf(cards: object[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'kanban-model-'))
  const file = join(dir, 'b.json')
  writeFileSync(file, JSON.stringify({ updated: null, cards }))
  const run = (...args: string[]): { out: string; err: string; code: number } => {
    try {
      return {
        out: execFileSync(CLI, args, {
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
  model: 'haiku',
  notes: [],
  ...extra,
})

const MODELS = [
  'you',
  'main',
  'haiku',
  'sonnet',
  'opus',
  'fable',
  'flash-lite',
  'flash',
  'pro',
  'gpt-5.1',
  'o3',
  'a'.repeat(20),
]
const FOLDED = { Haiku: 'haiku', ' PRO ': 'pro', 'Flash-Lite': 'flash-lite' }
const MESSAGE =
  /^kanban: A model is you, main, or a model's short name \(haiku, flash, \.\.\.\): letters and digits, joined by dots or hyphens, at most 20 characters\. .*prime cards says who each model is for\.$/
const REFUSED = [
  'haiku sonnet',
  'x"<b>',
  '-flash',
  'flash-',
  'a..b',
  'flash_lite',
  'claude/opus',
  'a'.repeat(21),
]

test('add --model and set model accept each model', { skip }, () => {
  for (const model of MODELS) {
    const b = boardOf([card()])
    assert.equal(b.run('add', 'web', 'Other work', '--model', model).code, 0, model)
    assert.equal(b.read().cards[1].model, model)
    assert.equal(b.run('set', 'web-1', 'model', model).code, 0, model)
    assert.equal(b.read().cards[0].model, model)
  }
})

test('add --model and set model keep a model in lower case and trimmed', { skip }, () => {
  for (const [given, kept] of Object.entries(FOLDED)) {
    const b = boardOf([card()])
    assert.equal(b.run('add', 'web', 'Other work', '--model', given).code, 0, given)
    assert.equal(b.read().cards[1].model, kept)
    assert.equal(b.run('set', 'web-1', 'model', given).code, 0, given)
    assert.equal(b.read().cards[0].model, kept)
  }
})

test(
  'add --model and set model refuse a malformed model with one message and save nothing',
  { skip },
  () => {
    for (const model of REFUSED) {
      const b = boardOf([card()])
      const before = b.raw()
      const added = b.run('add', 'web', 'Other work', '--model', model)
      assert.notEqual(added.code, 0, model)
      assert.match(added.err.trim(), MESSAGE)
      assert.equal(b.raw(), before, model)
      const set = b.run('set', 'web-1', 'model', ...model.split(' '))
      assert.notEqual(set.code, 0, model)
      assert.match(set.err.trim(), MESSAGE)
      assert.equal(b.raw(), before, model)
    }
  },
)

test(
  'add --model and set model refuse a tier, naming its models, and save nothing',
  { skip },
  () => {
    const tiers = {
      light: 'haiku, flash-lite',
      Standard: 'sonnet, flash',
      strong: 'opus, pro',
      max: 'fable',
    }
    for (const [tier, models] of Object.entries(tiers)) {
      const b = boardOf([card()])
      const before = b.raw()
      const message = `kanban: ${tier.toLowerCase()} is a tier, not a model. Write the short name of your own model of that tier (${models}, ...).`
      const added = b.run('add', 'web', 'Other work', '--model', tier)
      assert.notEqual(added.code, 0, tier)
      assert.equal(added.err.trim(), message)
      const set = b.run('set', 'web-1', 'model', tier)
      assert.notEqual(set.code, 0, tier)
      assert.equal(set.err.trim(), message)
      assert.equal(b.raw(), before, tier)
    }
  },
)

test('an empty model clears it on set', { skip }, () => {
  for (const empty of ['', '  ']) {
    const b = boardOf([card()])
    assert.equal(b.run('set', 'web-1', 'model', empty).code, 0)
    assert.ok(!b.read().cards[0].model)
    assert.ok(!/^model:/m.test(b.run('show', 'web-1').out))
    assert.equal(JSON.parse(b.run('list', '--json').out).cards[0].model, null)
  }
})
