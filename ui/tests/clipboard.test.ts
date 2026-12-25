// copyText with stand-ins for the page: the Clipboard API, the hidden field, the copy command and
// the button focus goes back to.

import { assert, test } from 'orca/testing'
import { copyText, type CopyPage } from '../clipboard'

/** A page whose Clipboard API does `clip` (absent: none) and whose copy command does `command`;
 * `log` records what happens, in order. */
function page(clip: 'ok' | 'refused' | 'absent', command: 'ok' | 'refused' | 'throws') {
  const log: string[] = []
  const field = {
    value: '',
    readOnly: false,
    style: { cssText: '' },
    setAttribute: () => {},
    select: () => log.push(`select ${field.value}`),
    remove: () => log.push('remove'),
  }
  const p: CopyPage = {
    clipboard:
      clip === 'absent'
        ? undefined
        : {
            writeText: (text: string) => {
              log.push(`writeText ${text}`)
              return clip === 'ok'
                ? Promise.resolve()
                : Promise.reject(new Error('NotAllowedError'))
            },
          },
    document: {
      createElement: () => field,
      body: { append: () => log.push('append') },
      execCommand: (name: string) => {
        log.push(`execCommand ${name}`)
        if (command === 'throws') throw new Error('not supported')
        return command === 'ok'
      },
    } as unknown as CopyPage['document'],
  }
  const from = {
    focus: (o?: FocusOptions) => log.push(`focus ${o?.preventScroll ? 'still' : 'scroll'}`),
  } as unknown as HTMLElement
  return { p, from, log, field }
}

test('copyText: the Clipboard API copies, and nothing else runs', async () => {
  const { p, from, log } = page('ok', 'ok')
  assert.equal(await copyText('8175d16b', from, p), true)
  assert.deepEqual(log, ['writeText 8175d16b'])
})

test('copyText: a refused or missing Clipboard API falls back to a selected field and the copy command, then focus goes back', async () => {
  for (const clip of ['refused', 'absent'] as const) {
    const { p, from, log, field } = page(clip, 'ok')
    assert.equal(await copyText('8175d16b', from, p), true, clip)
    assert.deepEqual(
      log,
      [
        ...(clip === 'refused' ? ['writeText 8175d16b'] : []),
        'append',
        'select 8175d16b',
        'execCommand copy',
        'remove',
        'focus still',
      ],
      clip,
    )
    assert.equal(field.readOnly, true)
  }
})

test('copyText: when the copy command is refused or throws, it says so, and the field still goes and focus comes back', async () => {
  for (const command of ['refused', 'throws'] as const) {
    const { p, from, log } = page('refused', command)
    assert.equal(await copyText('8175d16b', from, p), false, command)
    assert.deepEqual(log.slice(-3), ['execCommand copy', 'remove', 'focus still'], command)
  }
})
