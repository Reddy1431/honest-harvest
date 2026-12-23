import { useEffect, useState } from 'react'
import { read } from '../lib/admin.ts'
import { clearCart } from '../lib/cart.ts'
import { explain } from '../lib/errors.ts'
import { orderPage } from '../lib/order.ts'
import { ask } from '../lib/pay.ts'
import { db } from '../lib/supabase.ts'
import { showDate, showRupees } from '../lib/units.ts'
import Addresses from './Addresses.tsx'
import { Field, forgetDrafts, Form, Phone } from './form.tsx'

type Profile = { id: number; name: string | null; phone: string | null; email: string | null }
type Order = { order_no: string; status: keyof typeof orderStatus; total_paise: number; created_at: string }
const orderStatus = { awaiting_payment: 'Not paid yet', confirmed: 'Being prepared', shipped: 'On its way', delivered: 'Delivered', cancelled: 'Cancelled', expired: 'Closed, not paid' }

export default function Account() {
  const [profile, setProfile] = useState<Profile>()
  const [orders, setOrders] = useState<Order[]>([])
  const [staff, setStaff] = useState(false)
  const [problem, setProblem] = useState('')

  useEffect(() => {
    void (async () => {
      const { data: { session } } = await db.auth.getSession()
      if (!session) return location.replace('/login')
      try {
        setProfile(await read<Profile>(db.from('customers').select('id, name, phone, email').eq('user_id', session.user.id).single()))
        setOrders(await read<Order[]>(db.from('orders').select('order_no, status, total_paise, created_at, customers!inner(user_id)').eq('customers.user_id', session.user.id)
          .neq('status', 'expired').order('id', { ascending: false }).limit(30)))
        setStaff((await read<unknown[]>(db.from('admin_roles').select('role').eq('user_id', session.user.id))).length > 0)
      } catch (error) {
        setProblem(explain(error))
      }
    })()
  }, [])

  const signOut = async () => {
    forgetDrafts()
    clearCart()
    await db.auth.signOut({ scope: 'local' })
    location.replace('/')
  }

  return (
    <>
      <h1>Your account</h1>
      {problem && <p role="alert" className="error box">{problem}</p>}
      {!profile && !problem && <p role="status">Loading…</p>}
      {profile && (
        <>
          <p>Signed in as <strong>{profile.email}</strong></p>
          {staff && <p><a href="/admin/">Open the admin panel</a></p>}
          <h2>Your orders</h2>
          {!orders.length && <p>No orders yet.</p>}
          <ul className="basket">
            {orders.map((order) => (
              <li key={order.order_no}>
                <div><a href={orderPage(order.order_no)}>{order.order_no}</a><p>{showDate(order.created_at)}, {orderStatus[order.status]}</p></div>
                <strong>{showRupees(order.total_paise)}</strong>
              </li>
            ))}
          </ul>
          <h2>Your details</h2>
          <Form button="Save" done="Saved" save={async ({ name = '', phone = '' }) => {
            const saved = { name: name.trim(), phone: phone.trim() || null }
            await read(db.from('customers').update(saved).eq('id', profile.id).select('id').single())
            setProfile({ ...profile, ...saved })
          }}>
            <Field key={`n${profile.name}`} label="Name" name="name" required autoComplete="name" maxLength={100} defaultValue={profile.name ?? ''} />
            <Phone key={`p${profile.phone}`} label="Mobile number" name="phone" autoComplete="tel" defaultValue={profile.phone ?? ''} />
          </Form>
          <h2>Addresses</h2>
          <Addresses />
          <h2>More</h2>
          <p><a href="/wishlist">Saved food</a></p>
          <details><summary>Close my account</summary>
            <Form button="Close my account now" save={async () => { await ask('/api/close-account', {}); await signOut() }}>
              <p>We erase your name, phone number, email, addresses, cart and saved food. This cannot be undone. Past orders and invoices stay, because the law asks us to keep them.</p>
            </Form>
          </details>
        </>
      )}
      <button type="button" className="plain" onClick={() => void signOut()}>Sign out</button>
    </>
  )
}
