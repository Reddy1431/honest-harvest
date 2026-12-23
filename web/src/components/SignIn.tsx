import { useEffect, useState } from 'react'
import { db, googleIsOn } from '../lib/supabase.ts'
import { Field, Form } from './form.tsx'

// Only a page on this website may follow the login, never an outside address.
const next = () => {
  const wanted = new URLSearchParams(location.search).get('next') ?? ''
  return /^\/(?![/\\])/.test(wanted) ? wanted : '/account'
}

const fail = (error: { code?: string | undefined; message: string } | null) => {
  if (!error) return
  if (error.code === 'over_email_send_rate_limit') throw { code: 'P0001', message: 'Too many emails were sent. Wait an hour and try again' }
  if (error.code === 'email_address_not_authorized') throw { code: 'P0001', message: 'This test site can only send emails to the owner for now' }
  if (error.code === 'otp_expired') throw { code: 'P0001', message: 'This code is wrong or too old. Ask for a new one' }
  throw error
}

export default function SignIn() {
  const [google, setGoogle] = useState(false)
  const [sentTo, setSentTo] = useState('')
  const [problem, setProblem] = useState('')

  useEffect(() => {
    if (new URLSearchParams(location.search + location.hash.replace('#', '&')).has('error')) {
      setProblem('This link is too old or was already used. Ask for a new one.')
    }
    void googleIsOn().then(setGoogle)
    // Also runs after coming back from Google or from the link in the email.
    const { data } = db.auth.onAuthStateChange((_, session) => { if (session) location.replace(next()) })
    return () => data.subscription.unsubscribe()
  }, [])

  const returnTo = () => `${location.origin}/login?next=${encodeURIComponent(next())}`

  if (sentTo) {
    return (
      <>
        <h1>Check your email</h1>
        <p>We sent a sign-in link to <strong>{sentTo}</strong>. Open it on this phone. If the email shows a 6-digit code, you can type it here instead.</p>
        <Form button="Sign in with the code" save={async ({ code = '' }) => fail((await db.auth.verifyOtp({ email: sentTo, token: code.trim(), type: 'email' })).error)}>
          <Field label="Code from the email" name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="\s*[0-9]{6,8}\s*" help="Enter the 6 digits from the email" />
        </Form>
        <button type="button" className="plain" onClick={() => setSentTo('')}>Use another email</button>
      </>
    )
  }
  return (
    <>
      <h1>Sign in</h1>
      <p>No password needed. New here? This also creates your account.</p>
      {problem && <p role="alert" className="error box">{problem}</p>}
      {google && (
        <>
          <button type="button" className="light" onClick={() => void db.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: returnTo() } })}>
            Continue with Google
          </button>
          <p className="or">or</p>
        </>
      )}
      <Form button="Email me a sign-in link" save={async ({ email = '' }) => {
        fail((await db.auth.signInWithOtp({ email: email.trim(), options: { emailRedirectTo: returnTo() } })).error)
        setSentTo(email.trim())
      }}>
        <Field label="Email" name="email" type="email" required autoComplete="email" help="Enter an email like name@example.com" />
      </Form>
    </>
  )
}
