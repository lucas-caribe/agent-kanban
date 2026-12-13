// Keeps tests away from the user's own files. Importing this module, before anything else in a
// test file, points HOME, the XDG folders and KANBAN_HOME at fresh temporary folders for the whole
// test process and drops KANBAN_FILE, so no test, and no program a test starts, reads or writes
// ~/.local/share/agent-kanban, ~/.claude, ~/.gitconfig or a personal tool config. It also drops the
// variables the CLI reads as the Orca session it runs in (SESSION_ENV), so a test run inside an Orca
// terminal or chat records no session on a card unless the test sets them itself.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SESSION_ENV } from './send'

/** The HOME the test process was started with, kept to check nothing under it is used. */
export const REAL_HOME = process.env.HOME

const fresh = (prefix: string): string => realpathSync(mkdtempSync(join(tmpdir(), prefix)))

export const TEST_HOME = fresh('kanban-test-home-')
export const TEST_STORE = fresh('kanban-test-store-')

function apply(env: Record<string, string | undefined>): void {
  env.HOME = TEST_HOME
  env.XDG_CONFIG_HOME = join(TEST_HOME, '.config')
  env.XDG_DATA_HOME = join(TEST_HOME, '.local', 'share')
  env.KANBAN_HOME = TEST_STORE
  delete env.KANBAN_FILE
  for (const name of SESSION_ENV) delete env[name]
}

apply(process.env)

/** The environment for a child process: the isolated one, then `extra` on top (a value of
 * undefined removes the variable). */
export function isolatedEnv(
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = { ...process.env }
  apply(env)
  for (const [k, v] of Object.entries(extra)) {
    if (v === undefined) delete env[k]
    else env[k] = v
  }
  return env
}
