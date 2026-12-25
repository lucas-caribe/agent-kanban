// How many CLI runs the worker spends: one read per board change however many pages ask, and Orca's
// agent list only when the send menu opens or a send happens.
import './testenv'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  utimesSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { exe, writeProgram, writePython } from './testenv'
import * as main from '../worker'

const STUBS = mkdtempSync(join(tmpdir(), 'kanban-reads-stub-'))
const python = writePython(STUBS)
const STORE = mkdtempSync(join(tmpdir(), 'kanban-reads-store-'))
const lines = (f: string): number =>
  existsSync(f) ? readFileSync(f, 'utf8').split('\n').filter(Boolean).length : 0
const later = (f: string, s: number) =>
  utimesSync(f, new Date(Date.now() + s * 1000), new Date(Date.now() + s * 1000))

const hostAt = (dir: string, results: Record<string, (p: any) => unknown> = {}) =>
  mockHost({
    capabilities: ['storage:own', 'workspace:read', 'agent:read', 'agent:launch'],
    results: {
      'workspace.readContext': () => ({
        workspaceId: 'w',
        branch: '',
        displayName: 'w',
        terminals: [],
      }),
      'workspace.list': () => ({
        workspaces: [
          { id: 'w', kind: 'folder', name: 'w', path: dir, branch: null, hostId: 'local' },
        ],
        truncated: false,
      }),
      'agents.list': () => ({ agents: [] }),
      'agent.launch': () => ({ terminalId: 't-new' }),
      ...results,
    },
  })

test('a kanban board change costs one CLI list for the panel and the tab together; a new mtime reads again', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'reads-d-')))
  const runs = join(STUBS, 'kanban-runs')
  const cli = join(STUBS, 'kanban')
  writeProgram(
    cli,
    `#!/usr/bin/env node
if (process.argv[2] === 'list') {
  require('fs').appendFileSync(${JSON.stringify(runs)}, 'list\\n')
  setTimeout(() => console.log('{"updated":"u","cards":[{"id":"a-1"}]}'), 200)
} else console.log('{"id":"a-1"}')
`,
  )
  writeFileSync(join(STORE, 'registry.json'), JSON.stringify({ [dir]: 'reads-d' }))
  const file = join(STORE, 'reads-d.json')
  writeFileSync(file, '{}')
  const worker = await mountWorker(
    {
      ...main,
      default: (o: Parameters<typeof main.default>[0]) =>
        main.default(o, cli, STORE, null, undefined, python),
    },
    { host: hostAt(dir) },
  )
  // Two pages ask at once.
  const [a, b]: any[] = await Promise.all([
    worker.request('kanban.list'),
    worker.request('kanban.list', { root: dir }),
  ])
  assert.equal(a.cards[0].id, 'a-1')
  assert.equal(b.cards[0].id, 'a-1')
  assert.equal(lines(runs), 1)
  // A third, later, with the file unchanged.
  await worker.request('kanban.list')
  assert.equal(lines(runs), 1)
  // The file moves: the next two pages read once more, together.
  later(file, 10)
  const [c, d]: any[] = await Promise.all([
    worker.request('kanban.list'),
    worker.request('kanban.list', { root: dir }),
  ])
  assert.equal(lines(runs), 2)
  assert.notEqual(c.mtime, a.mtime)
  assert.equal(d.mtime, c.mtime)
  // A failed read is not kept.
  writeProgram(
    cli,
    `#!/usr/bin/env node
require('fs').appendFileSync(${JSON.stringify(runs)}, 'list\\n')
console.error('broken')
process.exit(1)
`,
  )
  later(file, 20)
  await assert.rejects(() => worker.request('kanban.list'))
  await assert.rejects(() => worker.request('kanban.list'))
  assert.equal(lines(runs), 4)
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})

test("Orca's agent list runs when the send menu opens and when a send is checked, never to show the button or open a card", async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'reads-s-')))
  const cli = join(STUBS, 'kanban-s')
  writeProgram(
    cli,
    `#!/usr/bin/env node\nconsole.log(process.argv[2] === 'list' ? '{"updated":"u","cards":[{"id":"s-1"}]}' : '{"id":"s-1","title":"T","status":"pending"}')\n`,
  )
  writeFileSync(join(STORE, 'registry.json'), JSON.stringify({ [dir]: 'reads-s' }))
  writeFileSync(join(STORE, 'reads-s.json'), '{}')
  const lists = join(STUBS, 'orca-lists')
  const orca = join(STUBS, exe('orca'))
  writeProgram(
    orca,
    `#!/usr/bin/env node
const what = process.argv.slice(2, 4).join(' ')
if (what === 'agent list') require('fs').appendFileSync(${JSON.stringify(lists)}, what + '\\n')
console.log(what === 'agent installed' ? '{"ok":true,"result":{"agents":[{"id":"claude","name":"Claude","default":true}]}}' : '{"ok":true,"result":{"agents":[],"truncated":false}}')
`,
  )
  const worker = await mountWorker(
    {
      ...main,
      default: (o: Parameters<typeof main.default>[0]) =>
        main.default(o, cli, STORE, orca, undefined, python),
    },
    { host: hostAt(dir) },
  )
  const list: any = await worker.request('kanban.list')
  const board = list.board.file as string
  await worker.request('kanban.where')
  await worker.request('kanban.show', { id: 's-1', board })
  await worker.request('kanban.mtime')
  assert.equal(lines(lists), 0)
  const preview: any = await worker.request('kanban.sendPreview', { id: 's-1', board })
  assert.equal(lines(lists), 1)
  const target = preview.targets.find((t: any) => t.kind === 'new')
  await worker.request('kanban.send', {
    id: 's-1',
    board,
    prompt: preview.prompt,
    target: { kind: 'new', workspaceId: target.workspaceId, agent: target.agent },
    surface: 'terminal',
  })
  assert.equal(lines(lists), 2)
  assert.deepEqual(worker.refusals, [])
  // The send names the new agent's tab after its answer: no stand-in outlives the test.
  while (main.RENAMES.size) await Promise.all(main.RENAMES)
  await worker.deactivate()
})
