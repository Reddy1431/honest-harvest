import assert from 'node:assert/strict'
import { test } from 'node:test'
import { explain } from './errors.ts'

test('errors become sentences people can act on', () => {
  assert.match(explain(new TypeError('Failed to fetch')), /^No connection/)
  assert.equal(explain({ code: 'P0001', message: 'You cannot pass a batch that you bought' }), 'You cannot pass a batch that you bought.')
  assert.equal(explain({ code: '42501', message: 'new row violates row-level security policy' }), 'Your role does not allow this.')
  assert.match(explain({ code: '23514', message: 'violates check constraint "price_not_above_mrp"' }), /higher than the MRP/)
  assert.match(explain({ code: '23514', message: 'violates check constraint "something_new"' }), /not allowed/)
})

test('an unknown error does not show technical details', (t) => {
  t.mock.method(console, 'error', () => {})
  assert.doesNotMatch(explain({ code: 'XX000', message: 'relation "secret_table" broke' }), /secret_table/)
})
