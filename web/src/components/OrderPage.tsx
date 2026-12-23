import { useEffect, useState } from 'react'
import { read } from '../lib/admin.ts'
import { clearCart } from '../lib/cart.ts'
import { explain } from '../lib/errors.ts'
import { howPaid, type OrderDetails } from '../lib/order.ts'
import { ask, type OrderAnswer, pay } from '../lib/pay.ts'
import { db } from '../lib/supabase.ts'
import { showDate, showRupees } from '../lib/units.ts'

const time = (date: string) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(date))
const titles = {
  awaiting_payment: 'This order is not paid yet', expired: 'This order was closed', confirmed: 'Thank you. Your order is confirmed',
  shipped: 'Your order is on its way', delivered: 'Your order was delivered', cancelled: 'This order was cancelled',
}

export default function OrderPage() {
  const [order, setOrder] = useState<OrderDetails | null>()
  const [state, setState] = useState<OrderAnswer>()
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const no = () => new URLSearchParams(location.search).get('no') ?? ''

  const load = async (tries = 0) => {
    setProblem('')
    try {
      const { data: { session } } = await db.auth.getSession()
      if (!session) return location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`)
      const get = () => read<OrderDetails | null>(db.rpc('my_order', { p_order_no: no() }))
      let now = await get()
      if (now && ['awaiting_payment', 'expired'].includes(now.status) && now.payment?.status !== 'refund_due') {
        setOrder(now)
        const answer = await ask('/api/payment', { orderNo: no() })
        setState(answer)
        if (answer.status === 'bank_is_working' && tries < 20) setTimeout(() => void load(tries + 1), 6000)
        now = await get()
      }
      setOrder(now)
      if (now && now.invoice_no && localStorage.getItem('checkout')) { // the order from this phone's cart is done
        localStorage.removeItem('checkout')
        clearCart()
      }
    } catch (error) {
      setProblem(explain(error))
    }
  }
  useEffect(() => { void load() }, [])

  const act = async (work: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    setProblem('')
    try { await work() } catch (error) { setProblem(explain(error)) }
    setBusy(false)
  }
  const giveUp = async () => {
    await read(db.rpc('drop_unpaid_order', { p_order_no: no() }))
    localStorage.removeItem('checkout')
    location.assign('/cart')
  }

  const alert = problem && <div role="alert" className="box"><p>{problem}</p><button type="button" onClick={() => void load()}>Try again</button></div>
  if (order === undefined) return alert || <p role="status">Loading your order…</p>
  if (!order) return <><h1>We could not find this order</h1><p>Check that you are signed in with the email you ordered with.</p><p><a href="/account">Your orders</a></p></>

  const refund = order.payment?.status === 'refund_due', working = state?.status === 'bank_is_working'
  return (
    <>
      <h1>{refund ? 'Your payment came too late' : working ? 'Your bank is still working on it' : titles[order.status]}</h1>
      <p>Order <strong>{order.order_no}</strong>, {showDate(order.created_at)}</p>
      {alert}
      {refund && <p className="box">The food was sold out by the time your bank answered. We will send the full {showRupees(order.total_paise)} back to the way you paid.</p>}
      {working && <div className="box"><p>Do not pay again. This page checks by itself. We also send an email when the order is confirmed.</p><button type="button" className="light" onClick={() => void load()}>Check now</button></div>}
      {order.status === 'awaiting_payment' && !working && !refund && !problem && (
        <div className="box">
          <p>We keep this food for you until <strong>{time(order.hold_expires_at)}</strong>.</p>
          {state?.pay && <button type="button" className="wide" aria-disabled={busy} onClick={() => void act(() => pay(order.order_no, state.pay!))}>{busy ? 'Please wait…' : `Pay ${showRupees(order.total_paise)}`}</button>}
          <button type="button" className="plain" aria-disabled={busy} onClick={() => void act(giveUp)}>Do not order. Back to my cart</button>
        </div>
      )}
      {order.status === 'expired' && !working && !refund && <div className="box"><p>It was not paid in time, so nothing will be sent. If money left your account, open this page again in a few minutes.</p><a className="button" href="/cart">Back to the cart</a></div>}
      {order.status === 'confirmed' && order.expected_on && <p>Expected by <strong>{showDate(order.expected_on)}</strong>.</p>}

      <h2>What you ordered</h2>
      <dl className="bill">
        {order.items.map((item) => (
          <div key={item.id}>
            <dt><a href={`/product/${item.slug}`}>{item.name}</a>, {item.label} × {item.quantity}
              {item.batches.map((batch) => <small key={batch.id}><br />Batch {batch.batch_no}, best before {showDate(batch.expires_on)}</small>)}
              {item.made_to_order && !item.batches.length && <small><br />Made after you order</small>}
            </dt>
            <dd>{showRupees(item.line_paise)}</dd>
          </div>
        ))}
        {order.discount_paise > 0 && <div><dt>Coupon {order.coupon}</dt><dd>−{showRupees(order.discount_paise)}</dd></div>}
        <div><dt>Delivery</dt><dd>{showRupees(order.delivery_paise)}</dd></div>
        <div className="total"><dt>{order.invoice_no ? howPaid(order) : 'Total'}</dt><dd>{showRupees(order.total_paise)}</dd></div>
      </dl>
      {order.invoice_no && <p><a href={`/invoice?no=${encodeURIComponent(order.order_no)}`}>See the invoice</a></p>}
      <h2>Going to</h2>
      <p>{order.ship_name}<br />{[order.ship_line1, order.ship_line2, order.ship_city, `${order.ship_state} ${order.ship_pincode}`].filter(Boolean).join(', ')}<br />{order.ship_phone}</p>
      <p><a href="/contact">Need help with this order?</a></p>
    </>
  )
}
