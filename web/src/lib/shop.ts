// What the shop pages read, with the public key. The database decides what a visitor may see.
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from 'astro:env/client'

export type Card = {
  id: number; slug: string; name: string; category: string; photo: string | null; made_to_order: boolean; is_sample: boolean
  from_paise: number; from_label: string; sizes: number; in_stock: boolean
}
export type Category = { name: string; slug: string; we_buy: string; we_reject: string; rule_settled: boolean }
export type ShopProduct = {
  id: number; slug: string; name: string; description: string; ingredients: string; photos: string[]; made_to_order: boolean; is_sample: boolean
  category: Category
  packs: { id: number; label: string; price_paise: number; mrp_paise: number; net_weight_g: number; packs_left: number }[]
  sources: { batch_no: string; made_on: string | null; expires_on: string; place: string; supplier_name: string | null; tested_on: string }[]
  lab: { lab_name: string; tested_on: string } | null
}
export type CartPack = {
  id: number; label: string; price_paise: number; packed_weight_g: number; packs_left: number; name: string; slug: string; photo: string | null
  made_to_order: boolean
}
export type ShopDetails = {
  legal_name: string | null; address: string | null; state: string; phone: string | null; whatsapp: string | null; support_email: string | null
  support_hours: string | null; contact_person: string | null; gstin: string | null; fssai_number: string | null; complaint_days: number | null
}

const get = async <T>(path: string, body?: object): Promise<T> => {
  const answer = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { apikey: SUPABASE_PUBLISHABLE_KEY, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(8000),
    ...(body && { body: JSON.stringify(body) }),
  })
  if (!answer.ok) throw new Error(`Supabase answered ${answer.status} for ${path}`)
  return answer.json()
}

export const productCards = (filter: { p_category?: string; p_search?: string; p_ids?: number[] } = {}) => get<Card[]>('rpc/shop_products', filter)
export const productPage = (slug: string) => get<ShopProduct | null>('rpc/shop_product', { p_slug: slug })
export const cartPacks = (ids: number[]) => get<CartPack[]>('rpc/shop_packs', { p_pack_ids: ids })
export const categories = () => get<Category[]>('categories?select=name,slug,we_buy,we_reject,rule_settled&order=sort_order')
export const shopDetails = async () => (await get<ShopDetails[]>('shop_settings?select=*'))[0]!

// Each photo is saved twice: a large one for the product page and a small one for lists.
export const photo = (path: string, small = false) =>
  `${SUPABASE_URL}/storage/v1/object/public/photos/${small ? path.replace(/\.(\w+)$/, '-small.$1') : path}`
