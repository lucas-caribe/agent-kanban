// The tab's card detail as a modal (ui/modal.ts): its keys, its focus trap, its backdrop.
import { assert, test } from 'orca/testing'
import { backdropClick, modalKey, returnTo, trapTab } from './modal'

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

test('a click closes the modal only when it began and ended on the backdrop', () => {
  const backdrop = {}
  const box = {}
  assert.equal(backdropClick(backdrop, backdrop, backdrop), true)
  assert.equal(backdropClick(box, backdrop, backdrop), false)
  assert.equal(backdropClick(backdrop, box, backdrop), false)
  assert.equal(backdropClick(null, backdrop, backdrop), false)
})

test('focus goes back to the card the modal was opened from', () => {
  assert.equal(returnTo('web-4', 'web-9'), 'web-4')
  assert.equal(returnTo(null, 'web-9'), 'web-9')
  assert.equal(returnTo(null, null), null)
})

test('a press on the box that is released on the backdrop, or the other way, does not close', () => {
  const backdrop = {}
  const box = {}
  // The click's target is the common ancestor of press and release, so only those two decide.
  assert.equal(backdropClick(box, backdrop, backdrop), false)
  assert.equal(backdropClick(backdrop, box, backdrop), false)
  assert.equal(backdropClick(backdrop, backdrop, backdrop), true)
})

test('a backdrop click does not close the modal while a send is in flight', () => {
  const backdrop = {}
  assert.equal(backdropClick(backdrop, backdrop, backdrop, true), false)
  assert.equal(backdropClick(backdrop, backdrop, backdrop, false), true)
})

test('a press on the box released on the backdrop, or the other way, does not close', () => {
  const backdrop = {}
  const box = {}
  assert.equal(backdropClick(box, backdrop, backdrop), false)
  assert.equal(backdropClick(backdrop, box, backdrop), false)
  assert.equal(backdropClick(backdrop, backdrop, backdrop), true)
})

test('a backdrop click does not close the modal while a send is in flight', () => {
  const backdrop = {}
  assert.equal(backdropClick(backdrop, backdrop, backdrop, true), false)
  assert.equal(backdropClick(backdrop, backdrop, backdrop, false), true)
})
