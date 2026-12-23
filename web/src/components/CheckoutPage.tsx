import { type SubmitEvent, useEffect, useRef, useState } from 'react'
import { read } from '../lib/admin.ts'
import { type Cart, clearCart, getCart, syncCart } from '../lib/cart.ts'
import { explain } from '../lib/errors.ts'
import { orderPage } from '../lib/order.ts'
import { ask, pay } from '../lib/pay.ts'
import { db } from '../lib/supabase.ts'
import { showDate, showRupees } from '../lib/units.ts'
import Addresses, { type Address } from './Addresses.tsx'
import { Choice } from './form.tsx'

type Quote = {
  lines: { pack: number; name: string; label: string; quantity: number; line_paise: number; made_to_order: boolean }[]
  items_paise: number; discount_paise: number; coupon_problem: string | null; delivery_paise: number | null; total_paise: number | null; problem: string | null
  expected_on: string | null; made_to_order_expected_on: string | null; cod: boolean; cod_max_paise: number | null
}
const toItems = (cart: Cart) => Object.entries(cart).map(([pack, quantity]) => ({ pack: Number(pack), quantity }))

// The same order sent again after a lost connection keeps its number, so our server makes it only once. Any change gives a new number.
const requestIdFor = (order: object) => {
  const about = JSON.stringify(order)
  let saved: { about: string; id: string } | null = null
  try { saved = JSON.parse(localStorage.getItem('checkout') ?? 'null') } catch { /* start again */ }
  if (saved?.about !== about) saved = { about, id: crypto.randomUUID() }
  localStorage.setItem('checkout', JSON.stringify(saved))
  return saved.id
}

export default function CheckoutPage({ online }: { online: boolean }) {
  const [cart, setCart] = useState<Cart>()
  const [address, setAddress] = useState<Address>()
  const [coupon, setCoupon] = useState('')
  const [quote, setQuote] = useState<Quote>()
  const [method, setMethod] = useState<'razorpay' | 'cod'>(online ? 'razorpay' : 'cod')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const sending = useRef(false)
  const latest = useRef(0)

  const start = async () => {
    setProblem('')
    try {
      const { data: { session } } = await db.auth.getSession()
      if (!session) return location.replace('/login?next=/checkout')
      // An order that was not finished is settled first, so nobody pays twice.
      const unpaid = await read<{ order_no: string }[]>(db.from('orders').select('order_no, customers!inner(user_id)')
        .eq('customers.user_id', session.user.id).eq('status', 'awaiting_payment').order('id', { ascending: false }).limit(1))
      if (unpaid[0]) return location.replace(orderPage(unpaid[0].order_no))
      await syncCart(db, session.user.id)
      setCart(getCart())
    } catch (error) {
      setProblem(explain(error))
    }
  }
  useEffect(() => { void start() }, [])

  const loadQuote = async () => {
    if (!cart || !Object.keys(cart).length) return
    const turn = ++latest.current
    try {
      const answer = await read<Quote>(db.rpc('quote_order', { p_items: toItems(cart), p_address_id: address?.id ?? null, p_coupon: coupon }))
      if (turn !== latest.current) return // a newer question is on its way
      setQuote(answer)
      setProblem('')
    } catch (error) {
      if (turn === latest.current) setProblem(explain(error))
    }
  }
  useEffect(() => { void loadQuote() }, [cart, address?.id, address?.pincode, coupon])

  const place = async () => {
    if (sending.current || !cart || !address || !quote) return
    sending.current = true
    setBusy(true)
    setProblem('')
    const order = { items: toItems(cart), addressId: address.id, coupon: coupon || null, method: chosen, total: quote.total_paise }
    try {
      const answer = await ask('/api/checkout', { ...order, requestId: requestIdFor(order) })
      if (answer.pay) await pay(answer.order_no, answer.pay)
      else {
        localStorage.removeItem('checkout')
        clearCart()
        location.assign(orderPage(answer.order_no))
      }
    } catch (error) {
      setProblem(explain(error))
      if ((error as { code?: string }).code) { // our server answered, so the next try is a new order
        localStorage.removeItem('checkout')
        void loadQuote()
      }
      sending.current = false
      setBusy(false)
    }
  }
  const useCoupon = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setCoupon(String(new FormData(event.currentTarget).get('coupon')).trim().toUpperCase())
  }

  if (problem && !quote) return <div role="alert" className="box"><p>{problem}</p><button type="button" onClick={() => void (cart ? loadQuote() : start())}>Try again</button></div>
  if (!cart) return <p role="status">Loading…</p>
  if (!Object.keys(cart).length) return <><p>Your cart is empty.</p><a className="button" href="/#food">See the food</a></>

  const chosen = quote?.cod ? method : 'razorpay'
  const blocked = quote?.problem ?? quote?.coupon_problem ?? (!online && !quote?.cod ? 'We are not taking orders yet' : null)
  return (
    <>
      <h2>Where should it go?</h2>
      <Addresses onChoose={setAddress} />

      <h2>Your order</h2>
      {!quote ? <p role="status">Working out the total…</p> : (
        <>
          <dl className="bill">
            {quote.lines.map((line) => <div key={line.pack}><dt>{line.name ?? 'No longer sold'}, {line.label} × {line.quantity}</dt><dd>{showRupees(line.line_paise)}</dd></div>)}
            {quote.discount_paise > 0 && <div><dt>Coupon {coupon}</dt><dd>−{showRupees(quote.discount_paise)}</dd></div>}
            <div><dt>Delivery, by weight</dt><dd>{quote.delivery_paise === null ? 'Not set yet' : showRupees(quote.delivery_paise)}</dd></div>
            <div className="total"><dt>Total</dt><dd>{quote.total_paise === null ? '–' : showRupees(quote.total_paise)}</dd></div>
          </dl>
          <p><a href="/cart">Change the cart</a></p>
          <form className="coupon" onSubmit={useCoupon}>
            <label htmlFor="coupon">Coupon <small>(optional)</small></label>
            <input id="coupon" name="coupon" autoCapitalize="characters" autoComplete="off" maxLength={20} aria-describedby="coupon-result" />
            <button type="submit" className="light">Use</button>
            <p id="coupon-result" role="status" className={quote.coupon_problem ? 'error' : 'done'}>
              {quote.coupon_problem ? `${quote.coupon_problem}. Clear the box and press Use to continue without it.` : coupon && quote.discount_paise > 0 ? `You save ${showRupees(quote.discount_paise)}` : ''}
            </p>
          </form>
          {address && !quote.problem && (
            <p>
              {quote.expected_on && <>Expected by <strong>{showDate(quote.expected_on)}</strong>. </>}
              {quote.made_to_order_expected_on && <>{quote.expected_on ? 'The food that is made to order' : 'It is made after you order, and'} should come by <strong>{showDate(quote.made_to_order_expected_on)}</strong>.</>}
            </p>
          )}

          <h2>How will you pay?</h2>
          {online && quote.cod
            ? <div onChange={(event) => setMethod((event.target as HTMLInputElement).value as typeof method)}>
                <Choice label="Payment" name="method" value={method} options={{ razorpay: 'UPI, card or net banking', cod: 'Cash on delivery' }} />
              </div>
            : <p>{quote.cod ? 'Cash on delivery.' : `UPI, card or net banking.${quote.cod_max_paise ? ` Cash on delivery is for orders up to ${showRupees(quote.cod_max_paise)}.` : ''}`}</p>}

          {(problem || blocked) && <p role="alert" className="error box">{problem || `${blocked}.`}</p>}
          <button type="button" className="wide" disabled={Boolean(blocked) || !address} aria-disabled={busy} onClick={() => void place()}>
            {busy ? 'Please wait…' : chosen === 'cod' ? `Order now, pay ${showRupees(quote.total_paise ?? 0)} on delivery` : `Pay ${showRupees(quote.total_paise ?? 0)}`}
          </button>
          <p className="hint">By ordering you accept our <a href="/policies/terms">terms</a> and <a href="/policies/refunds">refund rules</a>.</p>
        </>
      )}
    </>
  )
}
