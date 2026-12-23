import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getCategories } from './categories.ts'

const settings = { SUPABASE_URL: 'https://db.test', SUPABASE_PUBLISHABLE_KEY: 'public-key' }
const answer = (body: unknown, status = 200) => (async () => Response.json(body, { status })) as typeof fetch

test('returns the categories in order, using the public key', async () => {
  const list = [{ id: 1, name: 'Cooking oil', we_buy: 'Cold-pressed oils' }]
  let asked = ''
  let key: string | null = ''
  const response = await getCategories(settings, async (url, options) => {
    asked = String(url)
    key = new Headers(options?.headers).get('apikey')
    return Response.json(list)
  })
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), list)
  assert.equal(asked, 'https://db.test/rest/v1/categories?select=id,name,we_buy&order=sort_order')
  assert.equal(key, 'public-key')
})

test('says so when the database is not connected', async () => {
  const response = await getCategories({}, () => assert.fail('must not call the database'))
  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { message: 'The database is not connected yet.' })
})

test('hides database details when it answers with an error', async () => {
  const response = await getCategories(settings, answer({ message: 'permission denied for table categories' }, 401))
  assert.equal(response.status, 503)
  assert.deepEqual(await response.json(), { message: 'The categories could not be loaded.' })
})

test('survives a lost connection', async () => {
  const response = await getCategories(settings, async () => { throw new TypeError('network lost') })
  assert.equal(response.status, 503)
})
