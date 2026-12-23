import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { test } from 'node:test'
import { type OrderDetails, type OrderItem, orderEmail, taxLines } from './order.ts'
import { isSigned } from './server.ts'

const item = (line_paise: number, gst_percent: number): OrderItem => ({
  id: 1, pack: 1, name: 'Oil', slug: 'oil', label: '1 L', quantity: 1, hsn_code: '1508', gst_percent, unit_price_paise: line_paise, line_paise, made_to_order: false, batches: [], parcel: null, complaint: null,
})
const sum = (numbers: number[]) => numbers.reduce((total, number) => total + number, 0)

test('GST is taken out of the price, half to each government inside the state', () => {
  const [line] = taxLines({ items: [item(10500, 5)], items_paise: 10500, total_paise: 10500, ship_state: 'Andhra Pradesh' }, 'Andhra Pradesh')
  assert.deepEqual([line!.taxable, line!.cgst, line!.sgst, line!.igst], [10000, 250, 250, 0])
})

test('and all of it as IGST for another state', () => {
  const [line] = taxLines({ items: [item(10500, 5)], items_paise: 10500, total_paise: 10500, ship_state: 'Telangana' }, 'Andhra Pradesh')
  assert.deepEqual([line!.taxable, line!.cgst, line!.sgst, line!.igst], [10000, 0, 0, 500])
})

test('the lines of an invoice always add up to the total that was paid', () => {
  for (let n = 1; n < 400; n++) {
    const items = [item(n * 37 + 1, 5), item(n * 11 + 3, 12), item(n, 0), item(9999, 18)]
    const items_paise = sum(items.map((i) => i.line_paise)), total_paise = items_paise - (n % 90) + n * 45
    for (const ship_state of ['Telangana', 'Andhra Pradesh']) {
      const lines = taxLines({ items, items_paise, total_paise, ship_state }, 'Andhra Pradesh')
      assert.equal(sum(lines.map((l) => l.amount)), total_paise)
      assert.equal(sum(lines.flatMap((l) => [l.taxable, l.cgst, l.sgst, l.igst])), total_paise)
      assert.ok(lines.every((l) => [l.amount, l.taxable, l.cgst, l.sgst, l.igst].every((v) => Number.isInteger(v) && v >= 0) && l.cgst === l.sgst))
    }
  }
})

const order: OrderDetails = {
  id: 7, order_no: 'HH-1007', status: 'confirmed', payment_method: 'cod', hold_expires_at: '', created_at: '', expected_on: '2027-01-05',
  ship_name: '<b>Sita</b>', ship_phone: '9000000000', ship_line1: '1 Test Street', ship_line2: null, ship_city: 'Guntur', ship_state: 'Andhra Pradesh', ship_pincode: '522001',
  items_paise: 20000, discount_paise: 2000, delivery_paise: 9000, total_paise: 27000, coupon: 'TEN', invoice_no: 'HH/26-27/00001', invoiced_on: '2026-12-24', parcels: [], refunds: [],
  items: [item(20000, 5)], payment: null,
}
test('the order email shows the amounts, and what a customer typed cannot change the page', () => {
  const { subject, text, html } = orderEmail(order, 'https://shop.example')
  assert.equal(subject, 'Order HH-1007 is confirmed')
  assert.match(text, /To pay in cash on delivery: ₹270\n/)
  assert.match(text, /https:\/\/shop\.example\/order\?no=HH-1007/)
  assert.ok(html.includes('&#60;b&#62;Sita') && !html.includes('<b>Sita'))
})

test('only a message signed with our secret is accepted', async () => {
  const sign = (secret: string, message: string) => createHmac('sha256', secret).update(message).digest('hex')
  assert.equal(await isSigned('secret', 'order_1|pay_1', sign('secret', 'order_1|pay_1')), true)
  for (const wrong of [sign('other', 'order_1|pay_1'), sign('secret', 'order_1|pay_2'), '', 'zz', null, undefined, sign('secret', 'order_1|pay_1').slice(2)]) {
    assert.equal(await isSigned('secret', 'order_1|pay_1', wrong), false)
  }
})
