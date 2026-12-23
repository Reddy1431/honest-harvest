// The second step of the login: a 6-digit code from an authenticator app.
import { useEffect, useState } from 'react'
import { explain } from '../../lib/errors.ts'
import { db } from '../../lib/supabase.ts'
import { Field, Form } from '../form.tsx'

const checkCode = async (factorId: string, code: string) => {
  const { error } = await db.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, '') })
  if (error) throw error.code === 'mfa_verification_failed' ? { code: 'P0001', message: 'This code is not right. Use the newest code in the app' } : error
}
const CodeField = () => (
  <Field label="6-digit code" name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="\s*[0-9]{3}\s?[0-9]{3}\s*" help="Enter the 6 digits from the app" />
)

export function EnterCode({ onDone }: { onDone: () => void }) {
  return (
    <>
      <h1>Two-step login</h1>
      <p>Open your authenticator app and enter the code for Honest Harvest.</p>
      <Form button="Continue" save={async ({ code = '' }) => {
        const { data, error } = await db.auth.mfa.listFactors()
        if (error) throw error
        // With two authenticators, the code may come from either one.
        let problem: unknown
        for (const factor of data.totp) {
          try { await checkCode(factor.id, code); return onDone() } catch (failed) { problem = failed }
        }
        throw problem
      }}><CodeField /></Form>
    </>
  )
}

export function AddAuthenticator({ onDone, first }: { onDone: () => void; first?: boolean }) {
  const [app, setApp] = useState<{ id: string; qr: string; secret: string; uri: string }>()
  const [problem, setProblem] = useState('')
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    void (async () => {
      const { data: old } = await db.auth.mfa.listFactors()
      for (const factor of old?.all ?? []) if (factor.status === 'unverified') await db.auth.mfa.unenroll({ factorId: factor.id })
      const { data, error } = await db.auth.mfa.enroll({ factorType: 'totp', issuer: 'Honest Harvest', friendlyName: `Phone ${new Date().toISOString().slice(0, 16)}` })
      if (error) setProblem(explain(error))
      else setApp({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret, uri: data.totp.uri })
    })()
  }, [])

  return (
    <>
      <h1>{first ? 'Set up two-step login' : 'Add a second authenticator'}</h1>
      <p>{first
        ? 'Staff need a code from an authenticator app, so that nobody can get in with only your email. Any authenticator app works, for example Google Authenticator.'
        : 'Add another phone or app. If you lose one, you can still get in with the other.'}</p>
      {problem && <p role="alert" className="error box">{problem}</p>}
      {!app && !problem && <p role="status">Loading…</p>}
      {app && (
        <>
          <ol>
            <li>On this phone, press <a href={app.uri}>Add to my authenticator app</a>. From another device, scan this code:<br />
              <img src={app.qr} alt="QR code for the authenticator app" width="200" height="200" /></li>
            <li>If neither works, type this key into the app: <code>{app.secret}</code>{' '}
              <button type="button" className="plain" onClick={() => void navigator.clipboard.writeText(app.secret).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy the key'}</button></li>
            <li>Enter the code that the app shows.</li>
          </ol>
          <Form button="Finish" save={async ({ code = '' }) => { await checkCode(app.id, code); onDone() }}><CodeField /></Form>
        </>
      )}
    </>
  )
}
