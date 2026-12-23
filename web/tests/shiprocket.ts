// A small copy of Shiprocket for tests, as strict as the real one about what must be sent. No real courier, no real money.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

type Order = { order_id: number; shipment_id: number; reference: string; body: Record<string, unknown>; awb?: string; pickup?: boolean; cancelled?: boolean }
const needed = ['order_id', 'order_date', 'pickup_location', 'payment_method', 'sub_total', 'billing_customer_name', 'billing_address', 'billing_city', 'billing_state', 'billing_country', 'billing_pincode', 'billing_phone', 'order_items', 'length', 'breadth', 'height', 'weight']

export async function fakeShiprocket(port = 0) {
  const orders: Order[] = [], state = { down: false, wallet: true, pass: 'pass-1', signIns: 0, rate: 62.5 }
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const part of request) raw += part
    const send = (status: number, data: object) => void response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data))
    const { pathname, searchParams } = new URL(request.url!, 'http://x'), body = raw ? JSON.parse(raw) : {}
    if (state.down) return send(503, {})
    if (pathname === '/auth/login') {
      state.signIns++
      return body.email === 'api@example.test' && body.password === 'test-password' ? send(200, { token: state.pass }) : send(403, { message: 'Invalid email and password combination' })
    }
    if (request.headers.authorization !== `Bearer ${state.pass}`) return send(401, { message: 'Token has expired' })
    const byShipment = orders.find((order) => order.shipment_id === (body.shipment_id?.[0] ?? body.shipment_id))
    switch (pathname) {
      case '/courier/serviceability/': return send(200, { data: { available_courier_companies: [
        { courier_company_id: 1, courier_name: 'Test Express', rate: state.rate + 30, estimated_delivery_days: '2', cod: 1, blocked: 0 },
        { courier_company_id: 2, courier_name: 'Test Slow', rate: state.rate, estimated_delivery_days: '5', cod: 0, blocked: 0 },
        { courier_company_id: 3, courier_name: 'Test Blocked', rate: 10, estimated_delivery_days: '1', cod: 1, blocked: 1 },
      ].filter(({ cod }) => cod || searchParams.get('cod') === '0') } })
      case '/orders/create/adhoc': {
        const missing = needed.filter((name) => [undefined, '', null].includes(body[name]))
        if (missing.length || !/^\d{10}$/.test(body.billing_phone) || !/^[A-Za-z0-9-]{1,50}$/.test(body.order_id)) return send(422, { message: 'Oops! Invalid Data.', errors: Object.fromEntries(missing.map((name) => [name, [`The ${name} field is required.`]])) })
        let order = orders.find(({ reference }) => reference === body.order_id)
        if (!order) orders.push(order = { order_id: 1000 + orders.length, shipment_id: 5000 + orders.length, reference: body.order_id, body })
        return send(200, { order_id: order.order_id, shipment_id: order.shipment_id, status: 'NEW', awb_code: '' })
      }
      case '/courier/assign/awb':
        if (!state.wallet) return send(200, { status_code: 350, message: 'Please recharge your ShipRocket wallet.' })
        if (!byShipment || byShipment.cancelled) return send(200, { awb_assign_status: 0, response: { data: { awb_assign_error: 'Shipment not found' } } })
        byShipment.awb = `AWB${byShipment.shipment_id}`
        return send(200, { awb_assign_status: 1, response: { data: { awb_code: byShipment.awb, courier_name: 'Test Express' } } })
      case '/courier/generate/pickup': byShipment!.pickup = true; return send(200, { pickup_status: 1 })
      case '/courier/generate/label': return send(200, { label_created: 1, label_url: 'https://example.test/label.pdf' })
      case '/orders/cancel': orders.filter(({ order_id }) => body.ids.includes(order_id)).forEach((order) => { order.cancelled = true }); return send(200, { message: 'Order cancelled successfully.' })
      default: return send(404, {})
    }
  })
  await new Promise<void>((ready) => server.listen(port, '127.0.0.1', ready))
  return {
    orders, state, stop: () => server.close(),
    keys: { SHIPROCKET_EMAIL: 'api@example.test', SHIPROCKET_PASSWORD: 'test-password', COURIER_WEBHOOK_TOKEN: 'test-courier-token', SHIPROCKET_API: `http://127.0.0.1:${(server.address() as AddressInfo).port}` },
  }
}
export const scan = (awb: string, id: number, text: string, time = new Date().toISOString(), token = 'test-courier-token') => new Request('http://127.0.0.1/api/courier-update', {
  method: 'POST', headers: { 'x-api-key': token }, body: JSON.stringify({ awb, shipment_status: text, shipment_status_id: id, current_timestamp: time, scans: [] }),
})
