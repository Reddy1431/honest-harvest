import { useEffect, useState } from 'react'
import { type Cart, getCart, mostPacks, setPacks, syncCart } from '../lib/cart.ts'
import { type CartPack, cartPacks } from '../lib/shop.ts'
import { db } from '../lib/supabase.ts'
import { showRupees } from '../lib/units.ts'

export default function CartPage() {
  const [cart, setCart] = useState<Cart>()
  const [packs, setPackDetails] = useState<CartPack[]>()
  const [problem, setProblem] = useState(false)

  const load = async () => {
    setProblem(false)
    try {
      const { data: { session } } = await db.auth.getSession()
      if (session) await syncCart(db, session.user.id)
      const now = getCart()
      setPackDetails(Object.keys(now).length ? await cartPacks(Object.keys(now).map(Number)) : [])
      setCart(now)
    } catch {
      setProblem(true)
    }
  }
  useEffect(() => {
    void load()
    const update = () => setCart(getCart())
    addEventListener('cart', update)
    return () => removeEventListener('cart', update)
  }, [])

  if (problem) return <div role="alert" className="box"><p>No connection. Your cart is safe on this phone.</p><button type="button" onClick={() => void load()}>Try again</button></div>
  if (!cart || !packs) return <p role="status">Loading your cart…</p>
  const rows = Object.entries(cart).map(([id, quantity]) => ({ id: Number(id), quantity, pack: packs.find((pack) => pack.id === Number(id)) }))
  if (!rows.length) return <><p>Your cart is empty.</p><a className="button" href="/#food">See the food</a></>

  const tooMany = rows.filter(({ pack, quantity }) => !pack || pack.packs_left < quantity)
  const total = rows.reduce((sum, { pack, quantity }) => sum + (pack ? pack.price_paise * quantity : 0), 0)
  return (
    <>
      <ul className="basket">
        {rows.map(({ id, quantity, pack }) => (
          <li key={id}>
            {pack ? (
              <>
                <div><a href={`/product/${pack.slug}`}>{pack.name}</a><p>{pack.label}, {showRupees(pack.price_paise)} each</p></div>
                <strong>{showRupees(pack.price_paise * quantity)}</strong>
                {pack.made_to_order && <p className="note">Made after you order. It may come later, in its own parcel.</p>}
                {pack.packs_left < quantity && <p role="alert" className="error">{pack.packs_left ? `Only ${pack.packs_left} left. Choose fewer packs.` : 'Sold out. Remove it to continue.'}</p>}
                <div className="row">
                  <label className="unseen" htmlFor={`packs-${id}`}>Packs of {pack.name}, {pack.label}</label>
                  <select id={`packs-${id}`} value={quantity} onChange={(event) => setPacks(id, Number(event.target.value))}>
                    {Array.from({ length: Math.max(Math.min(pack.packs_left, mostPacks), quantity) }, (_, index) => <option key={index}>{index + 1}</option>)}
                  </select>
                  <button type="button" className="plain" onClick={() => setPacks(id, 0)}>Remove<span className="unseen"> {pack.name}, {pack.label}</span></button>
                </div>
              </>
            ) : (
              <><p className="error">This item is no longer sold.</p><div className="row"><button type="button" className="plain" onClick={() => setPacks(id, 0)}>Remove</button></div></>
            )}
          </li>
        ))}
      </ul>
      <p className="sum">Food total <strong>{showRupees(total)}</strong></p>
      <p className="hint">Delivery is added by weight at checkout, before you pay.</p>
      {tooMany.length
        ? <p className="error">Change the items marked in red to continue.</p>
        : <a className="button wide" href="/checkout">Go to checkout</a>}
    </>
  )
}
