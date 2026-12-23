import { useState } from 'react'
import type { Batch, BatchStatus } from '../../lib/admin.ts'
import { fromGrams, showDate, showKilos, toGrams, today } from '../../lib/units.ts'
import { Choice, Count, Field, Form, Kilos } from '../form.tsx'
import { admin, Checks, Facts, go, More, Show, Status, Title, useData, useMe } from './parts.tsx'
import { BatchCheck, LabTest, StopBatch } from './Quality.tsx'

const loose = (b: Batch) => b.received_g - b.packed_g - b.wasted_g
export const expired = (b: { expires_on: string | null }) => Boolean(b.expires_on && b.expires_on <= today())

export function BatchList() {
  const [status, setStatus] = useState<BatchStatus | 'all'>('all')
  const list = useData(admin.batches)
  return (
    <>
      <Title>Batches</Title>
      <Show from={list} empty="No batches yet. A batch starts when bought goods arrive.">{(all) => {
        const shown = all.filter((b) => status === 'all' || b.status === status)
        return (
          <>
            <Field label="Show" required value={status} onChange={(event) => setStatus(event.target.value as BatchStatus | 'all')}>
              <option value="all">All batches</option><option value="waiting">Waiting for check</option><option value="passed">Passed</option>
              <option value="failed">Failed</option><option value="stopped">Stopped</option>
            </Field>
            {!shown.length && <p className="empty">No batches like this.</p>}
            <ul className="list">{shown.map((b) => (
              <li key={b.id}><a href={`#/batches/${b.id}`}><strong>{b.batch_no}</strong> <Status of={b.status} />
                <p>{b.products?.name} · {showKilos(b.received_g)}</p>
                {b.expires_on && <p className={expired(b) ? 'error' : ''}>{expired(b) ? 'Expired' : 'Expires'} {showDate(b.expires_on)}</p>}</a></li>
            ))}</ul>
          </>
        )
      }}</Show>
    </>
  )
}

export function Receive({ purchaseId }: { purchaseId: number }) {
  const purchase = useData(() => admin.purchase(purchaseId), [purchaseId])
  return (
    <>
      <Title back={`buying/${purchaseId}`}>Goods arrived</Title>
      <Show from={purchase}>{(p) => (
        <>
          <p>{p.products?.name} from {p.suppliers?.name}, {showKilos(p.quantity_g)} bought.</p>
          <Form name={`receive-${purchaseId}`} button="Save and get a batch number" save={async (v, requestId) => go(`batches/${await admin.addBatch({
            purchase_id: p.id, product_id: p.product_id, received_g: toGrams(v.kilos ?? ''), received_on: v.received_on,
            made_on: v.made_on || null, expires_on: v.expires_on, location: v.location?.trim() || null,
          }, requestId)}`)}>
            <Kilos label="Weight that arrived (kg)" name="kilos" required defaultValue={fromGrams(p.quantity_g)} />
            <Field label="Harvest or making date" name="made_on" type="date" max={today()} defaultValue={p.made_on ?? ''} />
            <Field label="Expiry date" name="expires_on" type="date" required min={today(1)} />
            <Field label="Arrived on" name="received_on" type="date" required max={today()} defaultValue={today()} />
            <Field label="Where is it kept?" name="location" maxLength={100} />
          </Form>
        </>
      )}</Show>
    </>
  )
}

export function BatchDetail({ id }: { id: number }) {
  const { can } = useMe()
  const batch = useData(() => admin.batch(id), [id])
  const stock = useData(() => admin.stockOf(id), [id])
  const checks = useData(() => can('sourcing', 'quality') ? admin.checksOf('batch_id', id) : Promise.resolve([]), [id])
  const reload = () => Promise.all([batch.reload(), stock.reload(), checks.reload()])
  return (
    <Show from={batch}>{(b) => (
      <>
        <Title back="batches">{`Batch ${b.batch_no}`}</Title>
        <p><Status of={b.status} /> {expired(b) && <span className="error">Expired, so it cannot be sold</span>}</p>
        <Facts of={{
          Product: <a href={`#/products/${b.product_id}`}>{b.products?.name}</a>, 'Arrived on': showDate(b.received_on), 'Harvest or making date': b.made_on && showDate(b.made_on),
          Expires: b.expires_on ? showDate(b.expires_on) : 'Not set', Arrived: showKilos(b.received_g), 'Not packed yet': showKilos(loose(b)),
          Lost: b.wasted_g > 0 && showKilos(b.wasted_g), 'Kept at': b.location, Purchase: can('sourcing', 'quality') && <a href={`#/buying/${b.purchase_id}`}>See the purchase</a>,
        }} />
        {b.status === 'waiting' && (can('quality')
          ? <><h2>Quality check</h2><BatchCheck batchId={id} onDone={reload} /></>
          : <p className="box">This batch cannot be packed or sold until the quality check is passed.</p>)}
        {can('quality') && (b.status === 'waiting' || b.status === 'passed') && <StopBatch batchId={id} onDone={reload} />}
        {can('quality') && <LabTest of={{ batch_id: id }} title={b.status === 'failed' || b.status === 'stopped' ? 'New lab test, to sell it again' : 'Record a lab test for this batch'} onDone={reload} />}
        <Packs batch={b} stock={stock} onDone={reload} />
        {(can('quality', 'packing') || b.status === 'waiting') && (
          <More title="Change the place, expiry or lost food">
            <Form button="Save changes" save={async (v) => {
              await admin.changeBatch(id, { location: v.location?.trim() || null, expires_on: v.expires_on, wasted_g: toGrams(v.wasted ?? '') })
              await reload()
            }}>
              <Field label="Where is it kept?" name="location" maxLength={100} defaultValue={b.location ?? ''} />
              <Field label="Expiry date" name="expires_on" type="date" required max={b.status === 'waiting' ? undefined : b.expires_on ?? undefined}
                hint={b.status === 'waiting' ? '' : 'After the check it can only be earlier.'} defaultValue={b.expires_on ?? ''} />
              <Kilos label="Total lost before packing (kg)" name="wasted" required defaultValue={fromGrams(b.wasted_g)} />
            </Form>
          </More>
        )}
        {can('quality') && <Buyers batchId={id} stopped={b.status === 'stopped'} />}
        {can('sourcing', 'quality') && <><h2>Checks</h2><Show from={checks} empty="No checks yet.">{(all) => <Checks of={all} />}</Show></>}
      </>
    )}</Show>
  )
}

function Buyers({ batchId, stopped }: { batchId: number; stopped: boolean }) {
  const list = useData(() => admin.buyers(batchId), [batchId, stopped])
  return (
    <>
      <h2>Who bought it</h2>
      {stopped && <p className="box">Call everyone whose parcel has left. Do not send the others: choose another batch on the order.</p>}
      <Show from={list} empty="Nobody has bought from this batch.">{(all) => (
        <ul className="list">{all.map((buyer) => (
          <li key={`${buyer.order_id} ${buyer.product}`}><strong>{buyer.order_no}</strong> <Status of={buyer.order_status} />
            <p>{buyer.name ?? 'Account closed'}{buyer.phone && <>, <a href={`tel:${buyer.phone}`}>{buyer.phone}</a></>}{buyer.email && <>, <a href={`mailto:${buyer.email}`}>{buyer.email}</a></>}</p>
            <p>{buyer.product} × {buyer.packs}, ordered {showDate(buyer.ordered_at)}</p></li>
        ))}</ul>
      )}</Show>
    </>
  )
}

function Packs({ batch: b, stock, onDone }: { batch: Batch; stock: ReturnType<typeof useData<Awaited<ReturnType<typeof admin.stockOf>>>>; onDone: () => Promise<unknown> }) {
  const { can } = useMe()
  const product = useData(() => admin.product(b.product_id), [b.product_id])
  const ready = b.status === 'passed' && !expired(b)
  return (
    <>
      <h2>Packs</h2>
      <Show from={stock} empty="No packs yet.">{(all) => (
        <ul className="list">{all.map((s) => (
          <li key={s.pack_size_id}><strong>{s.pack_sizes?.label}</strong>
            <p>{[`${s.available} ready to sell`, s.held > 0 && `${s.held} held for payment`, s.awaiting_check > 0 && `${s.awaiting_check} returned, not checked`].filter(Boolean).join(' · ')}</p></li>
        ))}</ul>
      )}</Show>
      <Show from={product}>{(p) => {
        const sizes = p.pack_sizes.filter((size) => size.active).sort((a, z) => a.net_weight_g - z.net_weight_g)
        const pick = <Choice label="Pack size" name="size" options={Object.fromEntries(sizes.map((size) => [size.id, size.label]))} value={sizes.length === 1 ? String(sizes[0]?.id) : undefined} />
        const packed = stock.data?.filter((s) => s.available > 0)
        const returned = stock.data?.filter((s) => s.awaiting_check > 0)
        const pickPacked = <Choice label="Pack size" name="size" options={Object.fromEntries((packed ?? []).map((s) => [s.pack_size_id, `${s.pack_sizes?.label} (${s.available})`]))} />
        const move = (kind: string) => async (v: Record<string, string>, requestId: string) => {
          await admin.move({ batch_id: b.id, pack_size_id: Number(v.size), kind, packs: Number(v.packs), reason: v.reason?.trim() || null }, requestId)
          await onDone()
        }
        return (
          <>
            {can('packing') && ready && loose(b) > 0 && (sizes.length ? (
              <More title="Record packed packs">
                <Form name={`pack-${b.id}`} button="Save packs" done="Saved" save={move('packed')}>{pick}<Count label="How many packs?" name="packs" required /></Form>
              </More>
            ) : <p className="box">Add a pack size to this product first.</p>)}
            {can('quality') && returned && returned.length > 0 && (
              <More title="Check packs that came back" open>
                <Form button="Save the check" done="Saved" save={(v, requestId) => move(v.result ?? '')(v, requestId)}>
                  <Choice label="Pack size" name="size" options={Object.fromEntries(returned.map((s) => [s.pack_size_id, `${s.pack_sizes?.label} (${s.awaiting_check})`]))} />
                  <Count label="How many packs?" name="packs" required />
                  <Choice label="What did you find?" name="result" options={{ ...(ready && { return_passed: 'Sealed and undamaged. Sell it again' }), return_failed: 'Not good. Throw it away' }} />
                  <Field label="What did you see?" name="reason" required maxLength={500} />
                </Form>
              </More>
            )}
            {can('packing', 'quality') && packed && packed.length > 0 && (
              <More title="Throw away packs">
                <Form button="Record as thrown away" done="Saved" save={move('wasted')}>
                  {pickPacked}<Count label="How many packs?" name="packs" required /><Field label="Reason" name="reason" required maxLength={500} />
                </Form>
              </More>
            )}
            {can('packing') && stock.data && stock.data.length > 0 && (
              <More title="Correct the count">
                <Form button="Save the count" done="Saved" save={async (v, requestId) => {
                  const now = (await admin.stockOf(b.id)).find((s) => s.pack_size_id === Number(v.size))?.available ?? 0
                  const packs = Number(v.packs) - now
                  if (packs) await admin.move({ batch_id: b.id, pack_size_id: Number(v.size), kind: 'corrected', packs, reason: v.reason?.trim() }, requestId)
                  await onDone()
                }}>
                  <Choice label="Pack size" name="size" options={Object.fromEntries(stock.data.map((s) => [s.pack_size_id, s.pack_sizes?.label ?? '']))} />
                  <Count label="How many did you count?" name="packs" required hint="Do not count packs that are held for an order." />
                  <Field label="Reason" name="reason" required maxLength={500} />
                </Form>
              </More>
            )}
          </>
        )
      }}</Show>
    </>
  )
}

export function StockList() {
  const list = useData(admin.stock)
  return (
    <>
      <Title>Stock</Title>
      <Show from={list} empty="No packs in stock. Packs appear here after a passed batch is packed.">{(all) => {
        const products = Map.groupBy(all, (s) => `${s.pack_sizes?.products?.name}, ${s.pack_sizes?.label}`)
        return [...products].sort(([a], [z]) => a.localeCompare(z)).map(([name, rows]) => {
          const canSell = rows.filter((s) => s.batches?.status === 'passed' && !expired(s.batches)).reduce((sum, s) => sum + s.available, 0)
          return (
            <section key={name}>
              <h2>{name}</h2>
              <p>{canSell} packs can be sold</p>
              <ul className="list">{rows.sort((a, z) => (a.batches?.expires_on ?? '').localeCompare(z.batches?.expires_on ?? '')).map((s) => (
                <li key={s.batch_id}><a href={`#/batches/${s.batch_id}`}><strong>{s.batches?.batch_no}</strong> {s.batches && s.batches.status !== 'passed' && <Status of={s.batches.status} />}
                  <p>{[`${s.available} ready`, s.held > 0 && `${s.held} held`, s.awaiting_check > 0 && `${s.awaiting_check} returned`].filter(Boolean).join(' · ')}</p>
                  {s.batches?.expires_on && <p className={expired(s.batches) ? 'error' : ''}>{expired(s.batches) ? 'Expired' : 'Expires'} {showDate(s.batches.expires_on)}</p>}</a></li>
              ))}</ul>
            </section>
          )
        })
      }}</Show>
    </>
  )
}
