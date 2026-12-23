import { useState } from 'react'
import type { Supplier } from '../../lib/admin.ts'
import { showDate, showRupees, today } from '../../lib/units.ts'
import { Choice, Field, Form, Phone, Tick, type Values } from '../form.tsx'
import { admin, Checks, Documents, Facts, go, More, Show, Status, Title, Upload, useData, useMe } from './parts.tsx'

const kinds = { farmer: 'Farmer', fpo: 'Farmer group (FPO)', maker: 'Maker' }
const place = (s: Pick<Supplier, 'village' | 'mandal' | 'district'>) => [s.village, s.mandal, s.district].filter(Boolean).join(', ')

export function SupplierList() {
  const { can } = useMe()
  const [search, setSearch] = useState('')
  const list = useData(admin.suppliers)
  return (
    <>
      <Title>Suppliers</Title>
      {can('sourcing') && <a className="button" href="#/suppliers/new">Add a supplier</a>}
      <Show from={list} empty="No suppliers yet. Add the first farmer or maker you visited.">{(all) => (
        <>
          <Field label="Search" type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
          <ul className="list">
            {all.filter((s) => `${s.name} ${place(s)}`.toLowerCase().includes(search.trim().toLowerCase())).map((s) => (
              <li key={s.id}><a href={`#/suppliers/${s.id}`}><strong>{s.name}</strong>
                <p>{kinds[s.kind]} · {place(s)}</p>
                {!s.active ? <p>Not used any more</p> : !s.visited_on && <p className="warn">Not visited yet, so we cannot buy</p>}</a></li>
            ))}
          </ul>
        </>
      )}</Show>
    </>
  )
}

const toRow = (v: Values) => ({
  name: v.name?.trim(), kind: v.kind, phone: v.phone?.trim() || null, village: v.village?.trim() || null, mandal: v.mandal?.trim(),
  district: v.district?.trim(), state: v.state, visited_on: v.visited_on || null, fssai_number: v.fssai_number?.trim() || null,
  show_name: v.show_name === 'yes', notes: v.notes?.trim() || null,
})

function Fields({ of: s }: { of?: Supplier }) {
  return (
    <>
      <Field label="Name" name="name" required maxLength={100} defaultValue={s?.name} />
      <Choice label="Who are they?" name="kind" options={kinds} value={s?.kind ?? 'farmer'} />
      <Phone label="Mobile number" name="phone" defaultValue={s?.phone ?? ''} />
      <Field label="Village" name="village" maxLength={100} defaultValue={s?.village ?? ''} />
      <Field label="Mandal" name="mandal" required maxLength={100} defaultValue={s?.mandal} />
      <Field label="District" name="district" required maxLength={100} defaultValue={s?.district} />
      <Field label="State" name="state" required defaultValue={s?.state ?? 'Andhra Pradesh'}>
        {['Andhra Pradesh', 'Telangana', 'Karnataka', 'Tamil Nadu', 'Odisha', 'Maharashtra', 'Kerala', 'Chhattisgarh'].map((state) => <option key={state}>{state}</option>)}
      </Field>
      <Field label="Date of our visit" name="visited_on" type="date" max={today()} hint="We can buy only after a visit." defaultValue={s?.visited_on ?? ''} />
      <More title="More details" open={Boolean(s)}>
        <Field label="FSSAI number" name="fssai_number" inputMode="numeric" pattern="[0-9]{14}" help="Enter the 14 digits" hint="Makers of oil, pickles and sweets need one." defaultValue={s?.fssai_number ?? ''} />
        <Field label="Notes" name="notes" rows={3} maxLength={1000} defaultValue={s?.notes ?? ''} />
        <Tick label="They agree to show their name on the pack" name="show_name" defaultChecked={s?.show_name} />
      </More>
    </>
  )
}

export const SupplierForm = () => (
  <>
    <Title back="suppliers">Add a supplier</Title>
    <Form name="supplier" button="Save supplier" save={async (v, requestId) => go(`suppliers/${await admin.addSupplier(toRow(v), requestId)}`)}><Fields /></Form>
  </>
)

export function SupplierDetail({ id }: { id: number }) {
  const { can } = useMe()
  const [editing, setEditing] = useState(false)
  const supplier = useData(() => admin.supplier(id), [id])
  const purchases = useData(() => admin.purchasesFrom(id), [id])
  const checks = useData(() => admin.checksOf('supplier_id', id), [id])
  return (
    <Show from={supplier}>{(s) => (
      <>
        <Title back="suppliers">{s.name}</Title>
        {editing ? (
          <>
            <Form button="Save changes" save={async (v) => { await admin.changeSupplier(id, toRow(v)); setEditing(false); await supplier.reload() }}><Fields of={s} /></Form>
            <button type="button" className="plain" onClick={() => setEditing(false)}>Cancel</button>
          </>
        ) : (
          <>
            <Facts of={{
              Type: kinds[s.kind], Place: `${place(s)}, ${s.state}`, Mobile: s.phone && <a href={`tel:${s.phone}`}>{s.phone}</a>,
              Visited: s.visited_on ? showDate(s.visited_on) : 'Not yet. We cannot buy before a visit.', FSSAI: s.fssai_number,
              'Name on the pack': s.show_name ? 'Yes, they agreed' : 'No', Notes: s.notes, Used: s.active ? null : 'Not used any more',
            }} />
            {can('sourcing') && (
              <div className="row">
                {s.active && s.visited_on && <a className="button" href={`#/buying/new/${id}`}>Buy from them</a>}
                <button type="button" className="light" onClick={() => setEditing(true)}>Edit</button>
                <button type="button" className="light" onClick={() => void admin.changeSupplier(id, { active: !s.active }).then(supplier.reload)}>{s.active ? 'Stop using' : 'Use again'}</button>
              </div>
            )}
          </>
        )}
        <h2>Papers</h2>
        <Documents paths={s.documents} name="Paper" />
        {can('sourcing')
          ? <Upload label="Add a photo or PDF" pdf bucket="documents" folder={`suppliers/${id}`}
              onDone={async (path) => { await admin.changeSupplier(id, { documents: [...s.documents, path] }); await supplier.reload() }} />
          : !s.documents.length && <p className="empty">No papers yet.</p>}
        <h2>What we bought</h2>
        <Show from={purchases} empty="Nothing yet.">{(all) => (
          <ul className="list">{all.map((p) => (
            <li key={p.id}><a href={`#/buying/${p.id}`}><strong>{p.products?.name}</strong> <Status of={p.status} />
              <p>{showDate(p.bought_on)} · {showRupees(p.price_paise_per_kg)} per kg</p></a></li>
          ))}</ul>
        )}</Show>
        <h2>Quality so far</h2>
        <Show from={checks} empty="No checks yet.">{(all) => <Checks of={all} />}</Show>
      </>
    )}</Show>
  )
}
