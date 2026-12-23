// The customer's side of paying: asks our server, and opens Razorpay's own payment window.
import { orderPage } from './order.ts'
import type { Pay } from './server.ts'
import { db } from './supabase.ts'

export type OrderAnswer = { order_no: string; status: string; pay?: Pay }
type Paid = { razorpay_payment_id: string; razorpay_signature: string }
declare global { interface Window { Razorpay?: new (options: object) => { open: () => void } } }

export async function ask(path: '/api/checkout' | '/api/payment', body: object): Promise<OrderAnswer> {
  const { data: { session } } = await db.auth.getSession()
  const answer = await fetch(path, { method: 'POST', headers: { authorization: `Bearer ${session?.access_token}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const data = await answer.json().catch(() => ({ code: 'P0001', message: 'Something went wrong. Try again in a minute' }))
  if (!answer.ok) throw data
  return data
}

const loadRazorpay = () => window.Razorpay ? Promise.resolve() : new Promise<void>((resolve, reject) => {
  const script = document.createElement('script')
  script.src = 'https://checkout.razorpay.com/v1/checkout.js'
  script.onload = () => resolve()
  script.onerror = () => { script.remove(); reject({ code: 'P0001', message: 'The payment window could not open. Check your connection and try again' }) }
  document.head.append(script)
})

// Opens the payment window, then always continues on the order page. That page asks our server what really happened.
export async function pay(orderNo: string, { key, order_id, amount, name, phone, email }: Pay) {
  await loadRazorpay()
  const paid = await new Promise<Paid | null>((resolve) => new window.Razorpay!({
    key, order_id, amount, currency: 'INR', name: 'Honest Harvest', description: `Order ${orderNo}`,
    prefill: { name, contact: phone, ...(email && { email }) }, theme: { color: '#1f4d36' },
    modal: { confirm_close: true, ondismiss: () => resolve(null) }, handler: resolve,
  }).open())
  if (paid) await ask('/api/payment', { orderNo, paymentId: paid.razorpay_payment_id, signature: paid.razorpay_signature }).catch(() => {})
  location.assign(orderPage(orderNo))
}
