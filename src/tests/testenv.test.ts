// The test environment (src/tests/testenv.ts): no test reads or writes the user's own HOME or store.
import './testenv'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { assert } from 'orca/testing'
import { command, isolatedEnv, REAL_HOME, setHome, TEST_HOME, TEST_STORE, WINDOWS } from './testenv'
import { findCli } from '../worker'

const CLI = findCli()
const skip = !existsSync(CLI)

/** Every file under dir with its mtime, as lines; empty when dir is missing. */
function mtimes(dir: string): string[] {
  if (!existsSync(dir)) return []
  const out: string[] = []
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name)
    out.push(`${p} ${statSync(p).mtimeMs}`)
    if (e.isDirectory()) out.push(...mtimes(p))
  }
  return out.sort()
}

test('the test process has a temporary HOME, store and XDG folders, and no KANBAN_FILE', () => {
  assert.notEqual(TEST_HOME, REAL_HOME)
  assert.equal(process.env.HOME, TEST_HOME)
  if (WINDOWS) assert.equal(process.env.USERPROFILE, TEST_HOME)
  assert.equal(homedir(), TEST_HOME)
  assert.equal(process.env.KANBAN_HOME, TEST_STORE)
  assert.ok(TEST_HOME.startsWith(tmpdir()) && TEST_STORE.startsWith(tmpdir()))
  assert.ok(process.env.XDG_CONFIG_HOME!.startsWith(TEST_HOME))
  assert.ok(process.env.XDG_DATA_HOME!.startsWith(TEST_HOME))
  assert.equal(process.env.KANBAN_FILE, undefined)
})

test('isolatedEnv replaces an inherited HOME, KANBAN_HOME and KANBAN_FILE, then applies the extras', () => {
  const saved = { ...process.env }
  try {
    setHome('/real/home')
    process.env.KANBAN_HOME = '/real/store'
    process.env.KANBAN_FILE = '/real/board.json'
    const env = isolatedEnv()
    assert.equal(env.HOME, TEST_HOME)
    if (WINDOWS) assert.equal(env.USERPROFILE, TEST_HOME)
    assert.equal(env.KANBAN_HOME, TEST_STORE)
    assert.equal(env.KANBAN_FILE, undefined)
    const own = isolatedEnv({ KANBAN_HOME: '/mine', KANBAN_FILE: '/mine/b.json', PATH: undefined })
    assert.equal(own.KANBAN_HOME, '/mine')
    assert.equal(own.KANBAN_FILE, '/mine/b.json')
    assert.equal(own.PATH, undefined)
    assert.equal(own.HOME, TEST_HOME)
  } finally {
    setHome(TEST_HOME)
    process.env.KANBAN_HOME = saved.KANBAN_HOME
    delete process.env.KANBAN_FILE
  }
})

test('isolatedEnv drops the Orca session variables the CLI records, unless a test sets them', () => {
  const names = [
    'ORCA_TERMINAL_HANDLE',
    'ORCA_PANE_KEY',
    'ORCA_WORKSPACE_ID',
    'ORCA_AGENT_SESSION_ID',
    'CLAUDE_CODE_SESSION_ID',
  ]
  for (const n of names) assert.equal(process.env[n], undefined, n)
  const saved = names.map((n) => [n, process.env[n]] as const)
  try {
    for (const n of names) process.env[n] = 'inherited'
    const env = isolatedEnv()
    for (const n of names) assert.equal(env[n], undefined, n)
    assert.equal(isolatedEnv({ ORCA_AGENT_SESSION_ID: 'chat-1' }).ORCA_AGENT_SESSION_ID, 'chat-1')
  } finally {
    for (const [n, v] of saved) {
      if (v === undefined) delete process.env[n]
      else process.env[n] = v
    }
  }
})

test(
  'the CLI, run with the test environment, never names or touches the real store',
  { skip },
  () => {
    const realStore = join(REAL_HOME ?? '/nonexistent', '.local', 'share', 'agent-kanban')
    const realSkills = join(REAL_HOME ?? '/nonexistent', '.claude', 'skills')
    const before = [...mtimes(realStore), ...mtimes(realSkills)]
    const env = isolatedEnv()
    const run = (...args: string[]) =>
      execFileSync(...command(CLI, args), { cwd: TEST_HOME, env, encoding: 'utf8', stdio: 'pipe' })
    const prime = run('prime')
    assert.ok(!prime.includes('.local/share/agent-kanban/bin/kanban'), 'the real launcher is named')
    if (!WINDOWS) assert.ok(prime.includes(`KANBAN_HOME=${TEST_STORE} `), prime)
    assert.match(run('init'), /registered/)
    assert.ok(existsSync(join(TEST_STORE, 'registry.json')))
    assert.deepEqual([...mtimes(realStore), ...mtimes(realSkills)], before)
  },
)
