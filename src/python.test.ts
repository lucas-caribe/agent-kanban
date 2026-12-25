// Which Python the worker runs the CLI under on Windows, and the PATH it hands on (src/python.ts). The
// lookups take the environment and the files as arguments, so they run the same on every system.
import './testenv'
import { assert, test } from 'orca/testing'
import { command, isolatedEnv, PYTHON, WINDOWS } from './testenv'
import { exeOnPath, findPython, searchPath, withPath } from './python'

const PATH = 'C:\\Store;C:\\Python;C:\\Windows'
const files =
  (...there: string[]) =>
  (p: string) =>
    there.includes(p)
const answers = (version: [number, number], bin: string) => JSON.stringify([version, bin])

test("the program is the one a shell starts: PATH's order, then PATHEXT's, and never the current folder", () => {
  const env = { PATH, PATHEXT: '.COM;.EXE;.BAT;.CMD' }
  assert.equal(
    exeOnPath('python', env, files('C:\\Python\\python.exe', 'C:\\Windows\\python.exe')),
    'C:\\Python\\python.exe',
  )
  assert.equal(exeOnPath('python', env, files()), null)
  // A version manager's python.bat first: a batch file cuts a note at its first line break.
  const shim = files('C:\\Store\\python.bat', 'C:\\Python\\python.exe')
  assert.equal(exeOnPath('python', env, shim), null)
  assert.equal(
    exeOnPath('python', env, files('C:\\Python\\python.exe', 'C:\\Python\\python.bat')),
    'C:\\Python\\python.exe',
  )
  assert.equal(
    exeOnPath('python', { PATH: '.;;bin;"C:\\My Python"' }, (p) => p.endsWith('python.exe')),
    'C:\\My Python\\python.exe',
  )
  assert.equal(
    exeOnPath('py', { Path: 'C:\\Windows' }, files('C:\\Windows\\py.exe')),
    'C:\\Windows\\py.exe',
  )
})

test('the first of python, py and python3 that runs and is 3.10 or later is taken, by its name and its own path', async () => {
  const all = (p: string) => p.startsWith('C:\\Store\\') && p.endsWith('.exe')
  const ran: string[] = []
  const find = (said: Record<string, string | Error>) => {
    ran.length = 0
    return findPython({ PATH }, all, async (bin) => {
      const name = bin.replace('C:\\Store\\', '').replace('.exe', '')
      ran.push(name)
      const answer = said[name] ?? new Error('stub')
      if (answer instanceof Error) throw answer
      return answer
    })
  }
  assert.deepEqual(await find({ python: answers([3, 10], 'C:\\P\\python.exe') }), {
    name: 'python',
    bin: 'C:\\P\\python.exe',
  })
  assert.deepEqual(ran, ['python'])
  // The Store's stub fails, and Python 2 and 3.9 are too old.
  const py = { name: 'py', bin: 'C:\\P\\python.exe' }
  assert.deepEqual(await find({ py: answers([3, 14], py.bin) }), py)
  assert.deepEqual(await find({ python: answers([2, 7], 'x'), py: answers([3, 14], py.bin) }), py)
  assert.equal(
    (await find({ python: answers([3, 9], 'x'), py: 'no JSON', python3: answers([3, 12], '') }))
      ?.name,
    'python3',
  )
  assert.equal(await find({}), null)
  assert.deepEqual(ran, ['python', 'py', 'python3'])
})

test('a child process gets one PATH, with the POSIX folders only where they exist', () => {
  assert.deepEqual(withPath({ Path: 'a', PATH: 'b', X: '1' }, 'c', 'win32'), { X: '1', PATH: 'c' })
  assert.deepEqual(withPath({ Path: 'a', PATH: 'b' }, 'c', 'linux'), { Path: 'a', PATH: 'c' })
  assert.equal(searchPath({ Path: PATH }, 'win32'), PATH)
  assert.equal(searchPath({ PATH: '/bin' }, 'linux'), '/opt/homebrew/bin:/usr/local/bin:/bin')
  assert.equal(searchPath({}, 'linux'), '/opt/homebrew/bin:/usr/local/bin:')
})

if (WINDOWS)
  test('this machine has a Python the worker finds', async () => {
    const found = await findPython(isolatedEnv())
    assert.equal(found?.name, PYTHON)
    assert.equal(command('x')[0], found?.name)
  })
