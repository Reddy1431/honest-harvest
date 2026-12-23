import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fromGrams, fromPaise, showKilos, showRupees, toGrams, toPaise, today } from './units.ts'

test('rupees become whole paise', () => {
  const cases: [string, number | null][] = [
    ['82', 8200], ['82.5', 8250], ['0.29', 29], ['1.15', 115], ['4,100', 410000], [' 19.99 ', 1999], ['0', 0],
    ['82.555', null], ['-5', null], ['', null], ['abc', null], ['1e3', null], ['1.', null], ['.5', null],
  ]
  for (const [typed, paise] of cases) assert.equal(toPaise(typed), paise, typed)
})

test('kilos become whole grams', () => {
  const cases: [string, number | null][] = [['50', 50000], ['0.5', 500], ['12.345', 12345], ['1.0005', null]]
  for (const [typed, grams] of cases) assert.equal(toGrams(typed), grams, typed)
})

test('a saved amount goes back into a form unchanged', () => {
  for (const paise of [0, 5, 50, 100, 1999, 410000]) assert.equal(toPaise(fromPaise(paise)), paise)
  for (const grams of [0, 1, 500, 1000, 12345]) assert.equal(toGrams(fromGrams(grams)), grams)
  assert.equal(fromPaise(410000), '4100')
  assert.equal(fromPaise(8250), '82.5')
})

test('amounts are shown the Indian way', () => {
  assert.equal(showRupees(12345600), '₹1,23,456')
  assert.equal(showRupees(8250), '₹82.50')
  assert.equal(showKilos(1500), '1.5 kg')
})

test('today follows Indian time', () => {
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/)
  assert.equal((Date.parse(today(30)) - Date.parse(today())) / 86_400_000, 30)
})
