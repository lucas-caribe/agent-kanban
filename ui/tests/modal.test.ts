// The tab's card detail as a modal and the dialogs over it (ui/modal.ts): their keys, focus trap,
// backdrop and where focus goes back.
import { assert, test } from 'orca/testing'
import {
  backdropCloses,
  dialogKey,
  dialogReturn,
  DONE_RADIO,
  imageKey,
  modalKey,
  pagingKey,
  returnTo,
  trapTab,
} from '../modal'

test('Tab stays in the modal wherever focus is', () => {
  assert.equal(modalKey('Tab', false, true), 'tab')
  assert.equal(modalKey('Tab', false, false), 'tab')
})

test('Esc and the find chord always reach the page, so Esc closes the innermost thing first', () => {
  assert.equal(modalKey('Escape', false, true), 'pass')
  assert.equal(modalKey('Escape', false, false), 'pass')
  assert.equal(modalKey('f', true, true), 'pass')
  assert.equal(modalKey('f', true, false), 'pass')
})

test("the board's shortcuts do nothing while the modal is open", () => {
  assert.equal(modalKey('/', false, true), 'ignore')
  assert.equal(modalKey('/', false, false), 'ignore')
  for (const key of ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight'])
    assert.equal(modalKey(key, false, false), 'ignore')
})

test('keys typed inside the modal keep working there', () => {
  assert.equal(modalKey('Enter', false, true), 'pass')
  assert.equal(modalKey('ArrowRight', false, true), 'pass')
  assert.equal(modalKey('a', false, true), 'pass')
})

test('Tab wraps from the last control to the first, and Shift+Tab the other way', () => {
  assert.equal(trapTab(4, 3, false), 0)
  assert.equal(trapTab(4, 0, true), 3)
})

test('Tab inside the modal moves as the browser does', () => {
  assert.equal(trapTab(4, 1, false), null)
  assert.equal(trapTab(4, 2, true), null)
  assert.equal(trapTab(1, 0, false), 0)
  assert.equal(trapTab(1, 0, true), 0)
})

test('Tab with focus outside the controls enters at the start or the end', () => {
  assert.equal(trapTab(4, -1, false), 0)
  assert.equal(trapTab(4, -1, true), 3)
})

test('a modal with no controls keeps focus on itself', () => {
  assert.equal(trapTab(0, -1, false), -1)
  assert.equal(trapTab(0, -1, true), -1)
})

test('focus goes back to the card the modal was opened from', () => {
  assert.equal(returnTo('web-4', 'web-9'), 'web-4')
  assert.equal(returnTo(null, 'web-9'), 'web-9')
  assert.equal(returnTo(null, null), null)
})

test('a click on the backdrop closes the modal or the dialog, but not while its send or close is in flight', () => {
  assert.equal(backdropCloses(true, false), true)
  assert.equal(backdropCloses(true, true), false)
  assert.equal(backdropCloses(false, false), false)
})

test('the paging keys scroll the body by a page, a line or to an end', () => {
  assert.equal(pagingKey('PageDown', 400), 360)
  assert.equal(pagingKey('PageUp', 400), -360)
  assert.equal(pagingKey('PageDown', 30), 40)
  assert.equal(pagingKey('Home', 400), 'start')
  assert.equal(pagingKey('End', 400), 'end')
  assert.equal(pagingKey('ArrowDown', 400), 40)
  assert.equal(pagingKey('ArrowUp', 400), -40)
  assert.equal(pagingKey('a', 400), null)
})

const plain = { shift: false, chord: false }
const shift = { shift: true, chord: false }
const chord = { shift: false, chord: true }

test('a dialog keeps Tab inside it and shuts on Esc, wherever focus is in it', () => {
  for (const kind of ['close', 'send'] as const)
    for (const on of ['button', 'field', 'other'] as const) {
      assert.equal(dialogKey(kind, 'Tab', plain, on), 'tab')
      assert.equal(dialogKey(kind, 'Tab', shift, on), 'tab')
      assert.equal(dialogKey(kind, 'Escape', plain, on), 'cancel')
    }
})

test('Close card: Enter closes the card from the verdict or the dialog, empty or typed; Shift+Enter breaks a line', () => {
  assert.equal(dialogKey('close', 'Enter', plain, 'field'), 'confirm')
  assert.equal(dialogKey('close', 'Enter', plain, 'other'), 'confirm')
  assert.equal(dialogKey('close', 'Enter', chord, 'field'), 'confirm')
  assert.equal(dialogKey('close', 'Enter', shift, 'field'), 'pass')
  // A button takes Enter as its own press: Cancel cancels, Close card closes.
  assert.equal(dialogKey('close', 'Enter', plain, 'button'), 'pass')
  assert.equal(dialogKey('close', 'Enter', chord, 'button'), 'confirm')
  // Typing in the verdict is the field's own.
  assert.equal(dialogKey('close', 'a', plain, 'field'), 'pass')
  assert.equal(dialogKey('close', '/', plain, 'field'), 'pass')
})

test("Send to agent: Ctrl+Enter sends from anywhere in the dialog; Enter alone is the control's own", () => {
  for (const on of ['button', 'other'] as const) {
    assert.equal(dialogKey('send', 'Enter', chord, on), 'confirm')
    assert.equal(dialogKey('send', 'Enter', plain, on), 'pass')
  }
  assert.equal(dialogKey('send', 'ArrowDown', plain, 'button'), 'pass')
})

test('a held Enter does not confirm: its repeats neither close nor send, nor break a line', () => {
  const held = { shift: false, chord: false, repeat: true }
  const heldChord = { shift: false, chord: true, repeat: true }
  assert.equal(dialogKey('close', 'Enter', held, 'field'), 'hold')
  assert.equal(dialogKey('close', 'Enter', held, 'other'), 'hold')
  assert.equal(dialogKey('close', 'Enter', heldChord, 'button'), 'hold')
  assert.equal(dialogKey('send', 'Enter', heldChord, 'other'), 'hold')
  // Repeats a dialog does not confirm on stay the control's own, and a fresh press still confirms.
  assert.equal(dialogKey('close', 'Enter', held, 'button'), 'pass')
  assert.equal(dialogKey('send', 'Enter', held, 'other'), 'pass')
  assert.equal(dialogKey('close', 'Enter', { ...held, repeat: false }, 'field'), 'confirm')
})

test('focus goes back to what opened the dialog, or to Done after a close written from the detail', () => {
  const button = '[data-action="start-close"]'
  assert.equal(dialogReturn(button, false, true), button)
  assert.equal(dialogReturn(button, true, true), DONE_RADIO)
  assert.equal(dialogReturn(DONE_RADIO, true, true), DONE_RADIO)
  // A dropped card is in Done once closed, and keeps focus there; a cancelled drop keeps its own.
  const dropped = '#board .card[data-open="web-5"]'
  assert.equal(dialogReturn(dropped, true, false), dropped)
  assert.equal(dialogReturn(dropped, false, false), dropped)
  assert.equal(
    dialogReturn('[data-action="start-send"]', false, true),
    '[data-action="start-send"]',
  )
  // The card was closed elsewhere: its detail draws neither Close card nor Send to agent now.
  assert.equal(dialogReturn(button, false, true, false), DONE_RADIO)
  assert.equal(dialogReturn('[data-action="start-send"]', false, true, false), DONE_RADIO)
  assert.equal(dialogReturn(button, false, true, true), button)
  // Without the card open there is no status row to fall back on.
  assert.equal(dialogReturn(dropped, false, false, false), dropped)
})

test('an open image takes Esc and Tab, and keeps other keys from the page’s shortcuts', () => {
  const key = imageKey
  assert.equal(key('Escape'), 'close')
  assert.equal(key('Tab'), 'tab')
  assert.equal(key('+'), 'in')
  assert.equal(key('='), 'in')
  assert.equal(key('-'), 'out')
  assert.equal(key('0'), 'fit')
  assert.equal(key('Enter'), 'toggle')
  assert.equal(key('Enter', { onButton: true }), 'pass')
  assert.equal(key('0', { chord: true }), 'pass')
  assert.equal(key('ArrowLeft'), 'prev')
  assert.equal(key('ArrowRight'), 'next')
  assert.equal(key('ArrowLeft', { shift: true }), 'left')
  assert.equal(key('ArrowRight', { shift: true }), 'right')
  assert.equal(key('ArrowLeft', { chord: true }), 'pass')
  for (const k of [' ', '/', 'ArrowDown', 'f']) assert.equal(key(k), 'pass')
})
