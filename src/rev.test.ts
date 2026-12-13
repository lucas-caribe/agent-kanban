// A card's revision: stable for the same definition, and it names the fields that changed.
import { assert, test } from 'orca/testing'
import { changedFields, revOf } from './rev'

const card = { title: 'Fix', description: 'Why', check: 'It holds' }

test('the same definition has the same rev, in four segments', () => {
  assert.equal(revOf(card), revOf({ ...card }))
  assert.equal(revOf(card).split('.').length, 4)
  assert.deepEqual(changedFields(revOf(card), card), [])
})

test('an absent field and a null one hash alike', () => {
  assert.equal(revOf({ title: 'a' }), revOf({ title: 'a', description: null, check: null }))
})

test('changedFields names the fields whose text differs', () => {
  const rev = revOf(card)
  assert.deepEqual(changedFields(rev, { ...card, title: 'Fix it' }), ['title'])
  assert.deepEqual(changedFields(rev, { ...card, check: 'Else', what: 'x' }), ['check', 'what'])
})

test('a malformed rev counts every field as changed', () => {
  const all = ['title', 'description', 'check', 'what']
  for (const rev of ['', 'x', 'a.b.c.d', `${revOf(card)}.00000000`])
    assert.deepEqual(changedFields(rev, card), all)
})
