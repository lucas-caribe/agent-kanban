// The Python launcher Windows gets (src/agents.ts), run for real, and the one command the prompt, the
// skill and the CLI's own hints name there. All of it runs on Linux too, over the same texts.
import './testenv'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { assert, test } from 'orca/testing'
import { launcherPath, skillText, writeLauncher } from '../agents'
import { buildPrompt, windowsCommand } from '../send'
import { isolatedEnv, PYTHON, WINDOWS } from './testenv'
import { findCli } from '../worker'

const temp = () => realpathSync(mkdtempSync(join(tmpdir(), 'kanban-pylauncher-')))
const python = (args: string[], env: Record<string, string | undefined> = {}, cwd?: string) =>
  spawnSync(PYTHON, args, {
    cwd,
    env: isolatedEnv({ KANBAN_HOME: undefined, ...env }),
    encoding: 'utf8',
  })

/** A stand-in CLI, in a folder whose name has a quote, a space and more, that prints how it was run. */
function plugin(top: string): string {
  const cli = join(top, "plugin b's $(id) %OS% é", 'cli', 'kanban')
  mkdirSync(join(dirname(cli), 'beside'), { recursive: true })
  writeFileSync(join(dirname(cli), 'beside', '__init__.py'), 'HERE = __file__\n')
  writeFileSync(
    cli,
    `import json, os, sys
sys.path.insert(0, os.path.dirname(os.path.realpath(__file__)))
import beside
print(json.dumps([sys.argv[1:], sys.argv[0] == __file__, sys.flags.isolated, os.environ.get("KANBAN_HOME"), __name__]))
sys.exit(7)
`,
  )
  return cli
}

test('the Python launcher runs the CLI with its arguments, isolated mode and exit code as they are, and leaves no cache', () => {
  const top = temp()
  const cli = plugin(top)
  const store = join(top, WINDOWS ? 'my store é' : 'my "store" \\ é')
  mkdirSync(store)
  const file = writeLauncher(store, cli, false, 'python')
  assert.equal(file, launcherPath(store, 'win32'))
  assert.ok(file.endsWith('kanban.py'))
  const args = ['note', 'web-1', 'one\ntwo\n', '%OS% !x! $(id) `id`', `"double" 'single'`, '', '-h']
  const run = python(['-I', file, ...args])
  assert.equal(run.stderr, '')
  assert.deepEqual(JSON.parse(run.stdout), [args, true, 1, store, '__main__'])
  assert.equal(run.status, 7)
  assert.deepEqual(readdirSync(join(store, 'bin')), ['kanban.py'])
  assert.deepEqual(readdirSync(join(dirname(cli), 'beside')), ['__init__.py'])
  // KANBAN_HOME in the caller's environment wins, and the CLI's default store names none.
  assert.equal(JSON.parse(python(['-I', file], { KANBAN_HOME: top }).stdout)[3], top)
  writeLauncher(store, cli, true, 'python')
  assert.equal(JSON.parse(python(['-I', file]).stdout)[3], null)

  rmSync(dirname(cli), { recursive: true })
  const gone = python(['-I', file, 'list'])
  assert.equal(gone.status, 1)
  assert.equal(gone.stdout, '')
  assert.equal(
    gone.stderr.replace(/\r\n/g, '\n'),
    `Agent Kanban's CLI is missing at ${cli}; open Orca to restore it\n`,
  )
})

test("the real CLI runs through the Python launcher, on the launcher's store", () => {
  const top = temp()
  const [store, work] = [join(top, 'store'), join(top, 'work')]
  mkdirSync(work)
  mkdirSync(store)
  const file = writeLauncher(store, findCli(), false, 'python')
  const run = (...args: string[]) => python(['-I', file, ...args], {}, work)
  assert.equal(run('init').status, 0)
  assert.equal(run('add', 'web', 'One', '--model', 'main').stdout, 'web-1\n')
  assert.equal(run('note', 'web-1', 'a\nb "c" %OS%').stdout, 'web-1: noted\n')
  assert.match(readFileSync(join(store, 'work.json'), 'utf8'), /a\\nb \\"c\\" %OS%/)
  const bad = run('move', 'web-1', 'nope')
  assert.equal(bad.status, 1)
  assert.ok(!bad.stderr.includes('Traceback'), bad.stderr)
  assert.ok(existsSync(join(work, '.agent-kanban', 'Agent Kanban')))
})

/** What the CLI names for each path under each Python, by cli/kanban_cli/texts itself. */
function hints(cases: [string, string][]): string[] {
  const code = `
import json, sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from kanban_cli.texts import windows_command
print(json.dumps([windows_command(*c) for c in json.load(sys.stdin)]))
`
  const run = spawnSync(PYTHON, ['-I', '-c', code, dirname(findCli())], {
    input: JSON.stringify(cases).replace(
      /[^ -~]/g,
      (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`,
    ),
    env: isolatedEnv(),
    encoding: 'utf8',
  })
  assert.equal(run.stderr, '')
  return JSON.parse(run.stdout)
}

const BIN = '\\.local\\share\\agent-kanban\\bin\\kanban.py'

test('on Windows the prompt, the skill and the CLI name the same command: bare, or in double quotes with a space, an apostrophe, a parenthesis or a comma', () => {
  const cases: [string, string, string][] = [
    [
      'python',
      `C:\\Users\\me${BIN}`,
      'python -I C:/Users/me/.local/share/agent-kanban/bin/kanban.py',
    ],
    [
      'py',
      `C:\\Users\\Ana Lú${BIN}`,
      'py -I "C:/Users/Ana Lú/.local/share/agent-kanban/bin/kanban.py"',
    ],
    ...["Mary O'Neil", 'Ana (Work)', 'a, b', "O'Neil", '(Work)', 'a,b'].map(
      (user): [string, string, string] => [
        'python',
        `C:\\Users\\${user}${BIN}`,
        `python -I "C:/Users/${user}/.local/share/agent-kanban/bin/kanban.py"`,
      ],
    ),
    ['python3', 'd:/x_1+y@z-2/日本語/kanban.py', 'python3 -I d:/x_1+y@z-2/日本語/kanban.py'],
    ['python', '\\\\server\\share\\kanban.py', 'python -I //server/share/kanban.py'],
  ]
  const named = hints(cases.map(([name, path]) => [name, path]))
  cases.forEach(([name, path, want], i) => {
    assert.equal(windowsCommand(name, path), want)
    assert.equal(named[i], want)
    // The launcher carries its store, so the prompt names none.
    const prompt = buildPrompt('web-1', 'b', path, 'C:\\store', name)
    assert.ok(prompt.includes(`first run ${want} prime and follow it, then ${want} --board b show`))
    assert.ok(!prompt.includes('KANBAN_HOME'))
    assert.ok(skillText(want).includes(`Run \`${want} prime\``))
  })
})

test('a path a Windows shell could split or run is refused in the prompt, and the CLI names itself plainly', () => {
  const bad = [
    ...['$(id)', '`id`', '%OS%', '!x!', 'a&b', 'a"b', 'a;b', 'a^b', 'a~1'],
    ...['a‘b', 'a’b', 'a“b', 'a”b', 'a„b', 'a\nb', 'a\u00a0b', 'a\u2013b', 'a#b', '{a}', 'a=b'],
    // An accepted character beside a refused one, and look-alikes of the accepted ones.
    ...["O'Neil & (Work)", '(a);b', 'a, %b%', 'a`b', 'a´b', 'a′b', 'a（b）', 'a，b'],
  ].map((x) => `C:\\Users\\${x}\\kanban.py`)
  bad.push('kanban.py', '\\kanban.py', '~\\kanban.py', 'C:kanban.py')
  for (const path of bad) {
    assert.throws(() => windowsCommand('python', path), /cannot carry as one word/)
    assert.throws(
      () => buildPrompt('web-1', 'b', path, undefined, 'python'),
      /cannot carry as one word/,
    )
  }
  assert.deepEqual(
    hints(bad.map((path) => ['python', path])),
    bad.map(() => 'kanban'),
  )
})

test("the CLI reads the Python's name from the launcher the worker wrote", () => {
  const store = temp()
  const code = `
import sys
sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
from kanban_cli.programs import python_name
print(python_name(sys.argv[2]), end="")
`
  const named = (name: string) => {
    const file = writeLauncher(store, findCli(), false, name)
    return python(['-I', '-c', code, dirname(findCli()), file]).stdout
  }
  for (const name of ['python', 'py', 'python3']) assert.equal(named(name), name)
})
