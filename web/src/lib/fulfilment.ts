// What our server does after an order: courier, "on its way" email, cancelling, refunds and closing an account.
import { parcelEmail, type ParcelNews } from './order.ts'
import { bodyOf, call, type Later, razorpay, Refused, sendEmail, type Settings, supabase, userOf } from './server.ts'

// The staff member's own login. The database checks their role and two-step login.
const loginOf = (request: Request) => {
  const login = request.headers.get('authorization')
  if (!login?.startsWith('Bearer ')) throw new Refused('You have been signed out. Sign in again', 401)
  return login
}

// Shiprocket -------------------------------------------------------------------

type Booking = {
  id: number; status: string; weight_g: number; length: number; breadth: number; height: number; courier_order_id: number | null; courier_shipment_id: number | null; tracking_no: string | null
  order_no: string; ordered_on: string; cod: boolean; value_paise: number; pickup_name: string; pickup_pincode: string | null
  name: string; phone: string; line1: string; line2: string | null; city: string; state: string; pincode: string; email: string | null
  items: { name: string; sku: string; units: number; price_paise: number; gst: number; hsn: string }[]
}
export type Courier = { id: number; name: string; rate_paise: number; days: string }
type Said = { message?: string; errors?: Record<string, string[]>; error?: string }

let pass: string | undefined // our shop's own pass to Shiprocket. It works for ten days
const shiprocketAddress = (s: Settings) => s.SHIPROCKET_API ?? 'https://apiv2.shiprocket.in/v1/external'
async function shiprocket<T>(s: Settings, path: string, body?: object, again = true): Promise<T> {
  if (!s.SHIPROCKET_EMAIL || !s.SHIPROCKET_PASSWORD) throw new Refused('Shiprocket is not connected yet. Enter the courier by hand', 503)
  const ask = (to: string, what?: object) => fetch(shiprocketAddress(s) + to, {
    method: what ? 'POST' : 'GET', headers: { 'content-type': 'application/json', ...(pass && { authorization: `Bearer ${pass}` }) },
    ...(what && { body: JSON.stringify(what) }), signal: AbortSignal.timeout(15_000),
  }).catch(() => null)
  if (!pass) {
    const signedIn = await ask('/auth/login', { email: s.SHIPROCKET_EMAIL, password: s.SHIPROCKET_PASSWORD })
    pass = signedIn?.ok ? (await signedIn.json() as { token: string }).token : undefined
    if (!pass) throw new Refused('Shiprocket did not let us sign in. Check its email and password in Cloudflare', 502)
  }
  const result = await ask(path, body)
  if (result?.status === 401 && again) {
    pass = undefined
    return shiprocket(s, path, body, false)
  }
  const data = await result?.json().catch(() => null) as (T & Said) | null | undefined
  if (result?.ok && data) return data
  console.error(`Shiprocket ${path.split('?')[0]} ${result?.status ?? 'did not answer'}`)
  const reason = [data?.message, ...Object.values(data?.errors ?? {}).flat()].filter(Boolean).join(' ')
  throw new Refused(reason ? `Shiprocket said: ${reason}` : 'Shiprocket did not answer. Try again in a minute', 502)
}

async function couriersFor(s: Settings, parcel: Booking): Promise<Courier[]> {
  if (!parcel.pickup_pincode) throw new Refused('The owner must enter our pickup pincode in Settings first', 409)
  const { data } = await shiprocket<{ data?: { available_courier_companies?: { courier_company_id: number; courier_name: string; rate: number; estimated_delivery_days: string; cod: number; blocked: number }[] } }>(
    s, `/courier/serviceability/?${new URLSearchParams({
      pickup_postcode: parcel.pickup_pincode, delivery_postcode: parcel.pincode, weight: String(parcel.weight_g / 1000), cod: parcel.cod ? '1' : '0', is_return: '0',
      length: String(parcel.length), breadth: String(parcel.breadth), height: String(parcel.height), declared_value: String(Math.ceil(parcel.value_paise / 100)),
    })}`)
  return (data?.available_courier_companies ?? []).filter((c) => !c.blocked && (!parcel.cod || c.cod))
    .map((c) => ({ id: c.courier_company_id, name: c.courier_name, rate_paise: Math.round(Number(c.rate) * 100), days: String(c.estimated_delivery_days) }))
    .sort((a, b) => a.rate_paise - b.rate_paise)
}

const cancelBooking = (s: Settings, ids: number[]) => shiprocket(s, '/orders/cancel', { ids }).catch(() =>
  supabase(s, `/rest/v1/shipments?courier_order_id=in.(${ids.join()})`, 'PATCH', { last_update: 'Cancel this parcel in Shiprocket too' }))

// Three steps at Shiprocket. What is done is saved after each step, so trying again continues from there.
async function book(s: Settings, parcel: Booking, courierId: unknown) {
  if (parcel.tracking_no) return { tracking_no: parcel.tracking_no }
  const courier = (await couriersFor(s, parcel)).find(({ id }) => id === courierId)
  if (!courier) throw new Refused('This courier cannot take the parcel any more. Choose again', 409)
  let bookingId: number | undefined, shipmentId = parcel.courier_shipment_id
  const save = async (values: object) => {
    const saved = await supabase<{ id: number; courier_order_id: number }[]>(s, `/rest/v1/shipments?id=eq.${parcel.id}&status=eq.preparing&select=id`, 'PATCH', values)
    if (saved.length) return
    if (bookingId) await cancelBooking(s, [bookingId])
    throw new Refused('This order was cancelled a moment ago. Do not send it', 409)
  }
  if (!shipmentId) {
    const made = await shiprocket<{ order_id: number; shipment_id: number }>(s, '/orders/create/adhoc', {
      order_id: `${parcel.order_no}-${parcel.id}`, order_date: parcel.ordered_on, pickup_location: parcel.pickup_name, payment_method: parcel.cod ? 'COD' : 'Prepaid',
      sub_total: parcel.value_paise / 100, // everything the customer pays for this parcel, with delivery and discount, because this is the cash that is collected
      shipping_is_billing: true, billing_customer_name: parcel.name, billing_last_name: '', billing_address: [parcel.line1, parcel.line2].filter(Boolean).join(', '),
      billing_city: parcel.city, billing_state: parcel.state, billing_country: 'India', billing_pincode: parcel.pincode, billing_phone: parcel.phone.replace(/\D/g, '').slice(-10), billing_email: parcel.email ?? '',
      order_items: parcel.items.map(({ name, sku, units, price_paise, gst, hsn }) => ({ name, sku, units, selling_price: price_paise / 100, tax: gst, hsn })),
      length: parcel.length, breadth: parcel.breadth, height: parcel.height, weight: parcel.weight_g / 1000,
    })
    bookingId = made.order_id
    shipmentId = made.shipment_id
    await save({ courier_order_id: bookingId, courier_shipment_id: shipmentId })
  }
  const given = await shiprocket<Said & { awb_assign_status?: number; status_code?: number; response?: { data?: { awb_code?: string; courier_name?: string; awb_assign_error?: string } } }>(
    s, '/courier/assign/awb', { shipment_id: shipmentId, courier_id: courier.id, is_return: 0 })
  const { awb_code: trackingNo, courier_name: name, awb_assign_error: problem } = given.response?.data ?? {}
  if (given.awb_assign_status !== 1 || !trackingNo) {
    throw new Refused(given.status_code === 350 ? 'The Shiprocket wallet has too little money. Add money there and try again' : `Shiprocket said: ${problem ?? given.message ?? given.error ?? 'no tracking number'}`, 502)
  }
  await save({ tracking_no: String(trackingNo), courier: name ?? courier.name, rate_paise: courier.rate_paise })
  const pickup = await shiprocket(s, '/courier/generate/pickup', { shipment_id: [shipmentId] }).then(() => true, () => false)
  return { tracking_no: String(trackingNo), pickup }
}

async function sendParcelEmail(s: Settings, parcelId: number, site: string) {
  if (!s.RESEND_API_KEY || !s.EMAIL_FROM) return
  try {
    const parcel = await call<ParcelNews | null>(s, 'take_parcel_email', { p_parcel_id: parcelId })
    if (parcel?.email) await sendEmail(s, parcel.email, parcel.support_email, `parcel-sent/${parcelId}`, parcelEmail(parcel, site))
  } catch (error) {
    console.error(`Parcel email ${parcelId}: ${error instanceof Error ? error.message : 'failed'}`)
  }
}

// Routes -----------------------------------------------------------------------

// One packed parcel: compare couriers, book one, get the label, hand it over, or unpack it again.
export async function parcel(request: Request, s: Settings, later: Later) {
  const login = loginOf(request)
  const { action, parcelId, courierId, courier, trackingNo } = await bodyOf(request)
  const packed = await call<Booking | null>(s, 'parcel_to_book', { p_parcel_id: parcelId }, login)
  if (packed?.status !== 'preparing') throw new Refused('This parcel is not waiting to be sent', 409)
  if (action === 'couriers') return { couriers: await couriersFor(s, packed) }
  if (action === 'book') return book(s, packed, courierId)
  if (action === 'label') {
    const label = await shiprocket<{ label_url?: string }>(s, '/courier/generate/label', { shipment_id: [packed.courier_shipment_id] })
    if (!label.label_url) throw new Refused('Shiprocket has no label yet. Try again in a minute', 502)
    return { url: label.label_url }
  }
  if (action === 'unpack') {
    await supabase(s, `/rest/v1/shipments?id=eq.${packed.id}&select=id`, 'PATCH', { status: 'cancelled' }, login)
    if (packed.courier_order_id) later(cancelBooking(s, [packed.courier_order_id]))
    return { status: 'cancelled' }
  }
  if (action !== 'send') throw new Refused('Unknown action', 400)
  if (!packed.tracking_no && !(typeof courier === 'string' && courier.trim())) throw new Refused('Enter who takes the parcel', 400)
  await supabase(s, `/rest/v1/shipments?id=eq.${packed.id}&select=id`, 'PATCH',
    { status: 'dispatched', ...(!packed.tracking_no && { courier: String(courier).trim(), tracking_no: String(trackingNo ?? '').trim() || null }) }, login)
  later(sendParcelEmail(s, packed.id, new URL(request.url).origin))
  return { status: 'dispatched' }
}

const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))
const isSame = async (a: string, b: string) => { // compares the digests, so the time it takes says nothing about the token
  const [x, y] = await Promise.all([digest(a), digest(b)])
  return x.every((byte, index) => byte === y[index])
}
// Shiprocket sends each message once and accepts only the answer 200, also for a parcel that we do not know.
export async function courierMessage(request: Request, s: Settings, later: Later) {
  if (!s.COURIER_WEBHOOK_TOKEN) throw new Refused('Courier messages are not switched on yet', 503)
  if (!await isSame(request.headers.get('x-api-key') ?? '', s.COURIER_WEBHOOK_TOKEN)) throw new Refused('The token is wrong', 401)
  const { awb, shipment_status, shipment_status_id, current_status, current_timestamp } = await bodyOf(request)
  if (!awb) return { result: 'ignored' }
  const text = String(shipment_status ?? current_status ?? '').slice(0, 100), statusId = Number(shipment_status_id) || null
  const { result, parcel_id } = await call<{ result: string; parcel_id?: number }>(s, 'courier_event', {
    p_event_id: `${awb}/${current_timestamp}/${statusId ?? text}`, p_awb: String(awb), p_status_id: statusId, p_text: text, p_event: { awb, text, statusId, current_timestamp }, // no addresses
  })
  if (result === 'dispatched' && parcel_id) later(sendParcelEmail(s, parcel_id, new URL(request.url).origin))
  return { result }
}

// A customer cancels their own order. Staff give an order number and a reason.
export async function cancel(request: Request, s: Settings, later: Later) {
  const { orderNo, orderId, reason } = await bodyOf(request)
  const booked = orderId === undefined
    ? await call<number[]>(s, 'cancel_my_order', { p_user_id: await userOf(s, request), p_order_no: orderNo })
    : await call<number[]>(s, 'staff_cancel_order', { p_order_id: orderId, p_reason: reason }, loginOf(request))
  if (booked.length) later(cancelBooking(s, booked))
  return { status: 'cancelled' }
}

// The same key is used until Razorpay clearly says yes or no, so a lost connection never sends the money twice.
export async function refund(request: Request, s: Settings) {
  const { refundId } = await bodyOf(request)
  const { id, razorpay_payment_id, amount, key } = await call<{ id: number; razorpay_payment_id: string; amount: number; key: string }>(s, 'begin_refund', { p_refund_id: refundId }, loginOf(request))
  const save = (reference: string | null, result: string) => call<string>(s, 'save_refund', { p_refund_id: id, p_reference: reference, p_result: result })
  try {
    const sent = await razorpay<{ id: string; status: string }>(s, `/payments/${razorpay_payment_id}/refund`, { amount, notes: { refund_id: String(id) } }, { 'x-refund-idempotency': key })
    return { status: await save(sent.id, sent.status) }
  } catch (error) {
    if (error instanceof Refused && error.status === 422) await save(null, 'failed')
    throw error
  }
}

// The database removes the personal details. Orders and invoices stay, because the law asks for them.
export async function closeAccount(request: Request, s: Settings) {
  const userId = await userOf(s, request)
  const [open, roles] = await Promise.all([
    supabase<unknown[]>(s, `/rest/v1/orders?select=id,customers!inner(user_id)&customers.user_id=eq.${userId}&status=in.(awaiting_payment,confirmed,shipped)&limit=1`),
    supabase<unknown[]>(s, `/rest/v1/admin_roles?select=id&user_id=eq.${userId}&limit=1`),
  ])
  if (open.length) throw new Refused('You have an order that is not finished. Close your account after it arrives, or cancel it first', 409)
  if (roles.length) throw new Refused('This is a staff account. Ask the owner to remove it first', 409)
  await supabase(s, `/auth/v1/admin/users/${userId}`, 'DELETE')
  return { status: 'closed' }
}
