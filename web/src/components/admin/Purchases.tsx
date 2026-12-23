import { useState } from 'react'
import { showDate, showKilos, showRupees, toGrams, toPaise, today } from '../../lib/units.ts'
import { Choice, Field, Form, Kilos, Rupees } from '../form.tsx'
import { admin, Facts, go, More, Show, Status, Title, useData, useMe, useRoute } from './parts.tsx'

export function PurchaseList() {
  const { can } = useMe()
  const list = useData(admin.purchases)
  return (
    <>
      <Title>Buying</Title>
      {can('sourcing') && <a className="button" href="#/buying/new">Record a purchase</a>}
      <Show from={list} empty="No purchases yet.">{(all) => (
        <ul className="list">{all.map((p) => (
          <li key={p.id}><a href={`#/buying/${p.id}`}><strong>{p.products?.name}</strong> <Status of={p.status} />
            <p>{p.suppliers?.name} · {showDate(p.bought_on)}</p>
            <p>{showKilos(p.quantity_g)} · {showRupees(p.total_paise)}{p.status !== 'cancelled' && (p.paid_paise >= p.total_paise ? ' · paid' : ' · not fully paid')}</p></a></li>
        ))}</ul>
      )}</Show>
    </>
  )
}

export function Buy() {
  const supplierId = useRoute()[2] ?? ''
  const data = useData(() => Promise.all([admin.suppliers(), admin.products()]))
  const [total, setTotal] = useState<number | null>(null)
  return (
    <>
      <Title back="buying">Record a purchase</Title>
      <Show from={data}>{([suppliers, products]) => {
        const visited = suppliers.filter((s) => s.active && s.visited_on)
        const real = products.filter((p) => !p.is_sample)
        if (!visited.length) return <p>First <a href="#/suppliers">add a supplier</a> and the date you visited them.</p>
        if (!real.length) return <p>There are no products yet. Ask the owner to add one.</p>
        return (
          <Form name="purchase" button="Save purchase"
            onChange={(v) => {
              const [grams, paise] = [toGrams(v.kilos ?? ''), toPaise(v.price ?? '')]
              setTotal(grams && paise ? Math.round((grams * paise) / 1000) : null)
            }}
            save={async (v, requestId) => {
              const supplier = visited.find((s) => s.id === Number(v.supplier))
              const id = await admin.addPurchase({
                supplier_id: Number(v.supplier), product_id: Number(v.product), quantity_g: toGrams(v.kilos ?? ''), price_paise_per_kg: toPaise(v.price ?? ''),
                bought_on: v.bought_on, made_on: v.made_on || null, place: supplier && [supplier.village, supplier.mandal].filter(Boolean).join(', '),
              }, requestId)
              go(`buying/${id}`)
            }}>
            <Field label="Supplier" name="supplier" required defaultValue={visited.some((s) => String(s.id) === supplierId) ? supplierId : visited.length === 1 ? visited[0]?.id : ''}>
              <option value="">Choose</option>{visited.map((s) => <option key={s.id} value={s.id}>{s.name}, {s.village ?? s.mandal}</option>)}
            </Field>
            <Field label="Product" name="product" required defaultValue="">
              <option value="">Choose</option>{real.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Field>
            <Kilos label="Weight (kg)" name="kilos" required />
            <Rupees label="Price per kg (₹)" name="price" required />
            <Field label="Harvest or making date" name="made_on" type="date" max={today()} />
            <Field label="Bought on" name="bought_on" type="date" required max={today()} defaultValue={today()} />
            <p className="total" role="status">{total === null ? '' : <>Total: <strong>{showRupees(total)}</strong></>}</p>
          </Form>
        )
      }}</Show>
    </>
  )
}

export function PurchaseDetail({ id }: { id: number }) {
  const me = useMe()
  const purchase = useData(() => admin.purchase(id), [id])
  return (
    <Show from={purchase}>{(p) => (
      <>
        <Title back="buying">{`Purchase of ${p.products?.name}`}</Title>
        <p><Status of={p.status} /></p>
        <Facts of={{
          Supplier: <a href={`#/suppliers/${p.supplier_id}`}>{p.suppliers?.name}</a>, 'Bought on': showDate(p.bought_on), Place: p.place,
          'Harvest or making date': p.made_on && showDate(p.made_on), Weight: showKilos(p.quantity_g), 'Price per kg': showRupees(p.price_paise_per_kg),
          Total: <strong>{showRupees(p.total_paise)}</strong>, 'Bought by': p.bought_by === me.id ? 'You' : null,
          Paid: p.paid_paise ? `${showRupees(p.paid_paise)} on ${showDate(p.paid_on ?? '')} by ${p.paid_by_method === 'upi' ? 'UPI' : 'bank transfer'}, ${p.paid_reference}` : 'Not yet',
          Batches: p.batches.length ? p.batches.map((b) => <a key={b.id} href={`#/batches/${b.id}`}>{b.batch_no} </a>) : null,
        }} />
        {me.can('sourcing') && p.status !== 'cancelled' && (
          <a className="button" href={`#/receive/${id}`}>{p.status === 'agreed' ? 'The goods have arrived' : 'More goods arrived'}</a>
        )}
        {me.can() && p.status !== 'cancelled' && (
          <More title={p.paid_paise ? 'Correct the payment' : 'Record the payment'}>
            <p className="hint">A failed batch is sent back and not paid for, so pay after the quality check.</p>
            <Form button="Save payment" save={async (v) => {
              await admin.changePurchase(id, { paid_paise: toPaise(v.paid ?? ''), paid_on: v.paid_on, paid_by_method: v.method, paid_reference: v.reference?.trim() })
              await purchase.reload()
            }}>
              <Rupees label="Total paid so far (₹)" name="paid" required />
              <Choice label="How" name="method" options={{ upi: 'UPI', bank: 'Bank transfer' }} value="upi" />
              <Field label="Transaction number" name="reference" required maxLength={100} autoComplete="off" />
              <Field label="Paid on" name="paid_on" type="date" required max={today()} defaultValue={today()} />
            </Form>
          </More>
        )}
        {p.status === 'agreed' && (me.can() || (p.bought_by === me.id && !p.paid_paise)) && (
          <More title="Cancel this purchase">
            <p>Use this if the goods never came. The record stays in the list as cancelled.</p>
            <Form button="Yes, cancel it" save={async () => { await admin.changePurchase(id, { status: 'cancelled' }); await purchase.reload() }}>{null}</Form>
          </More>
        )}
      </>
    )}</Show>
  )
}
