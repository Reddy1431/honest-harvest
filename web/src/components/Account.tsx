import { useEffect, useState } from 'react'
import { read } from '../lib/admin.ts'
import { clearCart } from '../lib/cart.ts'
import { explain } from '../lib/errors.ts'
import { db } from '../lib/supabase.ts'
import Addresses from './Addresses.tsx'
import { Field, forgetDrafts, Form, Phone } from './form.tsx'

type Profile = { id: number; name: string | null; phone: string | null; email: string | null }

export default function Account() {
  const [profile, setProfile] = useState<Profile>()
  const [staff, setStaff] = useState(false)
  const [problem, setProblem] = useState('')

  useEffect(() => {
    void (async () => {
      const { data: { session } } = await db.auth.getSession()
      if (!session) return location.replace('/login')
      try {
        setProfile(await read<Profile>(db.from('customers').select('id, name, phone, email').eq('user_id', session.user.id).single()))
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
        </>
      )}
      <button type="button" className="plain" onClick={() => void signOut()}>Sign out</button>
    </>
  )
}
