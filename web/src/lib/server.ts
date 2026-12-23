// Everything that needs a secret key for placing and paying orders. src/lib/fulfilment.ts has what happens after that. src/pages/api only passes requests on.
// A missing key switches off only the part that needs it.
import { orderEmail, type OrderDetails } from './order.ts'

export type Keys = {
  SUPABASE_SECRET_KEY?: string; RAZORPAY_KEY_ID?: string; RAZORPAY_KEY_SECRET?: string; RAZORPAY_WEBHOOK_SECRET?: string
  RESEND_API_KEY?: string; EMAIL_FROM?: string; SHIPROCKET_EMAIL?: string; SHIPROCKET_PASSWORD?: string; COURIER_WEBHOOK_TOKEN?: string
  RAZORPAY_API?: string; RESEND_API?: string; SHIPROCKET_API?: string // only tests set these
}
export type Settings = Keys & { SUPABASE_URL: string; SUPABASE_PUBLISHABLE_KEY: string }
export type Later = (work: Promise<unknown>) => void // finishes after the answer is sent
export type Pay = { key: string; order_id: string; amount: number; name: string; phone: string; email: string | null }
type PlacedOrder = {
  id: number; order_no: string; status: string; payment_method: string; total_paise: number; razorpay_order_id: string | null
  name: string; phone: string; email: string | null
}
type RazorpayPayment = { id: string; status: 'created' | 'authorized' | 'captured' | 'refunded' | 'failed'; amount: number }

// A refusal that the person may read. Anything else is logged and answered with a general sentence.
export class Refused extends Error {
  status: number
  constructor(message: string, status: number) { super(message); this.status = status }
}
const reply = (body: object, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } })
export async function answer(work: () => Promise<object>): Promise<Response> {
  try {
    return reply(await work())
  } catch (error) {
    if (error instanceof Refused) return reply({ code: 'P0001', message: error.message }, error.status)
    console.error(error instanceof Error ? error.message : 'Unknown error')
    return reply({ code: 'P0001', message: 'Something went wrong. Try again in a minute' }, 500)
  }
}
export const bodyOf = async (request: Request) => (await request.json().catch(() => { throw new Refused('The request was empty', 400) })) as Record<string, unknown>

// Supabase ---------------------------------------------------------------------

// With "login" the database sees that person, so their role is checked there. Without it our server asks with its own key.
export async function supabase<T>(s: Settings, path: string, method = 'GET', body?: object, login?: string): Promise<T> {
  if (!s.SUPABASE_SECRET_KEY) throw new Refused('We are not taking orders yet', 503)
  const who = login === undefined ? { apikey: s.SUPABASE_SECRET_KEY } : { apikey: s.SUPABASE_PUBLISHABLE_KEY, authorization: login }
  const result = await fetch(s.SUPABASE_URL + path, {
    method, headers: { ...who, 'content-type': 'application/json', prefer: 'return=representation' }, ...(body && { body: JSON.stringify(body) }),
  })
  const text = await result.text()
  const data = text ? JSON.parse(text) : null
  if (result.ok) return data
  if (['P0001', 'PT409'].includes(data?.code)) throw new Refused(data.message, 409) // written by our own database rules
  if (/^22/.test(data?.code)) throw new Refused('Something in this request is not right. Open the cart and try again', 400)
  if (data?.code === '42501') throw new Refused('Your role does not allow this', 403)
  if (login !== undefined && result.status === 401) throw new Refused('You have been signed out. Sign in again', 401)
  throw new Error(`Supabase ${result.status} ${data?.code ?? ''} ${data?.message ?? ''}`)
}
export const call = <T>(s: Settings, name: string, values: object, login?: string) => supabase<T>(s, `/rest/v1/rpc/${name}`, 'POST', values, login)

// Asks Supabase who is signed in. The browser's own word is never used.
export async function userOf(s: Settings, request: Request): Promise<string> {
  const authorization = request.headers.get('authorization')
  const result = authorization && await fetch(`${s.SUPABASE_URL}/auth/v1/user`, { headers: { apikey: s.SUPABASE_PUBLISHABLE_KEY, authorization } })
  const user = result && result.ok && (await result.json() as { id?: string })
  if (!user || !user.id) throw new Refused('You have been signed out. Sign in again', 401)
  return user.id
}

// Razorpay ---------------------------------------------------------------------

export async function razorpay<T>(s: Settings, path: string, body?: object, headers = {}): Promise<T> {
  const result = await fetch(`${s.RAZORPAY_API ?? 'https://api.razorpay.com/v1'}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Basic ${btoa(`${s.RAZORPAY_KEY_ID}:${s.RAZORPAY_KEY_SECRET}`)}`, 'content-type': 'application/json', ...headers },
    ...(body && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  if (result?.ok) return await result.json()
  console.error(`Razorpay ${path} ${result?.status ?? 'did not answer'}`)
  const reason = result?.status === 400 && (await result.json().catch(() => null))?.error?.description
  if (reason) throw new Refused(`Razorpay said: ${reason}`, 422)
  throw new Refused('The payment service did not answer. Try again in a minute', 502)
}

// Compares in constant time, so that nobody can guess a signature bit by bit.
export async function isSigned(secret: string, message: string | Uint8Array<ArrayBuffer>, signature: unknown): Promise<boolean> {
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/.test(signature)) return false
  const encode = (text: string) => new TextEncoder().encode(text)
  const key = await crypto.subtle.importKey('raw', encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const bytes = Uint8Array.from(signature.match(/../g)!, (pair) => parseInt(pair, 16))
  return crypto.subtle.verify('HMAC', key, bytes, typeof message === 'string' ? encode(message) : message)
}

// What the browser needs to open the payment window. A second try uses the same Razorpay order, which can be paid only once.
async function toPay(s: Settings, order: PlacedOrder): Promise<Pay> {
  const saved = order.razorpay_order_id ?? await call<string>(s, 'save_razorpay_order', {
    p_order_id: order.id,
    p_razorpay_order_id: (await razorpay<{ id: string }>(s, '/orders', {
      amount: order.total_paise, currency: 'INR', receipt: order.order_no,
      // Money is taken by itself. If the bank answers later than 12 minutes, Razorpay gives the money back.
      payment: { capture: 'automatic', capture_options: { automatic_expiry_period: 12, manual_expiry_period: 7200, refund_speed: 'normal' } },
    })).id,
  })
  return { key: s.RAZORPAY_KEY_ID!, order_id: saved, amount: order.total_paise, name: order.name, phone: order.phone, email: order.email }
}

// Routes -----------------------------------------------------------------------

export const canPayOnline = (s: Keys) => Boolean(s.RAZORPAY_KEY_ID && s.RAZORPAY_KEY_SECRET)

// The browser sends pack numbers, quantities and the total it showed. The database works out every amount again.
export async function checkout(request: Request, s: Settings, later: Later) {
  const userId = await userOf(s, request)
  const wanted = await bodyOf(request)
  if (wanted.method !== 'cod' && !canPayOnline(s)) throw new Refused('Online payment is not ready yet', 503)
  const order = await call<PlacedOrder>(s, 'place_order', {
    p_user_id: userId, p_request_id: wanted.requestId, p_items: wanted.items, p_address_id: wanted.addressId, p_coupon: wanted.coupon,
    p_method: wanted.method, p_total_paise: wanted.total,
  })
  if (order.status === 'expired') throw new Refused('This order was closed because it was not paid in time. Try again', 409)
  if (order.status === 'confirmed') later(sendOrderEmail(s, order.id, new URL(request.url).origin))
  return { order_no: order.order_no, status: order.status, ...(order.status === 'awaiting_payment' && { pay: await toPay(s, order) }) }
}

// Asks Razorpay what happened. Used after paying, after a lost connection, and when a customer opens an unpaid order.
export async function checkPayment(request: Request, s: Settings, later: Later) {
  const userId = await userOf(s, request)
  const { orderNo, paymentId, signature } = await bodyOf(request)
  const order = await call<PlacedOrder | null>(s, 'order_to_pay', { p_user_id: userId, p_order_no: orderNo })
  if (!order) throw new Refused('This order was not found', 404)
  const state = (status: string, pay?: Pay) => ({ order_no: order.order_no, status, ...(pay && { pay }) })
  if (!['awaiting_payment', 'expired'].includes(order.status) || !canPayOnline(s)) return state(order.status)
  const reference = order.razorpay_order_id
  if (signature !== undefined && !(reference && await isSigned(s.RAZORPAY_KEY_SECRET!, `${reference}|${paymentId}`, signature))) {
    throw new Refused('This payment could not be verified', 400)
  }
  const payments = reference ? (await razorpay<{ items: RazorpayPayment[] }>(s, `/orders/${reference}/payments`)).items : []
  const paid = payments.find(({ status }) => status === 'captured')
  if (paid) {
    const result = await call<string>(s, 'confirm_payment', { p_razorpay_order_id: reference, p_razorpay_payment_id: paid.id, p_amount_paise: paid.amount })
    if (result === 'paid') later(sendOrderEmail(s, order.id, new URL(request.url).origin))
    return state(result === 'paid' ? 'confirmed' : result)
  }
  // "authorized" means that the bank has said yes and the money is on its way, so nobody may be asked to pay again.
  if (payments.some(({ status }) => status === 'authorized')) return state('bank_is_working')
  return order.status === 'awaiting_payment' ? state(order.status, await toPay(s, order)) : state(order.status)
}

// Razorpay's own message is the final word. It is sent again for 24 hours until we answer 200.
export async function razorpayMessage(request: Request, s: Settings, later: Later) {
  if (!s.RAZORPAY_WEBHOOK_SECRET) throw new Refused('Payment messages are not switched on yet', 503)
  const raw = new Uint8Array(await request.arrayBuffer())
  if (!await isSigned(s.RAZORPAY_WEBHOOK_SECRET, raw, request.headers.get('x-razorpay-signature'))) throw new Refused('The signature is wrong', 400)
  const id = request.headers.get('x-razorpay-event-id')
  if (!id) throw new Refused('The message has no number', 400)
  const event: unknown = JSON.parse(new TextDecoder().decode(raw))
  const { result, order_id } = await call<{ result: string; order_id: number | null }>(s, 'razorpay_event', { p_event_id: id, p_event: event })
  if (result === 'paid' && order_id) later(sendOrderEmail(s, order_id, new URL(request.url).origin))
  return { result }
}

// Email ------------------------------------------------------------------------

// Tries twice. The key makes sure that a second try does not send a second email.
export async function sendEmail(s: Settings, to: string, replyTo: string | null | undefined, key: string, email: { subject: string; text: string; html: string }) {
  const send = () => fetch(`${s.RESEND_API ?? 'https://api.resend.com'}/emails`, {
    method: 'POST',
    headers: { authorization: `Bearer ${s.RESEND_API_KEY}`, 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify({ from: s.EMAIL_FROM, to: [to], ...(replyTo && { reply_to: replyTo }), ...email }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  const sent = Boolean((await send())?.ok || (await send())?.ok)
  if (!sent) console.error(`The email ${key} was not sent`)
  return sent
}

// The database gives each order's email out once. If sending fails twice, the turn is given back for the next payment message.
export async function sendOrderEmail(s: Settings, orderId: number, site: string) {
  if (!s.RESEND_API_KEY || !s.EMAIL_FROM) return
  try {
    const order = await call<OrderDetails | null>(s, 'take_order_email', { p_order_id: orderId })
    if (!order?.email) return
    if (await sendEmail(s, order.email, order.support_email, `order-confirmation/${orderId}`, orderEmail(order, site))) return
    await supabase(s, `/rest/v1/orders?id=eq.${orderId}`, 'PATCH', { email_sent_at: null })
  } catch (error) {
    console.error(`Order email ${orderId}: ${error instanceof Error ? error.message : 'failed'}`)
  }
}
