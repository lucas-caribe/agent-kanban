// The tab's card detail as a modal (ui/modal.ts): its keys, its focus trap, its backdrop.
import { assert, test } from 'orca/testing'
import { backdropCloses, modalKey, pagingKey, returnTo, trapTab } from './modal'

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

test('a click on the backdrop closes the modal, but not while a send is in flight', () => {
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
