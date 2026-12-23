// A small copy of Razorpay and Resend for tests. No real money, no real emails.
import { createHmac, randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

type Payment = { id: string; order_id: string; amount: number; currency: 'INR'; status: 'authorized' | 'captured' | 'failed' }
export const secrets = { key: 'test-key-secret', webhook: 'test-webhook-secret' }
export const sign = (secret: string, message: string) => createHmac('sha256', secret).update(message).digest('hex')

export async function fakeRazorpay(port = 0) {
  const orders: { id: string; amount: number; receipt: string }[] = [], payments: Payment[] = []
  const emails: { to: string[]; subject: string; text: string; key: string }[] = [], refunds: { id: string; payment: string; amount: number; key: string; notes: object }[] = []
  const state = { down: false, emailDown: false, refund: 'processed' as 'processed' | 'pending' | 'refused' | 'lost answer' }
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const part of request) body += part
    const send = (status: number, data: object) => void response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data))
    const [, first, id, action] = request.url!.split('/')
    if (first === 'emails') {
      if (state.emailDown) return send(500, {})
      const key = String(request.headers['idempotency-key'])
      if (!emails.some((email) => email.key === key)) emails.push({ ...JSON.parse(body), key })
      return send(200, { id: randomUUID() })
    }
    if (state.down) return send(503, {})
    if (request.headers.authorization !== `Basic ${btoa(`rzp_test_1:${secrets.key}`)}`) return send(401, {})
    if (first === 'orders' && request.method === 'POST') {
      const order = { ...JSON.parse(body), id: `order_${randomUUID().slice(0, 14)}` }
      orders.push(order)
      return send(200, order)
    }
    if (first === 'payments' && action === 'refund') {
      const key = String(request.headers['x-refund-idempotency']), { amount, notes } = JSON.parse(body)
      if (state.refund === 'refused') return send(400, { error: { code: 'BAD_REQUEST_ERROR', description: 'Your account does not have enough balance' } })
      let made = refunds.find((refund) => refund.key === key) // the same key never sends the money again
      if (!made) refunds.push(made = { id: `rfnd_${randomUUID().slice(0, 14)}`, payment: id!, amount, key, notes })
      return state.refund === 'lost answer' ? void response.destroy() : send(200, { id: made.id, status: state.refund })
    }
    if (first === 'orders') return send(200, { items: payments.filter((payment) => payment.order_id === id) })
    return send(404, {})
  })
  await new Promise<void>((ready) => server.listen(port, '127.0.0.1', ready))
  const address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    orders, payments, emails, refunds, state,
    keys: { RAZORPAY_KEY_ID: 'rzp_test_1', RAZORPAY_KEY_SECRET: secrets.key, RAZORPAY_WEBHOOK_SECRET: secrets.webhook, RESEND_API_KEY: 'test', EMAIL_FROM: 'Test <test@example.test>', RAZORPAY_API: address, RESEND_API: address },
    // What happens when the customer finishes in the payment window.
    pay(orderId: string, status: Payment['status'] = 'captured', amount = orders.find((order) => order.id === orderId)!.amount) {
      const payment: Payment = { id: `pay_${randomUUID().slice(0, 14)}`, order_id: orderId, amount, currency: 'INR', status }
      payments.push(payment)
      return payment
    },
    stop: () => server.close(),
  }
}
export const message = (payment: Payment, event = `payment.${payment.status}`, id: string = randomUUID(), secret = secrets.webhook) => {
  const body = JSON.stringify({ event, payload: { payment: { entity: payment } } })
  return new Request('http://127.0.0.1/api/razorpay-webhook', { method: 'POST', body, headers: { 'x-razorpay-signature': sign(secret, body), 'x-razorpay-event-id': id } })
}
