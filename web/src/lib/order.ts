// One order: its details, its email and the tax on its invoice. No secrets here, so the browser and the server share it.
import { showDate, showRupees } from './units.ts'

export type OrderItem = {
  id: number; pack: number; name: string; slug: string; label: string; quantity: number; hsn_code: string; gst_percent: number
  unit_price_paise: number; line_paise: number; made_to_order: boolean
  batches: { id: number; batch_no: string; expires_on: string; packs: number }[]; parcel: number | null
  complaint: { status: 'open' | 'approved' | 'declined'; reason: string | null } | null
}
export type Parcel = {
  id: number; status: 'dispatched' | 'delivered' | 'refused' | 'returned' | 'lost'; courier: string | null; tracking_no: string | null; can_track: boolean
  expected_on: string | null; last_update: string | null; last_update_at: string | null; delivered_at: string | null
}
export type OrderDetails = {
  id: number; order_no: string; status: 'awaiting_payment' | 'confirmed' | 'shipped' | 'delivered' | 'expired' | 'cancelled'
  payment_method: 'razorpay' | 'cod' | 'cash' | 'upi'; hold_expires_at: string; created_at: string; expected_on: string | null
  ship_name: string; ship_phone: string; ship_line1: string; ship_line2: string | null; ship_city: string; ship_state: string; ship_pincode: string
  items_paise: number; discount_paise: number; delivery_paise: number; total_paise: number; coupon: string | null
  invoice_no: string | null; invoiced_on: string | null; items: OrderItem[]; parcels: Parcel[]
  refunds: { id: number; amount_paise: number; status: 'requested' | 'approved' | 'sent' | 'failed'; sent_at: string | null }[]
  payment: { method: string; status: 'created' | 'paid' | 'failed' | 'refund_due'; paid_at: string | null } | null
  email?: string | null; support_email?: string | null; support_phone?: string | null // only for our server
}
export const orderPage = (orderNo: string) => `/order?no=${encodeURIComponent(orderNo)}`
// Shiprocket's public page. A parcel that we booked somewhere else has only a number.
export const trackingPage = (trackingNo: string) => `https://shiprocket.co/tracking/${encodeURIComponent(trackingNo)}`
export const howPaid = (order: Pick<OrderDetails, 'payment_method'>) => order.payment_method === 'cod' ? 'Cash on delivery' : 'Paid online'

// Tax --------------------------------------------------------------------------

export type TaxLine = OrderItem & { amount: number; taxable: number; cgst: number; sgst: number; igst: number }

// Prices already include GST, so the tax is taken out of the amount. The discount and the delivery fee are shared between the items by value,
// because delivery is part of selling the food. The tax adviser must confirm this before the shop goes live.
export function taxLines(order: Pick<OrderDetails, 'items' | 'items_paise' | 'total_paise' | 'ship_state'>, shopState: string): TaxLine[] {
  let value = 0, given = 0
  return order.items.map((item) => {
    value += item.line_paise
    const upToHere = Number((BigInt(value) * BigInt(order.total_paise) * 2n + BigInt(order.items_paise)) / (BigInt(order.items_paise) * 2n)) // rounded
    const amount = upToHere - given
    given = upToHere
    const rate = Math.round(item.gst_percent * 100)
    const tax = Math.round((amount * rate) / (10_000 + rate))
    const half = Math.round(tax / 2) // CGST and SGST are always equal
    return order.ship_state === shopState
      ? { ...item, amount, taxable: amount - 2 * half, cgst: half, sgst: half, igst: 0 }
      : { ...item, amount, taxable: amount - tax, cgst: 0, sgst: 0, igst: tax }
  })
}

// Email ------------------------------------------------------------------------

const safe = (text: string) => text.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`)

export function orderEmail(order: OrderDetails, site: string) {
  const link = site + orderPage(order.order_no)
  const rows: [string, string][] = [
    ...order.items.map((item): [string, string] => [`${item.name}, ${item.label} × ${item.quantity}`, showRupees(item.line_paise)]),
    ...(order.discount_paise ? [[`Coupon ${order.coupon}`, `−${showRupees(order.discount_paise)}`] as [string, string]] : []),
    ['Delivery', showRupees(order.delivery_paise)],
    [order.payment_method === 'cod' ? 'To pay in cash on delivery' : 'Paid', showRupees(order.total_paise)],
  ]
  const address = [order.ship_name, order.ship_line1, order.ship_line2, order.ship_city, `${order.ship_state} ${order.ship_pincode}`].filter(Boolean).join(', ')
  const facts = [`Going to: ${address}`, ...(order.expected_on ? [`Expected by ${showDate(order.expected_on)}`] : [])]
  const help = [order.support_phone, order.support_email].filter(Boolean).join(' or ')
  const end = help ? `Questions? ${help}` : 'Questions? Open the order and see the contact page.'
  return {
    subject: `Order ${order.order_no} is confirmed`,
    text: [`Thank you. We have your order ${order.order_no}.`, '', ...rows.map(([what, much]) => `${what}: ${much}`), '', ...facts, '', `See your order and invoice: ${link}`, end].join('\n'),
    html: `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#faf6ea;color:#1c2b22;font:16px/1.5 sans-serif"><div style="max-width:560px;margin:auto">
<h1 style="font-size:22px;color:#1f4d36">Your order is confirmed</h1><p>Thank you. We have your order <strong>${safe(order.order_no)}</strong>.</p>
<table style="width:100%;border-collapse:collapse">${rows.map(([what, much]) => `<tr><td style="padding:8px 0;border-bottom:1px solid #d9d2bb">${safe(what)}</td><td style="padding:8px 0;border-bottom:1px solid #d9d2bb;text-align:right;white-space:nowrap">${safe(much)}</td></tr>`).join('')}</table>
${facts.map((fact) => `<p>${safe(fact)}</p>`).join('')}
<p><a href="${safe(link)}" style="display:inline-block;padding:12px 20px;background:#1f4d36;color:#fff;text-decoration:none">See your order and invoice</a></p><p>${safe(end)}</p></div></body></html>`,
  }
}

export type ParcelNews = {
  order_no: string; name: string; email: string | null; courier: string | null; tracking_no: string | null; can_track: boolean; items: string[]; cod_paise: number | null; support_email: string | null
}
export function parcelEmail(parcel: ParcelNews, site: string) {
  const link = parcel.can_track && parcel.tracking_no ? trackingPage(parcel.tracking_no) : site + orderPage(parcel.order_no)
  const lines = [
    `Your parcel for order ${parcel.order_no} has left us${parcel.courier ? ` with ${parcel.courier}` : ''}.`,
    ...(parcel.tracking_no ? [`Tracking number: ${parcel.tracking_no}`] : []),
    `Inside: ${parcel.items.join('; ')}`,
    ...(parcel.cod_paise ? [`Please keep ${showRupees(parcel.cod_paise)} ready in cash.`] : []),
  ]
  return {
    subject: `Order ${parcel.order_no} is on its way`,
    text: [...lines, '', `Follow your parcel: ${link}`].join('\n'),
    html: `<!doctype html><html lang="en"><body style="margin:0;padding:24px;background:#faf6ea;color:#1c2b22;font:16px/1.5 sans-serif"><div style="max-width:560px;margin:auto">
<h1 style="font-size:22px;color:#1f4d36">Your food is on its way</h1>${lines.map((line) => `<p>${safe(line)}</p>`).join('')}
<p><a href="${safe(link)}" style="display:inline-block;padding:12px 20px;background:#1f4d36;color:#fff;text-decoration:none">Follow your parcel</a></p></div></body></html>`,
  }
}
