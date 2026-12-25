// Keeps tests away from the user's own files. Importing this module, before anything else in a
// test file, points HOME, the XDG folders and KANBAN_HOME at fresh temporary folders for the whole
// test process and drops KANBAN_FILE, VISUAL and EDITOR, so no test, and no program a test starts, reads or writes
// ~/.local/share/agent-kanban, ~/.claude, ~/.gitconfig or a personal tool config. It also drops the
// variables the CLI reads as the Orca session it runs in (SESSION_ENV), so a test run inside an Orca
// terminal or chat records no session on a card unless the test sets them itself.
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launcherPath } from '../agents'
import { SESSION_ENV, windowsCommand } from '../send'

export const WINDOWS = process.platform === 'win32'
/** The Python on PATH that runs the CLI. */
export const PYTHON = WINDOWS ? 'python' : 'python3'

/** The HOME the test process was started with, kept to check nothing under it is used. */
export const REAL_HOME = WINDOWS ? process.env.USERPROFILE : process.env.HOME

// Windows may name the temporary folder in its short form (RUNNER~1), which no command the plugin
// prints may hold: every test gets the long one.
if (WINDOWS) process.env.TEMP = process.env.TMP = realpathSync.native(tmpdir())

const fresh = (prefix: string): string => realpathSync(mkdtempSync(join(tmpdir(), prefix)))

export const TEST_HOME = fresh('kanban-test-home-')
export const TEST_STORE = fresh('kanban-test-store-')

/** Makes `home` the home folder in `env`: HOME, and on Windows USERPROFILE and the folders below it. */
export function setHome(home: string, env: Record<string, string | undefined> = process.env): void {
  env.HOME = home
  if (!WINDOWS) return
  env.USERPROFILE = home
  env.APPDATA = join(home, 'AppData', 'Roaming')
  env.LOCALAPPDATA = join(home, 'AppData', 'Local')
}

function apply(env: Record<string, string | undefined>): void {
  setHome(TEST_HOME, env)
  env.XDG_CONFIG_HOME = join(TEST_HOME, '.config')
  env.XDG_DATA_HOME = join(TEST_HOME, '.local', 'share')
  env.KANBAN_HOME = TEST_STORE
  for (const name of ['KANBAN_FILE', 'VISUAL', 'EDITOR']) delete env[name]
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
    // A copy of Windows' environment is a plain object, where `Path` and `PATH` are two names.
    if (WINDOWS)
      for (const name of Object.keys(env))
        if (name.toUpperCase() === k.toUpperCase()) delete env[name]
    if (v === undefined) delete env[k]
    else env[k] = v
  }
  return env
}

/** How to start the Python program at `file` (the CLI, or a stand-in for it) with `args`, for
 * `spawnSync(...command(file, args), options)`: by its shebang, or on Windows, which has none, under
 * Python. */
export const command = (file: string, args: readonly string[] = []): [string, string[]] =>
  WINDOWS ? [PYTHON, ['-I', file, ...args]] : [file, [...args]]

/** The command that runs the launcher of `store`, a store outside the home folder. */
export const launcherCommand = (store: string): string =>
  WINDOWS ? windowsCommand(PYTHON, launcherPath(store)) : launcherPath(store)

/** Puts a file at the launcher's path in `store`, as the worker does, and answers the command the CLI
 * then names. */
export function putLauncher(store: string): string {
  const file = launcherPath(store)
  mkdirSync(join(store, 'bin'), { recursive: true })
  writeFileSync(file, WINDOWS ? `PYTHON = "${PYTHON}"\n` : '#!/bin/sh\n')
  return launcherCommand(store)
}

/** The name of a stand-in program that is started by its path: Windows starts only an .exe. */
export const exe = (name: string): string => (WINDOWS ? `${name}.exe` : name)

/** Writes a stand-in program: `text` is a script whose shebang names node or python3. On Windows it is
 * `text` beside a copy of `standInExe`, which starts by its path when it is called `exe(name)`, and
 * under Python by any name. There it refuses to run without `-I`, as writePython's does elsewhere. */
export function writeProgram(file: string, text: string): string {
  if (WINDOWS) {
    copyFileSync(standInExe(), file)
    writeFileSync(`${file}.${/^#!.*python/.test(text) ? 'py' : 'cjs'}`, text)
  } else {
    writeFileSync(file, text)
    chmodSync(file, 0o755)
  }
  return file
}

/** Builds `standInExe`: pip's own launcher for console scripts (in the wheel Python comes with), the
 * interpreter it starts, and a zip whose __main__.py runs the script beside the .exe. */
const BUILD = `
import ensurepip, glob, io, os, sys, zipfile
wheel, = glob.glob(os.path.join(os.path.dirname(ensurepip.__file__), "_bundled", "pip-*.whl"))
with zipfile.ZipFile(wheel) as z:
    stub = z.read("pip/_vendor/distlib/t64.exe")
main = f'''
import os, subprocess, sys
if not sys.flags.isolated:
    sys.exit("stand-in: the CLI must run in isolated mode (-I first)")
file = os.path.abspath(sys.argv[0])
if os.path.exists(file + ".py"):
    run = [sys.executable, "-I", file + ".py"]
else:
    run = [{sys.argv[2]!r}, file + ".cjs"]
sys.exit(subprocess.call([*run, *sys.argv[1:]]))
'''
packed = io.BytesIO()
with zipfile.ZipFile(packed, "w") as z:
    z.writestr("__main__.py", main)
with open(sys.argv[1], "wb") as f:
    f.write(stub + b'#!"' + sys.executable.encode() + b'" -I\\r\\n' + packed.getvalue())
`
let built: string | undefined
function standInExe(): string {
  if (!built) {
    built = join(TEST_STORE, '..', `kanban-stand-in-${process.pid}.exe`)
    execFileSync(PYTHON, ['-I', '-c', BUILD, built, process.execPath])
  }
  return built
}

/** A board file in the store and its archive beside it, read as one board: the active file's keys,
 * with `cards` holding its cards and then the archive's, less the archive's copies of active cards
 * (the active file decides, as in the CLI). A board still in the one-file format reads as it is. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the board's JSON, read by tests as they need
export function readBoardFile(file: string): any {
  const data = JSON.parse(readFileSync(file, 'utf8'))
  if (!('format' in data)) return data
  const archived = existsSync(`${file}.archive`)
    ? JSON.parse(readFileSync(`${file}.archive`, 'utf8')).cards
    : []
  const { active, archive: _summary, format: _format, ...rest } = data
  const held = new Set(active.map((c: { id: string }) => c.id))
  return { ...rest, cards: [...active, ...archived.filter((c: { id: string }) => !held.has(c.id))] }
}

/** The text of a board file and of its archive, to tell whether a command changed either. */
export const rawBoardFile = (file: string): string =>
  [file, `${file}.archive`]
    .map((f) => (existsSync(f) ? readFileSync(f, 'utf8') : ''))
    .join('\n---\n')

/** Writes a stand-in `python3` named `name` into `dir` and answers its path. It runs the program it
 * is given, as the real one does, but refuses (prints why, exits 2) unless `-I` is its first
 * argument, so a test that runs the CLI through it proves the CLI runs in isolated mode. On Windows it
 * is the real one, and the stand-in CLI itself refuses (`writeProgram`). */
export function writePython(dir: string, name: string = 'python3'): string {
  if (WINDOWS) return PYTHON
  mkdirSync(dir, { recursive: true })
  const file = join(dir, name)
  writeFileSync(
    file,
    '#!/bin/sh\nif [ "$1" != "-I" ]; then\n  echo "python3 stand-in: the CLI must run in isolated mode (-I first)" >&2\n  exit 2\nfi\nshift\nexec "$@"\n',
  )
  chmodSync(file, 0o755)
  return file
}
