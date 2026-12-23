// Our server's order and payment code against a real Supabase and a small copy of Razorpay.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { OrderDetails } from '../src/lib/order.ts'
import { answer, checkout, checkPayment, type Later, type Pay, razorpayMessage, type Settings } from '../src/lib/server.ts'
import { signIn, sql, url } from './people.ts'
import { fakeRazorpay, message, secrets, sign } from './razorpay.ts'

const run = Date.now()
const shop = await fakeRazorpay()
const settings: Settings = { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: process.env.PUBLISHABLE_KEY!, SUPABASE_SECRET_KEY: process.env.SECRET_KEY!, ...shop.keys }
const waiting: Promise<unknown>[] = []
const later: Later = (work) => { waiting.push(work) }
type Customer = { db: SupabaseClient; token: string; addressId: number; email: string }
type Answer = { status: string; order_no: string; pay: Pay; code?: string; message: string; http: number; result: string }
let ravi: Customer, sita: Customer, packId: number, emptyPackId: number

const send = async (route: (request: Request, s: Settings, later: Later) => Promise<object>, request: Request, keys = settings): Promise<Answer> => {
  const result = await answer(() => route(request, keys, later))
  await Promise.all(waiting)
  return { ...await result.json() as Answer, http: result.status }
}
const from = (who: Customer | null, body: object) =>
  new Request('http://127.0.0.1/api', { method: 'POST', body: JSON.stringify(body), headers: who ? { authorization: `Bearer ${who.token}` } : {} })
const wanted = (who: Customer, more: object = {}) =>
  ({ requestId: randomUUID(), items: [{ pack: packId, quantity: 1 }], addressId: who.addressId, coupon: null, method: 'razorpay', total: 19000, ...more })
const order = async (who: Customer, more: object = {}) => send(checkout, from(who, wanted(who, more)))
const see = async (who: Customer, orderNo: string) => (await who.db.rpc('my_order', { p_order_no: orderNo })).data as OrderDetails | null
const stock = (pack: number) => sql(`select available || '/' || held from public.pack_stock where pack_size_id = ${pack}`)
const paidOrders = (who: Customer) => Number(sql(`select count(*) from public.orders o join public.customers c on c.id = o.customer_id where c.email = '${who.email}' and o.status = 'confirmed'`))

const customer = async (name: string): Promise<Customer> => {
  const email = `${name}-${run}@example.test`
  const db = await signIn(email)
  const { data, error } = await db.from('addresses').insert({ name, phone: '9000000000', line1: '1 Test Street', city: 'Guntur', state: 'Andhra Pradesh', pincode: '522001' }).select('id').single()
  if (error) throw error
  return { db, email, addressId: data.id, token: (await db.auth.getSession()).data.session!.access_token }
}
// A product with stock, made directly in the test database.
const newPack = (name: string, packs: number) => Number(sql(`do $$
  declare p bigint; s bigint; u bigint; b bigint; z bigint;
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = '${sita.email}'))::text, true); -- the person who checks
    insert into public.products (category_id, name, slug, hsn_code, gst_percent) select id, '${name} ${run}', '${name}-${run}', '1508', 5 from public.categories where sort_order = 1 returning id into p;
    insert into public.quality_checks (kind, product_id, lab_name, lab_report, result) values ('lab', p, 'Test lab', 'x.pdf', 'passed');
    update public.products set status = 'live' where id = p;
    insert into public.pack_sizes (product_id, label, price_paise, mrp_paise, net_weight_g, packed_weight_g) values (p, '500 g', 10000, 12000, 500, 600) returning id into z;
    insert into public.suppliers (name, kind, mandal, district, state, visited_on) values ('${name} ${run}', 'farmer', 'x', 'x', 'x', current_date) returning id into s;
    insert into public.purchases (supplier_id, product_id, bought_by, bought_on, quantity_g, price_paise_per_kg) values (s, p, (select id from auth.users where email = '${ravi.email}'), current_date, 50000, 100) returning id into u;
    insert into public.batches (purchase_id, product_id, received_on, made_on, expires_on, received_g) values (u, p, current_date, current_date - 1, current_date + 90, 50000) returning id into b;
    insert into public.quality_checks (kind, product_id, batch_id, smell_ok, moisture_ok, dirt_ok, colour_ok, weight_ok, result) values ('batch', p, b, true, true, true, true, true, 'passed');
    insert into public.stock_movements (batch_id, pack_size_id, kind, packs) values (b, z, 'packed', ${packs});
  end $$; select max(id) from public.pack_sizes`))

before(async () => {
  sql(`update public.shop_settings set delivery_paise_per_kg = 9000, cod_max_paise = 50000`)
  ravi = await customer('ravi')
  sita = await customer('sita')
  packId = newPack('Oil', 20)
  emptyPackId = newPack('Last', 1)
})
after(() => shop.stop())

test('a paid order: held, verified, confirmed once, one email', async () => {
  const made = await order(ravi)
  assert.equal(made.status, 'awaiting_payment', made.message)
  assert.equal(made.pay.amount, 19000)
  assert.equal(stock(packId), '19/1')
  const payment = shop.pay(made.pay.order_id)
  const checked = await send(checkPayment, from(ravi, { orderNo: made.order_no, paymentId: payment.id, signature: sign(secrets.key, `${payment.order_id}|${payment.id}`) }))
  assert.equal(checked.status, 'confirmed', checked.message)
  assert.equal((await send(razorpayMessage, message(payment))).result, 'paid') // Razorpay's message arrives later
  assert.equal(stock(packId), '19/0')
  const seen = await see(ravi, made.order_no)
  assert.deepEqual([seen?.status, seen?.payment?.status, seen?.items[0]?.batches.length], ['confirmed', 'paid', 1])
  assert.deepEqual(shop.emails.map((email) => email.to), [[ravi.email]])
})

test('a double tap makes one order and one payment', async () => {
  const body = wanted(ravi), before = shop.orders.length
  const answers = await Promise.all([1, 2, 3].map(() => send(checkout, from(ravi, body))))
  assert.equal(new Set(answers.map((a) => a.order_no)).size, 1)
  assert.equal(new Set(answers.map((a) => a.pay.order_id)).size, 1)
  assert.equal(stock(packId), '18/1')
  assert.ok(shop.orders.length > before)
  const payment = shop.pay(answers[0]!.pay.order_id), id = randomUUID(), paid = paidOrders(ravi)
  const results = await Promise.all([message(payment, 'payment.captured', id), message(payment, 'payment.captured', id), message(payment, 'order.paid')].map((m) => send(razorpayMessage, m)))
  assert.deepEqual(results.map((r) => r.http), [200, 200, 200])
  assert.equal(paidOrders(ravi), paid + 1)
  assert.equal(stock(packId), '18/0')
  assert.equal((await send(checkout, from(ravi, body))).status, 'confirmed') // the same tap, much later
  assert.equal(stock(packId), '18/0')
})

test('a failed payment confirms nothing, and the same order can be paid again', async () => {
  const made = await order(ravi)
  await send(razorpayMessage, message(shop.pay(made.pay.order_id, 'failed')))
  const again = await send(checkPayment, from(ravi, { orderNo: made.order_no }))
  assert.deepEqual([again.status, again.pay.order_id], ['awaiting_payment', made.pay.order_id])
  await send(razorpayMessage, message(shop.pay(made.pay.order_id)))
  assert.equal((await see(ravi, made.order_no))?.status, 'confirmed')
})

test('the page closed during payment: the order is found and confirmed later', async () => {
  const made = await order(ravi)
  shop.pay(made.pay.order_id)
  sql(`update public.orders set hold_expires_at = now() - interval '1 second' where order_no = '${made.order_no}'; select private.release_expired_holds()`)
  assert.equal((await see(ravi, made.order_no))?.status, 'expired')
  assert.equal((await send(checkPayment, from(ravi, { orderNo: made.order_no }))).status, 'confirmed')
})

test('while the bank is still working, nobody is asked to pay again', async () => {
  const made = await order(ravi)
  shop.pay(made.pay.order_id, 'authorized')
  const state = await send(checkPayment, from(ravi, { orderNo: made.order_no }))
  assert.deepEqual([state.status, state.pay], ['bank_is_working', undefined])
})

test('Razorpay does not answer: the customer can try again with the same order', async () => {
  shop.state.down = true
  const body = wanted(ravi)
  const failed = await send(checkout, from(ravi, body))
  assert.deepEqual([failed.http, failed.message], [502, 'The payment service did not answer. Try again in a minute'])
  shop.state.down = false
  assert.equal((await send(checkout, from(ravi, body))).status, 'awaiting_payment')
})

test('a wrong signature is refused', async () => {
  const made = await order(ravi), payment = shop.pay(made.pay.order_id)
  const forged = await send(checkPayment, from(ravi, { orderNo: made.order_no, paymentId: payment.id, signature: sign('guess', `${payment.order_id}|${payment.id}`) }))
  assert.equal(forged.http, 400)
  assert.equal((await send(razorpayMessage, message(payment, 'payment.captured', randomUUID(), 'guess'))).http, 400)
  assert.equal((await see(ravi, made.order_no))?.status, 'awaiting_payment')
  await send(razorpayMessage, message(payment))
})

test('two customers and the last pack: one gets it', async () => {
  const items = [{ pack: emptyPackId, quantity: 1 }]
  const both = await Promise.all([order(ravi, { items }), order(sita, { items })])
  assert.deepEqual(both.map((a) => a.http).sort(), [200, 409])
  assert.match(both.find((a) => a.http === 409)!.message, /sold out|out of stock/)
  assert.equal(stock(emptyPackId), '0/1')
})

test('the browser cannot choose the price or use another person\'s address or order', async () => {
  assert.match((await order(ravi, { total: 100 })).message, /price has changed/)
  assert.equal((await order(ravi, { addressId: sita.addressId })).message, 'Choose an address')
  assert.equal((await order(ravi, { requestId: 'x' })).http, 400)
  assert.equal((await send(checkout, from(null, wanted(ravi)))).http, 401)
  assert.equal((await send(checkout, from({ ...ravi, token: 'made.up.token' }, wanted(ravi)))).http, 401)
  const made = await order(ravi)
  assert.equal(await see(sita, made.order_no), null)
  assert.equal((await send(checkPayment, from(sita, { orderNo: made.order_no }))).http, 404)
  for (const [name, values] of [['place_order', { p_user_id: randomUUID(), p_request_id: randomUUID() }], ['confirm_payment', { p_razorpay_order_id: made.pay.order_id, p_razorpay_payment_id: 'x', p_amount_paise: 19000 }]] as const) {
    assert.equal((await sita.db.rpc(name, values)).error?.code, '42501')
  }
})

test('cash on delivery, and an email that fails can be sent later', async () => {
  shop.state.emailDown = true
  const made = await order(sita, { method: 'cod' })
  assert.deepEqual([made.status, made.pay], ['confirmed', undefined])
  assert.ok(!shop.emails.some((email) => email.to[0] === sita.email))
  assert.equal(sql(`select email_sent_at is null from public.orders where order_no = '${made.order_no}'`), 't')
  assert.match((await order(sita, { method: 'cod', items: [{ pack: packId, quantity: 5 }], total: 77000 })).message, /Cash on delivery is not possible/)
})

test('without the keys, only that part is off', async () => {
  const { RAZORPAY_KEY_ID: _, RESEND_API_KEY: __, ...some } = settings
  assert.equal((await send(checkout, from(sita, wanted(sita)), some)).http, 503)
  assert.equal((await send(checkout, from(sita, wanted(sita, { method: 'cod' })), some)).status, 'confirmed')
  const { SUPABASE_SECRET_KEY: ___, ...none } = settings
  assert.equal((await send(checkout, from(sita, wanted(sita, { method: 'cod' })), none)).message, 'We are not taking orders yet')
})
