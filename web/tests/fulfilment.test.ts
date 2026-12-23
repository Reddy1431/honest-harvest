// After the order: packing, courier, delivery, cancelling, problems, refunds and closing an account, against a real Supabase and small copies of Razorpay and Shiprocket.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { cancel, closeAccount, courierMessage, parcel, refund } from '../src/lib/fulfilment.ts'
import type { OrderDetails } from '../src/lib/order.ts'
import { answer, checkout, type Later, type Pay, razorpayMessage, type Settings } from '../src/lib/server.ts'
import { type Customer, customer, newPack, sql, twoStep, url } from './people.ts'
import { fakeRazorpay, message, secrets, sign } from './razorpay.ts'
import { fakeShiprocket, scan } from './shiprocket.ts'

const shop = await fakeRazorpay(), courier = await fakeShiprocket()
const settings: Settings = { SUPABASE_URL: url, SUPABASE_PUBLISHABLE_KEY: process.env.PUBLISHABLE_KEY!, SUPABASE_SECRET_KEY: process.env.SECRET_KEY!, ...shop.keys, ...courier.keys }
const waiting: Promise<unknown>[] = []
const later: Later = (work) => { waiting.push(work) }
type Answer = { http: number; message: string; status: string; result: string; order_no: string; pay: Pay; couriers: { id: number; rate_paise: number }[]; tracking_no: string; pickup: boolean; url: string }
const send = async (route: (request: Request, s: Settings, later: Later) => Promise<object>, request: Request, keys = settings): Promise<Answer> => {
  const result = await answer(() => route(request, keys, later))
  await Promise.all(waiting)
  return { ...await result.json() as Answer, http: result.status }
}
const from = (token: string | null, body: object) => new Request('http://127.0.0.1/api', { method: 'POST', body: JSON.stringify(body), headers: token ? { authorization: `Bearer ${token}` } : {} })
const tokenOf = async (db: SupabaseClient) => (await db.auth.getSession()).data.session!.access_token

let mina: Customer, packer: Customer, owner: Customer, packId: number
const staff = { packing: '', owner: '' }
const order = async (method: 'razorpay' | 'cod' = 'razorpay', quantity = 1, who = mina) => {
  const total = quantity * 10000 + Math.ceil(quantity * 600 / 500) * 4500
  const made = await send(checkout, from(who.token, { requestId: randomUUID(), items: [{ pack: packId, quantity }], addressId: who.addressId, coupon: null, method, total }))
  if (method === 'razorpay') await send(razorpayMessage, message(shop.pay(made.pay.order_id)))
  assert.ok(made.order_no, made.message)
  return { no: made.order_no, id: Number(sql(`select id from public.orders where order_no = '${made.order_no}'`)) }
}
const pack = async (orderId: number) => {
  const { data, error } = await packer.db.rpc('start_parcel', { p_order_id: orderId, p_item_ids: [Number(sql(`select id from public.order_items where order_id = ${orderId}`))], p_weight_g: 650, p_length: 20, p_breadth: 15, p_height: 10, p_request_id: randomUUID() })
  assert.equal(error, null)
  return data as number
}
const act = (action: string, parcelId: number, more: object = {}, token = staff.packing, keys = settings) => send(parcel, from(token, { action, parcelId, ...more }), keys)
const see = async (no: string, who = mina) => (await who.db.rpc('my_order', { p_order_no: no })).data as OrderDetails
const stock = () => sql(`select available || '/' || held || '/' || awaiting_check from public.pack_stock where pack_size_id = ${packId}`)

before(async () => {
  sql(`update public.shop_settings set delivery_paise_per_kg = 9000, cod_max_paise = 50000, pickup_pincode = '522001', complaint_days = 3`)
  ;[mina, packer, owner] = [await customer('mina'), await customer('packer'), await customer('boss')]
  packId = newPack('Ghee', 30, mina, packer)
  for (const [who, role] of [[packer, 'packing'], [owner, 'owner']] as const) {
    sql(`insert into public.admin_roles (user_id, role) select id, '${role}' from auth.users where email = '${who.email}'`)
    await twoStep(who.db)
    staff[role] = await tokenOf(who.db)
  }
})
after(() => { shop.stop(); courier.stop() })

test('packed, booked with the chosen courier, sent, followed and delivered', async () => {
  const { no, id } = await order(), parcelId = await pack(id)
  const { couriers } = await act('couriers', parcelId)
  assert.deepEqual(couriers.map((c) => [c.id, c.rate_paise]), [[2, 6250], [1, 9250]]) // cheapest first, blocked ones are left out
  const booked = await act('book', parcelId, { courierId: 2 })
  assert.deepEqual([booked.tracking_no, booked.pickup], ['AWB5000', true], booked.message)
  assert.deepEqual([courier.orders[0]!.body.payment_method, courier.orders[0]!.body.sub_total, courier.orders[0]!.body.weight, courier.orders[0]!.reference], ['Prepaid', 190, 0.65, `${no}-${parcelId}`])
  assert.equal((await act('book', parcelId, { courierId: 1 })).tracking_no, 'AWB5000') // a second tap books nothing new
  assert.equal(courier.orders.length, 1)
  assert.equal((await act('label', parcelId)).url, 'https://example.test/label.pdf')
  assert.deepEqual((await see(no)).parcels, []) // not on its way yet
  assert.equal((await act('send', parcelId)).status, 'dispatched')
  assert.equal((await act('send', parcelId)).http, 409)
  const mail = shop.emails.filter((email) => email.subject === `Order ${no} is on its way`)
  assert.equal(mail.length, 1)
  assert.match(mail[0]!.text, /https:\/\/shiprocket\.co\/tracking\/AWB5000/)
  assert.equal((await send(courierMessage, scan('AWB5000', 17, 'Out For Delivery'))).result, 'noted')
  assert.equal((await see(no)).parcels[0]!.last_update, 'Out For Delivery')
  assert.equal((await send(courierMessage, scan('AWB5000', 7, 'Delivered', 'same time'))).result, 'delivered')
  assert.equal((await send(courierMessage, scan('AWB5000', 7, 'Delivered', 'same time'))).result, 'repeat')
  assert.equal((await see(no)).status, 'delivered')
})

test('cash on delivery: the courier collects the full amount and the order is paid when it arrives', async () => {
  const { no, id } = await order('cod', 2), parcelId = await pack(id)
  assert.deepEqual((await act('couriers', parcelId)).couriers.map((c) => c.id), [1]) // the other courier takes no cash
  const { tracking_no } = await act('book', parcelId, { courierId: 1 })
  const { body } = courier.orders.at(-1)!
  assert.deepEqual([body.payment_method, body.sub_total], ['COD', 335])
  assert.equal((await send(courierMessage, scan(tracking_no, 42, 'Picked Up'))).result, 'dispatched') // the courier was faster than our button
  assert.ok(shop.emails.some((email) => email.subject === `Order ${no} is on its way` && email.text.includes('₹335 ready in cash')))
  assert.equal((await see(no)).payment?.status, 'created')
  await send(courierMessage, scan(tracking_no, 7, 'Delivered'))
  assert.equal((await see(no)).payment?.status, 'paid')
})

test('courier messages need the right token, and test messages are accepted', async () => {
  assert.equal((await send(courierMessage, scan('AWB5000', 10, 'RTO', 'x', 'guess'))).http, 401)
  assert.equal((await send(courierMessage, scan('123456', 7, 'Delivered'))).http, 200)
  const { COURIER_WEBHOOK_TOKEN: _, ...off } = settings
  assert.equal((await send(courierMessage, scan('AWB5000', 7, 'x'), off)).http, 503)
})

test('only packing can use the courier, and customers cannot', async () => {
  const { id } = await order(), parcelId = await pack(id)
  for (const action of ['couriers', 'book', 'label', 'send']) assert.equal((await act(action, parcelId, { courierId: 1 }, mina.token)).http, 403)
  assert.equal((await act('couriers', parcelId, {}, 'made.up.token')).http, 401)
  assert.equal((await send(parcel, from(null, { action: 'book', parcelId }))).http, 401)
  assert.equal((await send(refund, from(staff.packing, { refundId: 1 }))).http, 403)
  assert.equal((await send(cancel, from(mina.token, { orderId: id, reason: 'x' }))).http, 403)
})

test('problems at the courier: nothing is booked twice, and it works by hand', async () => {
  const { no, id } = await order(), parcelId = await pack(id), count = courier.orders.length
  courier.state.wallet = false
  assert.match((await act('book', parcelId, { courierId: 1 })).message, /wallet has too little money/)
  courier.state.wallet = true
  courier.state.pass = 'pass-2' // the pass ended, so our server signs in again
  assert.ok((await act('book', parcelId, { courierId: 1 })).tracking_no)
  assert.equal(courier.orders.length, count + 1)
  const second = await order(), secondParcel = await pack(second.id)
  courier.state.down = true
  assert.equal((await act('couriers', secondParcel)).message, 'Shiprocket did not answer. Try again in a minute')
  courier.state.down = false
  const { SHIPROCKET_EMAIL: _, ...none } = settings
  assert.match((await act('couriers', secondParcel, {}, staff.packing, none)).message, /by hand/)
  assert.equal((await act('send', secondParcel, {}, staff.packing, none)).message, 'Enter who takes the parcel')
  assert.equal((await act('send', secondParcel, { courier: 'Local bus', trackingNo: '' }, staff.packing, none)).status, 'dispatched')
  assert.deepEqual((await see(second.no)).parcels.map((p) => [p.courier, p.tracking_no, p.can_track]), [['Local bus', null, false]])
  assert.equal((await see(no)).status, 'confirmed')
})

test('cancelling gives everything back, also at the courier, and the owner sends the refund once', async () => {
  const before = stock(), { no, id } = await order(), parcelId = await pack(id)
  await act('book', parcelId, { courierId: 1 })
  assert.equal((await send(cancel, from(packer.token, { orderNo: no }))).http, 409) // not their order
  const both = await Promise.all([1, 2].map(() => send(cancel, from(mina.token, { orderNo: no }))))
  assert.deepEqual(both.map((a) => a.status), ['cancelled', 'cancelled'])
  assert.equal(stock(), before)
  assert.equal(courier.orders.at(-1)!.cancelled, true)
  assert.equal((await act('send', parcelId)).http, 409)
  const { status, refunds } = await see(no)
  assert.deepEqual([status, refunds.map((r) => [r.amount_paise, r.status])], ['cancelled', [[19000, 'requested']]])
  const refundId = refunds[0]!.id, ask = () => send(refund, from(staff.owner, { refundId }))

  shop.state.refund = 'lost answer' // the money goes, but the answer never arrives
  assert.equal((await ask()).http, 502)
  shop.state.refund = 'pending'
  assert.equal((await ask()).status, 'approved')
  assert.equal(shop.refunds.length, 1)
  assert.match((await ask()).message, /already on its way/)
  const body = JSON.stringify({ event: 'refund.processed', payload: { refund: { entity: { id: shop.refunds[0]!.id } } } })
  await send(razorpayMessage, new Request('http://x', { method: 'POST', body, headers: { 'x-razorpay-signature': sign(secrets.webhook, body), 'x-razorpay-event-id': randomUUID() } }))
  assert.equal((await see(no)).refunds[0]!.status, 'sent')
})

test('a refund that Razorpay refuses can be tried again', async () => {
  const { no } = await order()
  await send(cancel, from(mina.token, { orderNo: no }))
  const refundId = (await see(no)).refunds[0]!.id, ask = () => send(refund, from(staff.owner, { refundId })), sent = shop.refunds.length
  shop.state.refund = 'refused'
  assert.match((await ask()).message, /enough balance/)
  shop.state.refund = 'processed'
  assert.equal((await ask()).status, 'sent')
  assert.equal(shop.refunds.length, sent + 1)
})

test('a photo of a problem is seen only by that customer and quality', async () => {
  const { no, id } = await order(), parcelId = await pack(id)
  await act('send', parcelId, { courier: 'By hand' })
  const mine = (await mina.db.auth.getUser()).data.user!.id, path = `${mine}/${randomUUID()}.webp`, photo = new Blob(['test'], { type: 'image/webp' })
  assert.equal((await mina.db.storage.from('problems').upload(path, photo, { contentType: 'image/webp' })).error, null)
  assert.ok((await packer.db.storage.from('problems').upload(`${mine}/${randomUUID()}.webp`, photo, { contentType: 'image/webp' })).error)
  const item = (await see(no)).items[0]!.id
  assert.equal((await mina.db.from('complaints').insert({ order_item_id: item, problem: 'leaking', photos: [path] })).error, null)
  assert.ok((await owner.db.storage.from('problems').createSignedUrls([path], 60)).data?.[0]?.signedUrl)
  assert.equal((await packer.db.storage.from('problems').createSignedUrls([path], 60)).data?.[0]?.signedUrl || null, null)
  assert.equal((await see(no)).items[0]!.complaint?.status, 'open')
})

test('closing an account waits for open orders, then removes the personal details', async () => {
  const leaver = await customer('leaver'), { no, id } = await order('cod', 1, leaver)
  assert.match((await send(closeAccount, from(leaver.token, {}))).message, /not finished/)
  assert.match((await send(closeAccount, from(staff.packing, {}))).message, /staff account/)
  await send(cancel, from(leaver.token, { orderNo: no }))
  assert.equal((await send(closeAccount, from(leaver.token, {}))).status, 'closed')
  assert.equal(sql(`select count(*) from auth.users where email = '${leaver.email}'`), '0')
  assert.equal(sql(`select coalesce(c.email, '') || '/' || coalesce(c.name, '') || '/' || (select count(*) from public.addresses where customer_id = c.id) from public.customers c join public.orders o on o.customer_id = c.id where o.id = ${id}`), '//0')
  assert.equal((await send(closeAccount, from(leaver.token, {}))).http, 401)
})
