// Small pieces shared by the admin screens.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { type Admin, adminFor, type BatchStatus, type Check, type OrderStatus, type PackedParcel, type Problem, type Refund, type Role } from '../../lib/admin.ts'
import { explain } from '../../lib/errors.ts'
import { shrink } from '../../lib/photo.ts'
import { db } from '../../lib/supabase.ts'
import { showDate } from '../../lib/units.ts'

export const admin: Admin = adminFor(db)

export type Me = { id: string; email: string; roles: Role[] }
export const MeContext = createContext<Me>({ id: '', email: '', roles: [] })
export const useMe = () => {
  const me = useContext(MeContext)
  return { ...me, can: (...roles: Role[]) => me.roles.includes('owner') || roles.some((role) => me.roles.includes(role)) }
}

// The admin panel is one page. The part after # says which screen is open, so the phone's Back button works.
export const go = (path: string) => { location.hash = `#/${path}` }
const current = () => location.hash.replace(/^#\/?/, '').split('/').filter(Boolean)
export function useRoute() {
  const [route, setRoute] = useState(current)
  useEffect(() => {
    const update = () => setRoute(current())
    addEventListener('hashchange', update)
    return () => removeEventListener('hashchange', update)
  }, [])
  return route
}

export function useData<T>(load: () => Promise<T>, watch: unknown[] = []) {
  const [state, setState] = useState<{ data?: T; problem?: string }>({})
  const latest = useRef(0)
  const reload = useCallback(async () => {
    const turn = ++latest.current // ignore an old answer that arrives after a newer one
    try {
      const data = await load()
      if (turn === latest.current) setState({ data })
    } catch (error) {
      if (turn === latest.current) setState({ problem: explain(error) })
    }
  }, watch)
  useEffect(() => { setState({}); void reload() }, [reload])
  return { ...state, reload }
}

type Loaded<T> = { data?: T; problem?: string; reload: () => Promise<void> }
export function Show<T>({ from, empty, children }: { from: Loaded<T>; empty?: string; children: (data: T) => ReactNode }) {
  if (from.problem) return <div role="alert" className="box"><p>{from.problem}</p><button type="button" onClick={from.reload}>Try again</button></div>
  if (from.data === undefined) return <p role="status">Loading…</p>
  if (empty && Array.isArray(from.data) && !from.data.length) return <p className="empty">{empty}</p>
  return children(from.data)
}

export function Title({ children, back }: { children: string; back?: string }) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = `${children} · Honest Harvest admin`
    heading.current?.focus()
    scrollTo(0, 0)
  }, [children])
  return <>{back !== undefined && <a className="back" href={`#/${back}`}>← Back</a>}<h1 ref={heading} tabIndex={-1}>{children}</h1></>
}

const statusText: Record<string, [string, string]> = {
  waiting: ['…', 'Waiting for check'], passed: ['✓', 'Passed'], failed: ['✕', 'Failed'], stopped: ['!', 'Stopped'],
  agreed: ['…', 'On the way'], received: ['✓', 'Arrived'], cancelled: ['✕', 'Cancelled'],
  awaiting_payment: ['…', 'Not paid yet'], confirmed: ['…', 'To pack'], shipped: ['✓', 'On the way'], delivered: ['✓', 'Delivered'], expired: ['✕', 'Closed, not paid'],
  preparing: ['…', 'Packed, not sent'], dispatched: ['✓', 'On the way'], refused: ['!', 'Refused, coming back'], returned: ['✕', 'Came back'], lost: ['✕', 'Lost'],
  open: ['…', 'To decide'], approved: ['✓', 'Approved'], declined: ['✕', 'Declined'], requested: ['…', 'To send'], sending: ['…', 'Being sent'], sent: ['✓', 'Sent'],
  draft: ['…', 'Not on sale yet'], live: ['✓', 'On sale'], hidden: ['✕', 'Hidden'],
}
export const Status = ({ of }: { of: BatchStatus | OrderStatus | PackedParcel['status'] | Problem['status'] | Refund['status'] | 'agreed' | 'received' | 'draft' | 'live' | 'hidden' | 'sending' }) => {
  const [mark, text] = statusText[of] ?? ['', of]
  return <span className={`status ${of}`}><span aria-hidden="true">{mark} </span>{text}</span>
}

export const Facts = ({ of }: { of: Record<string, ReactNode> }) => (
  <dl>{Object.entries(of).filter(([, value]) => value != null && value !== '' && value !== false).map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
)

// A section that stays closed until it is needed, so a screen stays short on a phone.
export const More = ({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) => (
  <details open={open}><summary>{title}</summary>{children}</details>
)

// Uploads at once, so the form itself stays light.
export function Upload({ label, pdf, bucket, folder, onDone }: {
  label: string; pdf?: boolean; bucket: 'photos' | 'documents'; folder: string; onDone: (path: string) => Promise<unknown> | void
}) {
  const [state, setState] = useState('')
  const [problem, setProblem] = useState('')
  const choose = async (input: HTMLInputElement) => {
    const file = input.files?.[0]
    if (!file) return
    setProblem('')
    setState('Uploading…')
    try {
      await onDone(await admin.upload(bucket, folder, await shrink(file), bucket === 'photos' ? await shrink(file, 480) : undefined))
      setState('Uploaded')
    } catch (error) {
      setState('')
      setProblem(explain(error))
    }
    input.value = ''
  }
  return (
    <div className="field">
      <label className="upload">{label}
        <input type="file" accept={pdf ? 'image/*,application/pdf' : 'image/*'} disabled={state === 'Uploading…'} onChange={(event) => void choose(event.currentTarget)} />
      </label>
      <p role="status" className="done">{state}</p>
      {problem && <p role="alert" className="error">{problem}</p>}
    </div>
  )
}

export function Documents({ paths, name = 'Document' }: { paths: string[]; name?: string }) {
  const links = useData(() => admin.documentLinks(paths), [paths.join()])
  if (!paths.length) return null
  return <Show from={links}>{(urls) => <ul className="links">{urls.map((url, index) => <li key={url}><a href={url} target="_blank" rel="noreferrer">{name}{urls.length > 1 ? ` ${index + 1}` : ''}</a></li>)}</ul>}</Show>
}

const kindText = { sample: 'Sample', batch: 'Batch check', lab: 'Lab test' }
export function Checks({ of }: { of: Check[] }) {
  const me = useMe()
  return (
    <ul className="list">
      {of.map((check) => (
        <li key={check.id}>
          <Status of={check.result} /> <strong>{kindText[check.kind]}</strong>
          <p>{[check.products?.name, check.suppliers?.name, check.lab_name, showDate(check.created_at), check.decided_by === me.id && 'decided by you'].filter(Boolean).join(' · ')}</p>
          {check.reason && <p>Reason: {check.reason}</p>}
          {check.lab_report && <Documents paths={[check.lab_report]} name="Lab report" />}
        </li>
      ))}
    </ul>
  )
}
