import { useEffect, useState } from 'react'
import { read } from '../lib/admin.ts'
import { explain } from '../lib/errors.ts'
import { howPaid, type OrderDetails, taxLines } from '../lib/order.ts'
import { type ShopDetails, shopDetails } from '../lib/shop.ts'
import { db } from '../lib/supabase.ts'
import { showDate, showRupees } from '../lib/units.ts'

export default function InvoicePage() {
  const [data, setData] = useState<{ order: OrderDetails | null; shop: ShopDetails }>()
  const [problem, setProblem] = useState('')
  useEffect(() => {
    void (async () => {
      const { data: { session } } = await db.auth.getSession()
      if (!session) return location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)
      try {
        const [order, shop] = await Promise.all([read<OrderDetails | null>(db.rpc('my_order', { p_order_no: new URLSearchParams(location.search).get('no') ?? '' })), shopDetails()])
        setData({ order, shop })
      } catch (error) {
        setProblem(explain(error))
      }
    })()
  }, [])

  if (problem) return <div role="alert" className="box"><p>{problem}</p><button type="button" onClick={() => location.reload()}>Try again</button></div>
  if (!data) return <p role="status">Loading the invoice…</p>
  const { order, shop } = data
  if (!order?.invoice_no) return <><h1>There is no invoice yet</h1><p>An invoice is made when an order is confirmed.</p><p><a href="/account">Your orders</a></p></>

  const lines = taxLines(order, shop.state), sameState = order.ship_state === shop.state
  const sum = (key: 'amount' | 'taxable' | 'cgst' | 'sgst' | 'igst') => showRupees(lines.reduce((total, line) => total + line[key], 0))
  return (
    <article className="invoice">
      <h1>{shop.gstin ? 'Tax invoice' : 'Invoice'}</h1>
      <div className="parties">
        <p><strong>{shop.legal_name ?? '[Business name not filled in yet]'}</strong><br />{shop.address ?? '[Address not filled in yet]'}<br />{shop.state}
          {shop.gstin && <><br />GSTIN {shop.gstin}</>}{shop.fssai_number && <><br />FSSAI {shop.fssai_number}</>}</p>
        <p>Invoice <strong>{order.invoice_no}</strong><br />Date {showDate(order.invoiced_on!)}<br />Order {order.order_no}<br />{howPaid(order)}</p>
        <p>Sold to<br /><strong>{order.ship_name}</strong><br />{[order.ship_line1, order.ship_line2, order.ship_city].filter(Boolean).join(', ')}<br />{order.ship_state} {order.ship_pincode}{shop.gstin && <><br />Place of supply: {order.ship_state}</>}</p>
      </div>
      <div className="scroll" tabIndex={0} role="region" aria-label="Items">
        <table>
          <thead><tr><th>Item</th><th>HSN</th><th>Packs</th><th>Price</th>{shop.gstin && <><th>Before tax</th><th>GST</th>{sameState ? <><th>CGST</th><th>SGST</th></> : <th>IGST</th>}</>}<th>Amount</th></tr></thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.id}><td>{line.name}, {line.label}</td><td>{line.hsn_code}</td><td>{line.quantity}</td><td>{showRupees(line.unit_price_paise)}</td>
                {shop.gstin && <><td>{showRupees(line.taxable)}</td><td>{line.gst_percent}%</td>{sameState ? <><td>{showRupees(line.cgst)}</td><td>{showRupees(line.sgst)}</td></> : <td>{showRupees(line.igst)}</td>}</>}
                <td>{showRupees(line.amount)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr><th colSpan={4}>Total</th>{shop.gstin && <><td>{sum('taxable')}</td><td></td>{sameState ? <><td>{sum('cgst')}</td><td>{sum('sgst')}</td></> : <td>{sum('igst')}</td>}</>}<td><strong>{sum('amount')}</strong></td></tr></tfoot>
        </table>
      </div>
      <p>Food {showRupees(order.items_paise)}{order.discount_paise > 0 && `, coupon −${showRupees(order.discount_paise)}`}, delivery {showRupees(order.delivery_paise)}. The amounts above include each item's share of these.{shop.gstin && ' Prices include GST.'}</p>
      <button type="button" className="light noprint" onClick={() => print()}>Print or save as PDF</button>
    </article>
  )
}
