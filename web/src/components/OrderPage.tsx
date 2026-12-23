import { useEffect, useState } from 'react'
import { read } from '../lib/admin.ts'
import { addPacks, clearCart } from '../lib/cart.ts'
import { explain } from '../lib/errors.ts'
import { howPaid, type OrderDetails, trackingPage } from '../lib/order.ts'
import { ask, type OrderAnswer, pay } from '../lib/pay.ts'
import { shrink } from '../lib/photo.ts'
import { db } from '../lib/supabase.ts'
import { showDate, showRupees } from '../lib/units.ts'
import { Choice, Field, Form } from './form.tsx'

const time = (date: string) => new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(date))
const titles = {
  awaiting_payment: 'This order is not paid yet', expired: 'This order was closed', confirmed: 'Thank you. Your order is confirmed',
  shipped: 'Your order is on its way', delivered: 'Your order was delivered', cancelled: 'This order was cancelled',
}

const parcelTitles = { dispatched: 'On its way', delivered: 'Delivered', refused: 'Not delivered, coming back to us', returned: 'Came back to us', lost: 'Lost by the courier' }
const refundTitles = { requested: 'We are checking it', approved: 'Being sent', sent: 'Sent', failed: 'We are sending it again' }
const problemTitles = { open: 'We are checking your report', approved: 'We agreed to refund this', declined: 'We could not refund this' }

export default function OrderPage() {
  const [order, setOrder] = useState<OrderDetails | null>()
  const [state, setState] = useState<OrderAnswer>()
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const [cancelling, setCancelling] = useState(false)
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

  const cancel = async () => {
    await ask('/api/cancel', { orderNo: no() })
    setCancelling(false)
    await load()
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
      {order.parcels.map((parcel) => (
        <section key={parcel.id} className="parcel">
          <h2>{order.parcels.length > 1 ? `Parcel ${order.parcels.indexOf(parcel) + 1}: ` : ''}{order.parcels.length === 1 && parcel.status === 'dispatched' ? 'Your parcel' : parcelTitles[parcel.status]}{parcel.delivered_at && `, ${showDate(parcel.delivered_at)}`}</h2>
          {order.parcels.length > 1 && <p>{order.items.filter((item) => item.parcel === parcel.id).map((item) => `${item.name}, ${item.label} × ${item.quantity}`).join('; ')}</p>}
          {parcel.status === 'dispatched' && <p>{parcel.last_update ? <>Latest news: <strong>{parcel.last_update}</strong>, {showDate(parcel.last_update_at!)}</> : parcel.expected_on && <>Expected by <strong>{showDate(parcel.expected_on)}</strong></>}
            {order.payment_method === 'cod' && <><br />Keep {showRupees(order.total_paise)} ready in cash.</>}</p>}
          <p>{parcel.courier}{parcel.tracking_no && `, number ${parcel.tracking_no}`}</p>
          {parcel.can_track && parcel.tracking_no && <a className="button light" href={trackingPage(parcel.tracking_no)} target="_blank" rel="noreferrer">Follow the parcel</a>}
        </section>
      ))}
      {order.refunds.length > 0 && (
        <><h2>Your refund</h2>
          <ul>{order.refunds.map((r) => <li key={r.id}><strong>{showRupees(r.amount_paise)}</strong>: {refundTitles[r.status]}{r.sent_at && ` on ${showDate(r.sent_at)}. Your bank may need 5 to 7 working days to show it.`}</li>)}</ul></>
      )}

      <h2>What you ordered</h2>
      <dl className="bill">
        {order.items.map((item) => (
          <div key={item.id}>
            <dt><a href={`/product/${item.slug}`}>{item.name}</a>, {item.label} × {item.quantity}
              {item.batches.map((batch) => <small key={batch.id}><br />Batch {batch.batch_no}, best before {showDate(batch.expires_on)}</small>)}
              {item.made_to_order && !item.batches.length && <small><br />Made after you order</small>}
              {item.complaint && <small><br /><strong>{problemTitles[item.complaint.status]}</strong>{item.complaint.reason && `: ${item.complaint.reason}`}</small>}
            </dt>
            <dd>{showRupees(item.line_paise)}</dd>
          </div>
        ))}
        {order.discount_paise > 0 && <div><dt>Coupon {order.coupon}</dt><dd>−{showRupees(order.discount_paise)}</dd></div>}
        <div><dt>Delivery</dt><dd>{showRupees(order.delivery_paise)}</dd></div>
        <div className="total"><dt>{order.invoice_no ? howPaid(order) : 'Total'}</dt><dd>{showRupees(order.total_paise)}</dd></div>
      </dl>
      {order.parcels.some(({ status }) => status === 'dispatched' || status === 'delivered') && <Report order={order} onDone={() => load()} />}
      {order.status === 'confirmed' && (cancelling ? (
        <div className="box">
          <p><strong>Cancel this order?</strong>{order.payment_method === 'razorpay' && ` We send ${showRupees(order.total_paise)} back to the way you paid.`}</p>
          <div className="row"><button type="button" aria-disabled={busy} onClick={() => void act(cancel)}>{busy ? 'Please wait…' : 'Yes, cancel it'}</button><button type="button" className="light" onClick={() => setCancelling(false)}>Keep my order</button></div>
        </div>
      ) : <button type="button" className="plain" onClick={() => setCancelling(true)}>Cancel this order</button>)}
      {(order.status === 'delivered' || order.status === 'cancelled') && <button type="button" className="light" onClick={() => { order.items.forEach((item) => addPacks(item.pack, item.quantity)); location.assign('/cart') }}>Put these in my cart again</button>}
      {order.invoice_no && <p><a href={`/invoice?no=${encodeURIComponent(order.order_no)}`}>See the invoice</a></p>}
      <h2>Going to</h2>
      <p>{order.ship_name}<br />{[order.ship_line1, order.ship_line2, order.ship_city, `${order.ship_state} ${order.ship_pincode}`].filter(Boolean).join(', ')}<br />{order.ship_phone}</p>
      <p><a href="/contact">Need help with this order?</a></p>
    </>
  )
}

// One problem for each item. The photos go up at once, so sending the form is quick on a slow connection.
function Report({ order, onDone }: { order: OrderDetails; onDone: () => Promise<void> }) {
  const [photos, setPhotos] = useState<string[]>([])
  const [kind, setKind] = useState('')
  const [state, setState] = useState('')
  const [problem, setProblem] = useState('')
  const sent = order.parcels.filter(({ status }) => status === 'dispatched' || status === 'delivered').map(({ id }) => id)
  const items = order.items.filter((item) => item.parcel && sent.includes(item.parcel) && !item.complaint)
  const add = async (input: HTMLInputElement) => {
    const files = [...input.files ?? []].slice(0, 4 - photos.length)
    setProblem('')
    try {
      for (const file of files) {
        setState('Uploading…')
        const photo = await shrink(file, 1200), { data } = await db.auth.getUser()
        const path = `${data.user?.id}/${crypto.randomUUID()}.${photo.type === 'image/webp' ? 'webp' : 'jpg'}`
        await read(db.storage.from('problems').upload(path, photo, { contentType: photo.type }))
        setPhotos((all) => [...all, path])
      }
    } catch (error) {
      setProblem(explain(error))
    }
    setState('')
    input.value = ''
  }
  if (!items.length) return null
  return (
    <details className="report"><summary>Report a problem</summary>
      <Form button="Send the report" onChange={(v) => setKind(v.problem ?? '')} save={async (v) => {
        if (!photos.length && !['missing', 'illness'].includes(v.problem ?? '')) throw { code: 'P0001', message: 'Add a photo of the food and its batch label' }
        await read(db.from('complaints').insert({ order_item_id: Number(v.item), problem: v.problem, message: v.message?.trim(), photos }))
        setPhotos([])
        await onDone()
      }}>
        <Field label="Which item?" name="item" required defaultValue={items.length === 1 ? items[0]!.id : ''}>
          {items.length > 1 && <option value="">Choose</option>}{items.map((item) => <option key={item.id} value={item.id}>{item.name}, {item.label}</option>)}
        </Field>
        <Choice label="What is wrong?" name="problem" options={{ spoiled: 'Spoiled', damaged: 'Damaged', leaking: 'Leaking', wrong: 'Wrong item', missing: 'Missing', illness: 'It made someone ill' }} />
        {kind === 'illness' && <p className="box">See a doctor first. Keep the food and its packet. <a href="/contact">Call us too</a>, so that we can stop this batch today.</p>}
        <div className="field">
          <label className="upload">Photo of the food and its batch label{['missing', 'illness'].includes(kind) && <small> (optional)</small>}
            <input type="file" accept="image/*" multiple disabled={state !== '' || photos.length >= 4} onChange={(event) => void add(event.currentTarget)} /></label>
          <p role="status" className="done">{state || (photos.length ? `${photos.length} ${photos.length === 1 ? 'photo' : 'photos'} added` : '')}</p>
          {problem && <p role="alert" className="error">{problem}</p>}
        </div>
        <Field label="Tell us more" name="message" rows={3} maxLength={1000} />
      </Form>
    </details>
  )
}
