import { test } from 'node:test'
import assert from 'node:assert/strict'
import { repeatText } from '../src/renderer/lib/repeatText.ts'

test('repeats characters, Unicode, whitespace, and selected text', () => {
  assert.equal(repeatText('-', '100'), '-'.repeat(100))
  assert.equal(repeatText('🙂', '3'), '🙂🙂🙂')
  assert.equal(repeatText('ab\n', '2'), 'ab\nab\n')
  assert.equal(repeatText(' ', '2'), '  ')
})

test('rejects missing text and invalid counts before creating an insertion', () => {
  assert.throws(() => repeatText('', '100'))
  for (const count of ['0', '-1', '1.5', '', 'abc', 'Infinity', '1e3', '9007199254740992']) {
    assert.throws(() => repeatText('-', count), count)
  }
})

test('bounds total output across multiple selections', () => {
  assert.throws(() => repeatText('ab', '1000000'))
  assert.throws(() => repeatText('-', '600000', 2))
  assert.equal(repeatText('ab', '3', 2), 'ababab')
})
