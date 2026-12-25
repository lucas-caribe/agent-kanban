// The Python that runs the kanban CLI on Windows, where `python3` is often the Microsoft Store's
// stub and no name is sure to be there: the first of PYTHONS on the PATH that runs and is new enough.
// The worker looks once, when it starts; elsewhere the CLI runs under `python3`.
import { execFile } from 'node:child_process'
import { lstatSync } from 'node:fs'
import { win32 } from 'node:path'
import { promisify } from 'node:util'

/** The names tried, in order. The CLI takes only these from the launcher (cli/kanban_cli/programs.py). */
export const PYTHONS = ['python', 'py', 'python3'] as const
/** The oldest Python the CLI is tested with on Windows. */
export const PYTHON_MIN = [3, 10] as const
export const NO_PYTHON =
  'Agent Kanban needs Python 3.10 or later on PATH: install it from https://www.python.org/downloads/ with "Add python.exe to PATH" on, then restart Orca'

/** `name` is what an agent types, `bin` the interpreter it starts, which the worker runs itself. */
export type Python = { name: string; bin: string }

type Env = Record<string, string | undefined>
/** The value of PATH, however its name is written: a plain copy of Windows' environment keeps `Path`. */
export const pathOf = (env: Env): string =>
  env.PATH ?? Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] ?? ''

const there = (p: string): boolean => {
  try {
    return !lstatSync(p).isDirectory()
  } catch {
    return false
  }
}

/** The .exe a Windows shell starts for `name`: the first match on the PATH, by PATHEXT's order in each
 * folder. Null when there is none, or when a script (a version manager's `python.bat`) comes first:
 * a batch file cuts an argument at its first line break. A relative folder is skipped, as the
 * current folder is: either may hold someone else's program. */
export function exeOnPath(
  name: string,
  env: Env,
  exists: (p: string) => boolean = there,
): string | null {
  const ends = (env.PATHEXT || '.COM;.EXE;.BAT;.CMD').toLowerCase().split(';').filter(Boolean)
  for (const entry of pathOf(env).split(';')) {
    const folder = entry.replace(/"/g, '')
    if (!win32.isAbsolute(folder)) continue
    const end = ends.find((x) => exists(win32.join(folder, name + x)))
    if (end) return end === '.exe' ? win32.join(folder, `${name}.exe`) : null
  }
  return null
}

const ASK = 'import json, sys; print(json.dumps([sys.version_info[:2], sys.executable]))'
/** What the program at `bin` answers to ASK. The Store's stub opens the Store only when it is started
 * with no arguments; with these it prints a hint and fails. */
const ask = async (bin: string): Promise<string> =>
  (await promisify(execFile)(bin, ['-I', '-c', ASK], { timeout: 10_000, windowsHide: true })).stdout

/** The first of PYTHONS that runs and is PYTHON_MIN or later; null when none does. */
export async function findPython(
  env: Env = process.env,
  exists: (p: string) => boolean = there,
  run: (bin: string) => Promise<string> = ask,
): Promise<Python | null> {
  for (const name of PYTHONS) {
    const exe = exeOnPath(name, env, exists)
    if (!exe) continue
    try {
      const [[major, minor], bin] = JSON.parse(await run(exe)) as [[number, number], string]
      if (major === PYTHON_MIN[0] && minor >= PYTHON_MIN[1]) return { name, bin: bin || exe }
    } catch {}
  }
  return null
}

/** `env` for a child process with `value` as its one PATH. On Windows a copy of the environment is a
 * plain object, where `Path` and `PATH` would be two variables. */
export function withPath(env: Env, value: string, platform: string = process.platform): Env {
  const out = { ...env }
  if (platform === 'win32')
    for (const name of Object.keys(out)) if (name.toUpperCase() === 'PATH') delete out[name]
  return { ...out, PATH: value }
}

/** The PATH the worker's child processes get. Elsewhere than on Windows, a GUI-launched Orca hands
 * plugins a thin one. */
export const searchPath = (env: Env = process.env, platform: string = process.platform): string =>
  platform === 'win32' ? pathOf(env) : `/opt/homebrew/bin:/usr/local/bin:${env.PATH ?? ''}`
