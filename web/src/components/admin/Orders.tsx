// Orders: what to pack and from which batch, the courier, and what happened to each parcel.
import { useState } from 'react'
import type { ItemToPack, Order, OrderStatus, PackedParcel } from '../../lib/admin.ts'
import { explain } from '../../lib/errors.ts'
import type { Courier } from '../../lib/fulfilment.ts'
import { trackingPage } from '../../lib/order.ts'
import { ask } from '../../lib/pay.ts'
import { fromGrams, showDate, showKilos, showRupees, toGrams, today } from '../../lib/units.ts'
import { Choice, Count, Field, Form, Kilos, Tick } from '../form.tsx'
import { expired } from './Batches.tsx'
import { admin, Facts, More, Show, Status, Title, useData, useMe } from './parts.tsx'

const what = (item: ItemToPack) => `${item.product_name}, ${item.pack_label} × ${item.quantity}`
const cash = (order: Order) => order.payment_method === 'cod' && `Cash on delivery ${showRupees(order.total_paise)}`
const lists: Partial<Record<OrderStatus, string>> = { confirmed: 'To pack', shipped: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled', awaiting_payment: 'Not paid yet' }

export function OrderList() {
  const [status, setStatus] = useState<OrderStatus>('confirmed')
  const [words, setWords] = useState('')
  const list = useData(() => words ? admin.findOrders(words) : admin.orders(status), [status, words])
  return (
    <>
      <Title>Orders</Title>
      <Field label="Show" required value={status} onChange={(event) => { setWords(''); setStatus(event.target.value as OrderStatus) }}>
        {Object.entries(lists).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </Field>
      <More title="Find an order">
        <Form button="Find" save={async (v) => setWords(v.words?.trim() ?? '')}><Field label="Order number, name or phone" name="words" type="search" required maxLength={60} /></Form>
      </More>
      {words && <p>Orders with “{words}”. <button type="button" className="plain" onClick={() => setWords('')}>Clear</button></p>}
      <Show from={list} empty={words ? 'No order found.' : status === 'confirmed' ? 'Nothing to pack.' : 'No orders here.'}>{(all) => (
        <ul className="list">{all.map((order) => (
          <li key={order.id}><a href={`#/orders/${order.id}`}><strong>{order.order_no}</strong> <Status of={order.status} />
            <p>{order.ship_name}, {order.ship_city}</p>
            <p>{order.order_items.map(what).join('; ')}</p>
            {order.status === 'confirmed' && order.expected_on && <p className={order.expected_on <= today() ? 'warn' : ''}>Promised by {showDate(order.expected_on)}</p>}
            {cash(order) && <p>{cash(order)}</p>}</a></li>
        ))}</ul>
      )}</Show>
    </>
  )
}

const packsIn = (item: ItemToPack) => item.order_item_batches.reduce((sum, { packs, batches }) => sum + (batches?.status === 'passed' && !expired(batches) ? packs : 0), 0)
const from = (item: ItemToPack) => item.order_item_batches.map(({ packs, batches: b }) => b && `${packs} from batch ${b.batch_no}${b.location ? `, ${b.location}` : ''}, best before ${b.expires_on ? showDate(b.expires_on) : '?'}`).filter(Boolean).join('; ')

export function OrderDetail({ id }: { id: number }) {
  const order = useData(() => admin.order(id), [id])
  return (
    <Show from={order}>{(o) => {
      const parcels = o.shipments.filter(({ status }) => status !== 'cancelled').sort((a, b) => a.id - b.id)
      const open = o.status === 'confirmed' || o.status === 'shipped'
      return (
        <>
          <Title back="orders">{`Order ${o.order_no}`}</Title>
          <p><Status of={o.status} /> {cash(o) && <strong>{cash(o)}</strong>}</p>
          <Facts of={{
            Name: o.ship_name, Phone: <a href={`tel:${o.ship_phone}`}>{o.ship_phone}</a>, Address: [o.ship_line1, o.ship_line2, o.ship_city, `${o.ship_state} ${o.ship_pincode}`].filter(Boolean).join(', '),
            Ordered: showDate(o.created_at), 'Promised by': o.expected_on && showDate(o.expected_on),
            Invoice: o.invoice_no && <a href={`/invoice?no=${encodeURIComponent(o.order_no)}`} target="_blank" rel="noreferrer">{o.invoice_no}</a>,
          }} />
          {open && o.order_items.some((item) => !item.shipment_id) && <Pack order={o} onDone={order.reload} />}
          {parcels.map((parcel, index) => <Parcel key={parcel.id} parcel={parcel} number={parcels.length > 1 ? index + 1 : undefined} items={o.order_items.filter((item) => item.shipment_id === parcel.id)} onDone={order.reload} />)}
          {!open && !parcels.length && <><h2>Items</h2><ul>{o.order_items.map((item) => <li key={item.id}>{what(item)}</li>)}</ul></>}
          {o.status === 'confirmed' && (
            <More title="Cancel this order">
              <Form button="Cancel the order" save={async (v) => { await ask('/api/cancel', { orderId: o.id, reason: v.reason }); await order.reload() }}>
                <p>The packs go back to stock.{o.payment_method === 'cod' ? '' : ' The owner gets a request to refund the full amount.'} Tell the customer.</p>
                <Field label="Reason" name="reason" required maxLength={300} />
              </Form>
            </More>
          )}
          {o.customers && (
            <More title={`Cash on delivery: ${o.customers.cod_blocked ? 'not allowed' : 'allowed'}`}>
              <Form button={o.customers.cod_blocked ? 'Allow it again' : 'Switch it off'} save={async () => { await admin.blockCod(o.customer_id, !o.customers?.cod_blocked); await order.reload() }}>
                <p>This is for every order of this customer. It goes off by itself after two refused parcels.</p>
              </Form>
            </More>
          )}
        </>
      )
    }}</Show>
  )
}

const lastBox = (): string[] => { try { return JSON.parse(localStorage.getItem('box') ?? '') } catch { return ['20', '20', '15'] } }
function Pack({ order, onDone }: { order: Order; onDone: () => Promise<void> }) {
  const [problem, setProblem] = useState('')
  const waiting = order.order_items.filter((item) => !item.shipment_id), [length, breadth, height] = lastBox()
  const missing = waiting.filter((item) => packsIn(item) < item.quantity), ready = waiting.filter((item) => !missing.includes(item))
  const choose = (item: ItemToPack) => { setProblem(''); return admin.chooseBatches(item.id).then(onDone, (error: unknown) => setProblem(explain(error))) }
  return (
    <>
      <h2>Pack this</h2>
      {missing.map((item) => (
        <div key={item.id} className="box"><p><strong>{what(item)}</strong><br />{item.order_item_batches.length ? 'Its batch was stopped or has expired.' : 'It has no batch yet. Make it, check the batch and record the packs first.'}</p>
          <button type="button" onClick={() => void choose(item)}>Use a good batch</button></div>
      ))}
      {problem && <p role="alert" className="error box">{problem}</p>}
      {ready.length > 0 && (
        <Form key={ready.map(({ id }) => id).join()} button="It is packed" save={async (v, requestId) => {
          const items = ready.filter((item) => v[`item${item.id}`]).map(({ id }) => id)
          if (!items.length) throw { code: 'P0001', message: 'Tick each item that you put in the box' }
          await admin.startParcel({ p_order_id: order.id, p_item_ids: items, p_weight_g: toGrams(v.kilos ?? ''), p_length: Number(v.length), p_breadth: Number(v.breadth), p_height: Number(v.height) }, requestId)
          localStorage.setItem('box', JSON.stringify([v.length, v.breadth, v.height]))
          await onDone()
        }}>
          <p>Tick each item as you put it in the box. Check that the batch number is the same.{ready.length > 1 && order.payment_method !== 'cod' && ' An item without a tick goes in another parcel.'}</p>
          <div className="checklist">{ready.map((item) => <Tick key={item.id} name={`item${item.id}`} label={<><strong>{what(item)}</strong><br />{from(item)}</>} />)}</div>
          <Kilos label="Weight of the closed box (kg)" name="kilos" required hint="Use the scale. The courier charges more if it is wrong." defaultValue={fromGrams(ready.reduce((sum, item) => sum + item.quantity * (item.pack_sizes?.packed_weight_g ?? 0), 0))} />
          <div className="three">
            <Count label="Length (cm)" name="length" required defaultValue={length} /><Count label="Width (cm)" name="breadth" required defaultValue={breadth} /><Count label="Height (cm)" name="height" required defaultValue={height} />
          </div>
        </Form>
      )}
      <button type="button" className="light" onClick={() => print()}>Print this packing list</button>
    </>
  )
}

const results = { delivered: 'Delivered', refused: 'Refused, on its way back', returned: 'It came back to us', lost: 'Lost or destroyed' }
function Parcel({ parcel: p, number, items, onDone }: { parcel: PackedParcel; number: number | undefined; items: ItemToPack[]; onDone: () => Promise<void> }) {
  const { can } = useMe()
  const [couriers, setCouriers] = useState<Courier[]>()
  const [label, setLabel] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const send = <T,>(action: string, more: object = {}) => ask<T>('/api/parcel', { action, parcelId: p.id, ...more })
  const act = (work: () => Promise<unknown>) => async () => {
    if (busy) return
    setBusy(true)
    setNote('')
    try { await work() } catch (error) { setNote(explain(error)) }
    setBusy(false)
  }
  const book = (courier: Courier) => act(async () => {
    const { pickup } = await send<{ pickup?: boolean }>('book', { courierId: courier.id })
    if (pickup === false) setNote('It is booked, but the pickup was not. Ask for the pickup in Shiprocket.')
    await onDone()
  })
  const wait = busy ? 'Please wait…' : ''
  return (
    <section className="card">
      <h2>Parcel{number ? ` ${number}` : ''} <Status of={p.status} /></h2>
      <ul>{items.map((item) => <li key={item.id}>{what(item)}<br /><small>{from(item)}</small></li>)}</ul>
      <Facts of={{
        Weight: p.packed_weight_g && showKilos(p.packed_weight_g), Courier: p.courier, 'Came back because': p.return_reason,
        Tracking: p.tracking_no && (p.courier_order_id ? <a href={trackingPage(p.tracking_no)} target="_blank" rel="noreferrer">{p.tracking_no}</a> : p.tracking_no),
        'Last news': p.last_update && `${p.last_update}, ${showDate(p.last_update_at ?? '')}`,
      }} />
      {note && <p role="alert" className="error box">{note}</p>}
      {p.status === 'preparing' && can('packing') && (
        <>
          {p.tracking_no ? (
            <div className="row">
              {label ? <a className="button light" href={label} target="_blank" rel="noreferrer">Open the label</a>
                : <button type="button" className="light" aria-disabled={busy} onClick={act(async () => setLabel((await send<{ url: string }>('label')).url))}>{wait || 'Get the label'}</button>}
              <button type="button" aria-disabled={busy} onClick={act(async () => { await send('send'); await onDone() })}>{wait || 'The courier took it'}</button>
            </div>
          ) : couriers ? (
            <ul className="list">
              {!couriers.length && <li>No courier goes to this pincode.</li>}
              {couriers.map((courier) => (
                <li key={courier.id}><strong>{courier.name}</strong><p>About {courier.days} days</p>
                  <button type="button" aria-disabled={busy} onClick={book(courier)}>{wait || `Book for ${showRupees(courier.rate_paise)}`}</button></li>
              ))}
            </ul>
          ) : <button type="button" aria-disabled={busy} onClick={act(async () => setCouriers((await send<{ couriers: Courier[] }>('couriers')).couriers))}>{wait || 'Compare couriers'}</button>}
          {!p.tracking_no && (
            <More title="Send it another way">
              <Form button="It is sent" save={async (v) => { await send('send', { courier: v.courier, trackingNo: v.number }); await onDone() }}>
                <Field label="Who takes it?" name="courier" required maxLength={60} /><Field label="Tracking number" name="number" maxLength={60} autoComplete="off" />
              </Form>
            </More>
          )}
          <button type="button" className="plain" aria-disabled={busy} onClick={act(async () => { await send('unpack'); await onDone() })}>Unpack it again</button>
        </>
      )}
      {(p.status === 'dispatched' || p.status === 'refused') && can('packing') && (
        <More title="Enter the result by hand">
          <Form button="Save the result" save={async (v) => { await admin.changeParcel(p.id, { status: v.result, ...(v.reason?.trim() && { return_reason: v.reason.trim() }) }); await onDone() }}>
            <p>Shiprocket parcels change by themselves. Use this for other parcels, or when Shiprocket is wrong.</p>
            <Choice label="What happened?" name="result" options={Object.fromEntries(Object.entries(results).filter(([key]) => p.status === 'dispatched' || ['returned', 'lost'].includes(key)))} />
            <Field label="Reason, if it was refused or came back" name="reason" maxLength={300} />
          </Form>
        </More>
      )}
    </section>
  )
}
