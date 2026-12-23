// Quality forms: the five checks for a batch, and lab tests and samples for a batch or a product.
import { useState } from 'react'
import { Choice, Field, Form } from '../form.tsx'
import { admin, More, Show, Upload, useData } from './parts.tsx'

type Done = { onDone: () => Promise<unknown> }
const refuse = (message: string) => { throw { code: 'P0001', message } }
const points = { smell_ok: 'Smell', moisture_ok: 'Dryness', dirt_ok: 'Clean, no dirt or insects', colour_ok: 'Colour', weight_ok: 'Weight' }

export function BatchCheck({ batchId, onDone }: Done & { batchId: number }) {
  const [bad, setBad] = useState(false)
  return (
    <Form name={`check-${batchId}`} button={bad ? 'Fail this batch' : 'Pass this batch'}
      onChange={(v) => setBad(Object.keys(points).some((point) => v[point] === 'no'))}
      save={async (v, requestId) => {
        const answers = Object.fromEntries(Object.keys(points).map((point) => [point, v[point] === 'yes']))
        const reason = v.reason?.trim() || null
        if (bad && !reason) refuse('Write what is wrong with this batch')
        await admin.addCheck({ kind: 'batch', batch_id: batchId, ...answers, result: bad ? 'failed' : 'passed', reason }, requestId)
        await onDone()
      }}>
      {Object.entries(points).map(([name, label]) => <Choice key={name} label={label} name={name} options={{ yes: 'Good', no: 'Bad' }} />)}
      <Field label={bad ? 'What is wrong?' : 'Note'} name="reason" rows={2} maxLength={500} required={bad} hint={bad ? '' : 'If you bought this batch yourself, write why it can pass.'} />
    </Form>
  )
}

export function StopBatch({ batchId, onDone }: Done & { batchId: number }) {
  return (
    <More title="Stop this batch">
      <p>Nobody can buy or pack it any more. Use this when something may be wrong with the food.</p>
      <Form button="Stop it now" save={async ({ reason = '' }, requestId) => {
        await admin.addCheck({ kind: 'batch', batch_id: batchId, result: 'stopped', reason: reason.trim() }, requestId)
        await onDone()
      }}>
        <Field label="Reason" name="reason" required rows={2} maxLength={500} />
      </Form>
    </More>
  )
}

export function LabTest({ of, title, onDone }: Done & { of: { batch_id: number } | { product_id: number }; title: string }) {
  const [report, setReport] = useState('')
  return (
    <More title={title}>
      <Upload label="Add the lab report (photo or PDF)" pdf bucket="documents" folder="lab" onDone={setReport} />
      <Form button="Save lab test" done="Saved" save={async (v, requestId) => {
        if (!report) refuse('Add the lab report first')
        await admin.addCheck({ kind: 'lab', ...of, lab_name: v.lab?.trim(), lab_report: report, result: v.result, reason: v.reason?.trim() || null }, requestId)
        setReport('')
        await onDone()
      }}>
        <Field label="Name of the lab" name="lab" required maxLength={100} />
        <Choice label="Result" name="result" options={{ passed: 'Passed', failed: 'Failed' }} />
        <Field label="Reason or note" name="reason" rows={2} maxLength={500} hint="Needed for a failed test, and to sell a stopped batch again." />
      </Form>
    </More>
  )
}

export function SampleTest({ productId, onDone }: Done & { productId: number }) {
  const suppliers = useData(admin.suppliers)
  return (
    <More title="Record a sample check">
      <p className="hint">Check a small sample before buying a lot.</p>
      <Show from={suppliers} empty="Add a supplier first.">{(all) => (
        <Form button="Save sample check" done="Saved" save={async (v, requestId) => {
          await admin.addCheck({ kind: 'sample', product_id: productId, supplier_id: Number(v.supplier), result: v.result, reason: v.reason?.trim() || null }, requestId)
          await onDone()
        }}>
          <Field label="Supplier" name="supplier" required defaultValue=""><option value="">Choose</option>{all.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Field>
          <Choice label="Result" name="result" options={{ passed: 'Good', failed: 'Not good' }} />
          <Field label="Reason or note" name="reason" rows={2} maxLength={500} hint="Needed if the sample is not good." />
        </Form>
      )}</Show>
    </More>
  )
}
