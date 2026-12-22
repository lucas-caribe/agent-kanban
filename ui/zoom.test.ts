import assert from 'node:assert/strict'
import { test } from 'node:test'
import { drift, shrinks } from './zoom'

test('only an image wider than its room can zoom', () => {
  assert.equal(shrinks(1280, 330), true)
  assert.equal(shrinks(330, 330), false)
  assert.equal(shrinks(200, 330), false)
})

test('the clicked part of the image stays under the pointer', () => {
  // Fitted at 10..340, clicked in the middle; at 1320 wide the middle is 670 in, so scroll 495.
  assert.equal(drift(175, { start: 10, size: 330 }, { start: 10, size: 1320 }), 495)
  // The start of the image stays where it is.
  assert.equal(drift(10, { start: 10, size: 330 }, { start: 10, size: 1320 }), 0)
  assert.equal(drift(50, { start: 0, size: 0 }, { start: 50, size: 100 }), 0)
})
