// Problems that customers report, and the refunds that follow.
import { useState } from 'react'
import type { Problem, Refund } from '../../lib/admin.ts'
import { explain } from '../../lib/errors.ts'
import { ask } from '../../lib/pay.ts'
import { showDate, showRupees } from '../../lib/units.ts'
import { Choice, Field, Form } from '../form.tsx'
import { admin, More, Show, Status, Title, useData, useMe } from './parts.tsx'

const problems: Record<string, string> = { spoiled: 'Spoiled', damaged: 'Damaged', leaking: 'Leaking', wrong: 'Wrong item', missing: 'Missing', illness: 'Someone became ill' }
const Customer = ({ of }: { of: { order_no: string; id: number; ship_name: string; ship_phone: string } | null | undefined }) => {
  const { can } = useMe()
  return of ? <p>{can('packing') ? <a href={`#/orders/${of.id}`}>{of.order_no}</a> : of.order_no}, {of.ship_name}, <a href={`tel:${of.ship_phone}`}>{of.ship_phone}</a></p> : null
}

export function Problems() {
  const list = useData(admin.problems)
  return (
    <>
      <Title>Problems</Title>
      <Show from={list} empty="No problems reported.">{(all) => (
        <>
          {!all.some(({ status }) => status === 'open') && <p className="empty">Every problem is answered.</p>}
          {[...all].sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open')).map((one) => <OneProblem key={one.id} problem={one} onDone={list.reload} />)}
        </>
      )}</Show>
    </>
  )
}

function OneProblem({ problem: p, onDone }: { problem: Problem; onDone: () => Promise<void> }) {
  const photos = useData(() => p.status === 'open' ? admin.documentLinks(p.photos, 'problems') : Promise.resolve([]), [p.id, p.status])
  return (
    <section className="card">
      <strong>{problems[p.problem]}: {p.order_items?.product_name}, {p.order_items?.pack_label} × {p.order_items?.quantity}</strong> <Status of={p.status} />
      <Customer of={p.order_items?.orders} />
      <p>Reported {showDate(p.created_at)}{p.batches && <>, batch <a href={`#/batches/${p.batches.id}`}>{p.batches.batch_no}</a></>}</p>
      {p.status === 'open' && p.problem === 'illness' && p.batches?.status === 'passed' && <p role="alert" className="error box">Stop this batch today. Then call everyone who bought it. The batch page lists them.</p>}
      {p.message && <p>“{p.message}”</p>}
      <Show from={photos}>{(urls) => urls.length > 0 && <ul className="photos">{urls.map((url, index) => <li key={url}><a href={url} target="_blank" rel="noreferrer"><img src={url} alt={`Photo ${index + 1} from the customer`} loading="lazy" /></a></li>)}</ul>}</Show>
      {p.decision_reason && <p>Our answer: {p.decision_reason}</p>}
      {p.status === 'open' && (
        <Form button="Save the decision" save={async (v) => { await admin.decideProblem(p.id, { status: v.status, fault: v.fault, decision_reason: v.reason?.trim() }); await onDone() }}>
          <Choice label="Your decision" name="status" options={{ approved: 'Refund this item', declined: 'No refund' }} />
          <Choice label="Who caused it?" name="fault" options={{ us: 'We did', courier: 'Courier', supplier: 'Supplier' }} />
          <Field label="Answer to the customer" name="reason" required rows={2} maxLength={500} hint="They see this on their order." />
        </Form>
      )}
    </section>
  )
}

export function Refunds() {
  const list = useData(admin.refunds)
  const open = (r: Refund) => ['requested', 'failed', 'approved'].includes(r.status)
  return (
    <>
      <Title>Refunds</Title>
      <Show from={list} empty="No refunds.">{(all) => (
        <>
          {!all.some(open) && <p className="empty">Every refund is done.</p>}
          {[...all].sort((a, b) => Number(open(b)) - Number(open(a))).map((one) => <OneRefund key={one.id} refund={one} onDone={list.reload} />)}
        </>
      )}</Show>
    </>
  )
}

function OneRefund({ refund: r, onDone }: { refund: Refund; onDone: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const online = Boolean(r.payments?.razorpay_payment_id), sending = r.status === 'approved' && Boolean(r.reference)
  const send = async () => {
    if (busy) return
    setBusy(true)
    setProblem('')
    try { await ask('/api/refund', { refundId: r.id }) } catch (error) { setProblem(explain(error)) }
    await onDone()
    setBusy(false)
  }
  return (
    <section className="card">
      <strong>{showRupees(r.amount_paise)}</strong> <Status of={sending ? 'sending' : r.status} />
      <Customer of={r.payments?.orders} />
      <p>{r.reason}</p>
      <p>Asked {showDate(r.created_at)}{r.sent_at && `, sent ${showDate(r.sent_at)}`}{r.reference && `, reference ${r.reference}`}</p>
      {r.note && <p>Note: {r.note}</p>}
      {sending && <p>Razorpay is sending it. This changes by itself.</p>}
      {problem && <p role="alert" className="error box">{problem}</p>}
      {r.status === 'approved' && !r.reference && <p className="warn">Razorpay did not answer. Press the button again. The money goes only once.</p>}
      {['requested', 'failed', 'approved'].includes(r.status) && !sending && (
        <>
          {online ? <button type="button" aria-disabled={busy} onClick={() => void send()}>{busy ? 'Please wait…' : `Send ${showRupees(r.amount_paise)} back`}</button> : (
            <Form button="I have sent the money" save={async (v) => { await admin.changeRefund(r.id, { status: 'sent', paid_by_method: v.method, reference: v.reference?.trim() }); await onDone() }}>
              <p>This order was paid in cash. Ask the customer for their UPI ID, send the money, then record it here.</p>
              <Choice label="How did you send it?" name="method" options={{ upi: 'UPI', bank: 'Bank transfer' }} />
              <Field label="Reference number of the transfer" name="reference" required maxLength={60} autoComplete="off" />
            </Form>
          )}
          {r.status !== 'approved' && (
            <More title="Do not refund"><Form button="Decline this refund" save={async (v) => { await admin.changeRefund(r.id, { status: 'declined', note: v.note?.trim() }); await onDone() }}><Field label="Reason, for our records" name="note" required maxLength={300} /></Form></More>
          )}
        </>
      )}
    </section>
  )
}
