import { useEffect, useState } from 'react'
import { read } from '../lib/admin.ts'
import { explain } from '../lib/errors.ts'
import { type Card, productCards } from '../lib/shop.ts'
import { db } from '../lib/supabase.ts'
import { showRupees } from '../lib/units.ts'

export default function Wishlist() {
  const [products, setProducts] = useState<Card[]>()
  const [problem, setProblem] = useState('')

  const load = async () => {
    setProblem('')
    const { data: { session } } = await db.auth.getSession()
    if (!session) return location.replace('/login?next=/wishlist')
    try {
      const saved = await read<{ product_id: number }[]>(db.from('wishlist_items').select('product_id'))
      setProducts(saved.length ? await productCards({ p_ids: saved.map((item) => item.product_id) }) : [])
    } catch (error) {
      setProblem(explain(error))
    }
  }
  useEffect(() => { void load() }, [])

  const remove = async (id: number) => {
    const { error } = await db.from('wishlist_items').delete().eq('product_id', id)
    if (error) setProblem(explain(error))
    else setProducts((all) => all?.filter((product) => product.id !== id))
  }

  if (problem) return <div role="alert" className="box"><p>{problem}</p><button type="button" onClick={() => void load()}>Try again</button></div>
  if (!products) return <p role="status">Loading…</p>
  if (!products.length) return <><p>Nothing saved yet. Open a product and press “Save for later”.</p><a className="button" href="/#food">See the food</a></>
  return (
    <ul className="basket">
      {products.map((product) => (
        <li key={product.id}>
          <div><a href={`/product/${product.slug}`}>{product.name}</a><p>{product.in_stock ? `From ${showRupees(product.from_paise)}` : 'Sold out for now'}</p></div>
          <button type="button" className="plain" onClick={() => void remove(product.id)}>Remove<span className="unseen"> {product.name}</span></button>
        </li>
      ))}
    </ul>
  )
}
