// Saved addresses. On the account page they are a list; at checkout one of them is chosen.
import { useEffect, useState } from 'react'
import { read } from '../lib/admin.ts'
import { explain } from '../lib/errors.ts'
import { db } from '../lib/supabase.ts'
import { Field, Form, Phone, type Values } from './form.tsx'

export type Address = { id: number; name: string; phone: string; line1: string; line2: string | null; city: string; state: string; pincode: string }
export const states = ['Andhra Pradesh', 'Telangana', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh', 'Jharkhand', 'Karnataka',
  'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha', 'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Jammu and Kashmir', 'Ladakh', 'Lakshadweep', 'Puducherry']

const toRow = (v: Values) => ({
  name: v.name?.trim(), phone: v.phone?.trim(), line1: v.line1?.trim(), line2: v.line2?.trim() || null, city: v.city?.trim(), state: v.state, pincode: v.pincode?.replace(/\s/g, ''),
})

export default function Addresses({ onChoose }: { onChoose?: (address: Address | undefined) => void }) {
  const [all, setAll] = useState<Address[]>()
  const [chosen, setChosen] = useState<number>()
  const [editing, setEditing] = useState<Address | 'new'>()
  const [problem, setProblem] = useState('')

  const load = async (wanted?: number) => {
    try {
      const list = await read<Address[]>(db.from('addresses').select('*').order('id', { ascending: false }).limit(20))
      setAll(list)
      choose(list.find((address) => address.id === (wanted ?? chosen)) ?? list[0])
    } catch (error) {
      setProblem(explain(error))
    }
  }
  const choose = (address?: Address) => { setChosen(address?.id); onChoose?.(address) }
  useEffect(() => { void load() }, [])

  const save = async (v: Values) => {
    const { id } = await read<{ id: number }>(editing && editing !== 'new'
      ? db.from('addresses').update(toRow(v)).eq('id', editing.id).select('id').single()
      : db.from('addresses').insert(toRow(v)).select('id').single())
    setEditing(undefined)
    await load(id)
  }
  const remove = async (id: number) => {
    const { error } = await db.from('addresses').delete().eq('id', id)
    if (error) setProblem(explain(error))
    else await load()
  }

  if (problem) return <div role="alert" className="box"><p>{problem}</p><button type="button" onClick={() => { setProblem(''); void load() }}>Try again</button></div>
  if (!all) return <p role="status">Loading your addresses…</p>
  const current = editing === 'new' ? undefined : editing
  if (editing || (onChoose && !all.length)) {
    return (
      <Form key={current?.id ?? 'new'} {...(!current && { name: 'address' })} button="Save address" save={save}>
        <Field label="Name" name="name" required autoComplete="name" maxLength={100} defaultValue={current?.name} />
        <Phone label="Mobile number" name="phone" required autoComplete="tel" hint="The courier calls this number." defaultValue={current?.phone} />
        <Field label="Pincode" name="pincode" required inputMode="numeric" autoComplete="postal-code" pattern="\s*[1-9][0-9]{2}\s?[0-9]{3}\s*" help="Enter the 6 digits" defaultValue={current?.pincode} />
        <Field label="House, street" name="line1" required autoComplete="address-line1" maxLength={200} defaultValue={current?.line1} />
        <Field label="Area or landmark" name="line2" autoComplete="address-line2" maxLength={200} defaultValue={current?.line2 ?? ''} />
        <Field label="Town or city" name="city" required autoComplete="address-level2" maxLength={100} defaultValue={current?.city} />
        <Field label="State" name="state" required autoComplete="address-level1" defaultValue={current?.state ?? 'Andhra Pradesh'}>{states.map((state) => <option key={state}>{state}</option>)}</Field>
        {all.length > 0 && <button type="button" className="plain" onClick={() => setEditing(undefined)}>Cancel</button>}
      </Form>
    )
  }
  return (
    <>
      {!all.length && <p>No saved addresses.</p>}
      <ul className="basket">
        {all.map((address) => {
          const text = <><strong>{address.name}</strong><br />{[address.line1, address.line2, address.city, `${address.state} ${address.pincode}`].filter(Boolean).join(', ')}<br />{address.phone}</>
          return (
            <li key={address.id}>
              {onChoose ? <label className="pick"><input type="radio" name="address" checked={chosen === address.id} onChange={() => choose(address)} /><span>{text}</span></label> : <p>{text}</p>}
              <div className="row">
                <button type="button" className="plain" onClick={() => setEditing(address)}>Edit<span className="unseen"> the address of {address.name}</span></button>
                {!onChoose && <button type="button" className="plain" onClick={() => void remove(address.id)}>Remove<span className="unseen"> the address of {address.name}</span></button>}
              </div>
            </li>
          )
        })}
      </ul>
      <button type="button" className="light" onClick={() => setEditing('new')}>Add {all.length ? 'another' : 'an'} address</button>
    </>
  )
}
