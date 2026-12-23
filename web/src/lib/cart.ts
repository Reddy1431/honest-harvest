// The cart. A visitor's cart is kept on the phone. After signing in it is also kept in the database, so it follows them.
import type { SupabaseClient } from '@supabase/supabase-js'

export type Cart = Record<string, number> // pack number → how many
export const mostPacks = 50
const read = (key: string) => { try { return JSON.parse(localStorage.getItem(key) ?? '') } catch { return null } }
export const getCart = (): Cart => read('cart') ?? {}
export const countCart = () => Object.values(getCart()).reduce((sum, packs) => sum + packs, 0)

const keep = (cart: Cart) => {
  localStorage.setItem('cart', JSON.stringify(cart))
  dispatchEvent(new Event('cart'))
}
const signedIn = () => Object.keys(localStorage).some((key) => key.startsWith('sb-') && key.endsWith('-auth-token'))
const database = async () => (await import('./supabase.ts')).db

export function setPacks(packId: number, packs: number) {
  const { [packId]: _, ...cart } = getCart()
  const quantity = Math.max(0, Math.min(mostPacks, Math.floor(packs)))
  keep(quantity ? { ...cart, [packId]: quantity } : cart)
  if (signedIn()) {
    void database().then((db) => quantity
      ? db.from('cart_items').upsert({ pack_size_id: packId, quantity }, { onConflict: 'customer_id,pack_size_id' })
      : db.from('cart_items').delete().eq('pack_size_id', packId))
      .then(({ error }) => { if (error) localStorage.removeItem('cartOwner') }, () => localStorage.removeItem('cartOwner'))
  }
}
export const addPacks = (packId: number, packs: number) => setPacks(packId, (getCart()[packId] ?? 0) + packs)
export const clearCart = () => { localStorage.removeItem('cartOwner'); keep({}) }

// Run when the cart opens. Just after signing in, or after a change that did not reach the database, both carts are joined.
export async function syncCart(db: SupabaseClient, userId: string) {
  const { data, error } = await db.from('cart_items').select('pack_size_id, quantity')
  if (error) return
  const saved: Cart = Object.fromEntries(data.map((item) => [item.pack_size_id, item.quantity]))
  if (localStorage.getItem('cartOwner') === userId) return keep(saved)
  const cart = { ...saved, ...getCart() }
  const rows = Object.entries(cart).map(([id, quantity]) => ({ pack_size_id: Number(id), quantity }))
  if (rows.length && (await db.from('cart_items').upsert(rows, { onConflict: 'customer_id,pack_size_id' })).error) return
  localStorage.setItem('cartOwner', userId)
  keep(cart)
}
