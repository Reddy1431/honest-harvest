// Form parts shared by every screen: labels, error messages, and forms that survive a lost connection.
import { type ComponentProps, type ReactNode, type SubmitEvent, type SyntheticEvent, useEffect, useId, useRef, useState } from 'react'
import { explain } from '../lib/errors.ts'

export type Values = Record<string, string>
type Draft = { id: string; values: Values }
const draftKey = (name: string) => `draft:${name}`
const newDraft = (): Draft => ({ id: crypto.randomUUID(), values: {} })
const readDraft = (name: string): Draft => {
  try { return JSON.parse(localStorage.getItem(draftKey(name)) ?? '') } catch { return newDraft() }
}
export const forgetDrafts = () => Object.keys(localStorage).filter((key) => key.startsWith('draft:')).forEach((key) => localStorage.removeItem(key))

type FormProps = {
  name?: string // with a name, what was typed is kept on the phone until it is saved
  button: string
  save: (values: Values, requestId: string) => Promise<unknown>
  done?: string
  onChange?: (values: Values) => void
  children: ReactNode
}
export function Form({ name, button, save, done, onChange, children }: FormProps) {
  const form = useRef<HTMLFormElement>(null)
  const draft = useRef<Draft>(newDraft())
  const saving = useRef(false)
  const [ready, setReady] = useState(false) // before this, the browser would send the form by itself and show it in the address
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [message, setMessage] = useState('')
  const valuesOf = (el: HTMLFormElement) =>
    Object.fromEntries([...new FormData(el)].filter((entry): entry is [string, string] => typeof entry[1] === 'string'))

  useEffect(() => {
    setReady(true)
    if (!form.current) return
    if (name) {
      draft.current = readDraft(name)
      for (const [field, value] of Object.entries(draft.current.values)) {
        const input = form.current.elements.namedItem(field)
        if (input instanceof HTMLInputElement && input.type === 'checkbox') input.checked = true
        else if (input && 'value' in input) input.value = value
      }
    }
    onChange?.(valuesOf(form.current))
  }, [name])

  const changed = (event: SyntheticEvent<HTMLFormElement>) => {
    const values = valuesOf(event.currentTarget)
    setMessage('')
    setProblem('')
    onChange?.(values)
    if (name) localStorage.setItem(draftKey(name), JSON.stringify({ ...draft.current, values }))
  }
  const submit = async (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const el = event.currentTarget
    if (saving.current) return
    setProblem('')
    setMessage('')
    if (!el.checkValidity()) return el.querySelector<HTMLElement>('input:invalid, select:invalid, textarea:invalid')?.focus()
    saving.current = true
    setBusy(true)
    try {
      await save(valuesOf(el), draft.current.id)
      if (name) localStorage.removeItem(draftKey(name))
      draft.current = newDraft()
      if (done) {
        el.reset()
        setMessage(done)
      }
    } catch (error) {
      setProblem(explain(error))
    } finally {
      saving.current = false
      setBusy(false)
    }
  }

  return (
    <form ref={form} noValidate onSubmit={submit} onChange={changed}>
      {children}
      {problem && <p role="alert" className="error box">{problem}</p>}
      <button type="submit" disabled={!ready} aria-disabled={busy}>{busy ? 'Saving…' : button}</button>
      <p role="status" className="done">{message}</p>
    </form>
  )
}

type Input = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
const complaint = (el: Input, label: string, help: string) => {
  if (el.validity.valueMissing) return label.endsWith('?') ? 'Answer this question.' : `${label.replace(/ \(.*/, '')} is needed.`
  if (el.validity.rangeOverflow && el.getAttribute('type') === 'date') return 'This date is too late.'
  if (el.validity.rangeUnderflow && el.getAttribute('type') === 'date') return 'This date is too early.'
  return help || el.validationMessage
}

type FieldProps = { label: string; hint?: string; help?: string; rows?: number; children?: ReactNode } & Omit<ComponentProps<'input'>, 'children'>
// With "children" it is a list to choose from, with "rows" a large text box, and otherwise one line.
export function Field({ label, hint, help = '', rows, children, ...input }: FieldProps) {
  const id = useId()
  const [error, setError] = useState('')
  const check = (el: Input) => setError(el.validity.valid ? '' : complaint(el, label, help))
  const shared = {
    id,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') || undefined,
    onBlur: (event: { currentTarget: Input }) => { if (event.currentTarget.value || error) check(event.currentTarget) },
    onInvalid: (event: { preventDefault: () => void; currentTarget: Input }) => { event.preventDefault(); check(event.currentTarget) },
  }
  return (
    <div className="field">
      <label htmlFor={id}>{label}{!input.required && <small> (optional)</small>}</label>
      {hint && <p id={`${id}-hint`} className="hint">{hint}</p>}
      {children
        ? <select {...(input as ComponentProps<'select'>)} {...shared}>{children}</select>
        : rows
          ? <textarea rows={rows} {...(input as ComponentProps<'textarea'>)} {...shared} />
          : <input {...input} {...shared} />}
      {error && <p id={`${id}-error`} className="error">{error}</p>}
    </div>
  )
}

const number = { inputMode: 'decimal', autoComplete: 'off' } as const
export const Kilos = (props: FieldProps) => <Field {...number} pattern="[0-9,]{1,11}(\.[0-9]{1,3})?" help="Enter a number, for example 12.5" {...props} />
export const Rupees = (props: FieldProps) => <Field {...number} pattern="[0-9,]{1,11}(\.[0-9]{1,2})?" help="Enter rupees, for example 82 or 82.50" {...props} />
export const Count = (props: FieldProps) => <Field inputMode="numeric" autoComplete="off" pattern="[0-9]{1,6}" help="Enter a whole number" {...props} />
export const Phone = (props: FieldProps) => <Field type="tel" autoComplete="off" pattern="(\+91)?[ \-]?[6-9][0-9 \-]{9,12}" help="Enter a 10-digit mobile number" {...props} />

export function Choice({ label, name, options, value, required = true }: { label: string; name: string; options: Record<string, string>; value?: string | undefined; required?: boolean }) {
  const id = useId()
  const [error, setError] = useState('')
  return (
    <fieldset aria-describedby={error ? id : undefined}>
      <legend>{label}</legend>
      <div className="choices">
        {Object.entries(options).map(([key, text]) => (
          <label key={key}>
            <input type="radio" name={name} value={key} required={required} defaultChecked={value === key}
              onChange={() => setError('')} onInvalid={(event) => { event.preventDefault(); setError(`Choose an answer for "${label}".`) }} />
            <span>{text}</span>
          </label>
        ))}
      </div>
      {error && <p id={id} className="error">{error}</p>}
    </fieldset>
  )
}

export const Tick = ({ label, ...input }: { label: ReactNode } & Omit<ComponentProps<'input'>, 'label'>) => (
  <label className="tick"><input type="checkbox" value="yes" {...input} /><span>{label}</span></label>
)
