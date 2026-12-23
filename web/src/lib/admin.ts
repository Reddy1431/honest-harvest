// Everything the admin screens read and write. The database checks the person's role on every call.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ShopDetails } from './shop.ts'

export type Role = 'owner' | 'sourcing' | 'quality' | 'packing'
export type BatchStatus = 'waiting' | 'passed' | 'failed' | 'stopped'
export type Supplier = {
  id: number; name: string; kind: 'farmer' | 'fpo' | 'maker'; phone: string | null; village: string | null; mandal: string
  district: string; state: string; fssai_number: string | null; visited_on: string | null; documents: string[]
  show_name: boolean; active: boolean; notes: string | null
}
export type Purchase = {
  id: number; supplier_id: number; product_id: number; bought_by: string; bought_on: string; made_on: string | null; place: string | null
  quantity_g: number; price_paise_per_kg: number; total_paise: number; status: 'agreed' | 'received' | 'cancelled'
  paid_paise: number; paid_on: string | null; paid_by_method: 'bank' | 'upi' | null; paid_reference: string | null
  suppliers: { name: string; village: string | null; mandal: string } | null; products: { name: string } | null
  batches: { id: number; batch_no: string; status: BatchStatus }[]
}
export type Batch = {
  id: number; batch_no: string; purchase_id: number; product_id: number; received_on: string; made_on: string | null; expires_on: string | null
  received_g: number; packed_g: number; wasted_g: number; location: string | null; status: BatchStatus
  products: { name: string } | null
}
export type Check = {
  id: number; kind: 'sample' | 'batch' | 'lab'; result: 'passed' | 'failed' | 'stopped'; reason: string | null; lab_name: string | null
  lab_report: string | null; decided_by: string; created_at: string; batch_id: number | null
  products: { name: string } | null; suppliers: { name: string } | null
}
export type Stock = {
  batch_id: number; pack_size_id: number; available: number; held: number; awaiting_check: number
  pack_sizes: { label: string; products: { id: number; name: string } | null } | null
  batches: { batch_no: string; expires_on: string | null; status: BatchStatus } | null
}
export type Pack = {
  id: number; product_id: number; label: string; price_paise: number; mrp_paise: number; net_weight_g: number; packed_weight_g: number
  low_stock_at: number; active: boolean
}
export type Product = {
  id: number; category_id: number; name: string; slug: string; description: string; ingredients: string; photos: string[]
  hsn_code: string | null; gst_percent: number | null; made_to_order: boolean; is_sample: boolean; status: 'draft' | 'live' | 'hidden'
  pack_sizes: Pack[]
}
export type CategoryRule = { id: number; name: string; we_buy: string; we_reject: string; rule_settled: boolean }
export type Settings = ShopDetails & {
  expiry_alert_days: number; delivery_paise_per_kg: number | null; cod_max_paise: number | null; deliver_to: string[]; delivery_days: number
  extra_days_made_to_order: number; pickup_name: string; pickup_pincode: string | null
}
export type OrderStatus = 'awaiting_payment' | 'confirmed' | 'shipped' | 'delivered' | 'expired' | 'cancelled'
export type PackedParcel = {
  id: number; status: 'preparing' | 'dispatched' | 'delivered' | 'refused' | 'returned' | 'lost' | 'cancelled'; courier: string | null; tracking_no: string | null
  packed_weight_g: number | null; return_reason: string | null; courier_order_id: number | null; last_update: string | null; last_update_at: string | null
}
export type ItemToPack = {
  id: number; product_name: string; pack_label: string; quantity: number; shipment_id: number | null; pack_sizes: { packed_weight_g: number } | null
  order_item_batches: { packs: number; batches: { id: number; batch_no: string; expires_on: string | null; location: string | null; status: BatchStatus } | null }[]
}
export type Order = {
  id: number; order_no: string; status: OrderStatus; payment_method: string; created_at: string; expected_on: string | null; total_paise: number; invoice_no: string | null; customer_id: number
  ship_name: string; ship_phone: string; ship_line1: string; ship_line2: string | null; ship_city: string; ship_state: string; ship_pincode: string
  customers: { email: string | null; cod_blocked: boolean } | null; order_items: ItemToPack[]; shipments: PackedParcel[]
}
type OrderOf = { id: number; order_no: string; ship_name: string; ship_phone: string }
export type Problem = {
  id: number; problem: string; message: string; photos: string[]; status: 'open' | 'approved' | 'declined'; decision_reason: string | null; created_at: string
  order_items: { product_name: string; pack_label: string; quantity: number; orders: OrderOf | null } | null; batches: { id: number; batch_no: string; status: BatchStatus } | null
}
export type Refund = {
  id: number; amount_paise: number; reason: string; status: 'requested' | 'approved' | 'sent' | 'failed' | 'declined'; reference: string | null; paid_by_method: string | null
  note: string | null; created_at: string; sent_at: string | null; payments: { method: string; razorpay_payment_id: string | null; orders: OrderOf | null } | null
}
export type Buyer = { order_id: number; order_no: string; name: string | null; phone: string | null; email: string | null; product: string; packs: number; order_status: OrderStatus; ordered_at: string }
export type Report = {
  orders: number; food_paise: number; delivery_paise: number; total_paise: number; cancelled: number; refunds_paise: number; courier_paise: number; customers: number; repeat_customers: number
  by_day: { day: string; orders: number; total_paise: number }[]; waste: { name: string; grams: number; cost_paise: number }[]
  products: { name: string; packs: number; income_paise: number; cost_paise: number | null; refunds_paise: number; profit_paise: number | null }[]
}
export type Coupon = {
  id: number; code: string; percent_off: number | null; amount_off_paise: number | null; max_discount_paise: number | null; min_order_paise: number
  ends_at: string | null; max_uses: number | null; max_uses_per_customer: number; active: boolean; coupon_uses: { order_id: number }[]
}
export type StaffMember = { user_id: string; email: string; roles: Role[]; two_step: boolean; last_sign_in_at: string | null }
export type LowStock = { pack_size_id: number; product_id: number; product_name: string; label: string; low_stock_at: number; packs: number }
export type NearExpiry = { batch_id: number; batch_no: string; product_name: string; expires_on: string; packs: number; loose_g: number }

export async function read<T>(query: PromiseLike<{ data: unknown; error: unknown }>): Promise<T> {
  const { data, error } = await query
  if (error) throw error
  return data as T
}

const purchaseFields = '*, suppliers(name, village, mandal), products(name), batches(id, batch_no, status)'
const checkFields = 'id, kind, result, reason, lab_name, lab_report, decided_by, created_at, batch_id, products(name), suppliers(name)'
const orderFields = `id, order_no, status, payment_method, created_at, expected_on, total_paise, invoice_no, customer_id, ship_name, ship_phone, ship_line1, ship_line2, ship_city, ship_state, ship_pincode,
  customers(email, cod_blocked), order_items(id, product_name, pack_label, quantity, shipment_id, pack_sizes(packed_weight_g), order_item_batches(packs, batches(id, batch_no, expires_on, location, status))),
  shipments(id, status, courier, tracking_no, packed_weight_g, return_reason, courier_order_id, last_update, last_update_at)`.replace(/\s+/g, '')
const orderOf = 'orders(id, order_no, ship_name, ship_phone)'
const stockFields = '*, pack_sizes(label, products(id, name)), batches(batch_no, expires_on, status)'

// Lists load a small copy of each photo. src/lib/shop.ts builds the same name.
const smallPhoto = (path: string) => path.replace(/\.(\w+)$/, '-small.$1')

export const adminFor = (db: SupabaseClient) => {
  // "requestId" belongs to one filled-in form. If it arrives twice, the second one returns the first record.
  const add = async (table: 'suppliers' | 'purchases' | 'batches' | 'quality_checks' | 'stock_movements', values: object, requestId: string) => {
    const { data, error } = await db.from(table).insert({ ...values, request_id: requestId }).select('id').single()
    if (error?.code === '23505' && error.message.includes('request_id')) {
      return (await read<{ id: number }>(db.from(table).select('id').eq('request_id', requestId).single())).id
    }
    if (error) throw error
    return data.id as number
  }
  const change = async (table: string, id: number, values: object) => {
    await read(db.from(table).update(values).eq('id', id).select('id').single())
  }

  return {
    myRoles: async (userId: string) =>
      (await read<{ role: Role }[]>(db.from('admin_roles').select('role').eq('user_id', userId))).map(({ role }) => role),

    suppliers: () => read<Supplier[]>(db.from('suppliers').select('*').order('name')),
    supplier: (id: number) => read<Supplier>(db.from('suppliers').select('*').eq('id', id).single()),
    addSupplier: (values: object, requestId: string) => add('suppliers', values, requestId),
    changeSupplier: (id: number, values: object) => change('suppliers', id, values),

    purchases: () => read<Purchase[]>(db.from('purchases').select(purchaseFields).order('id', { ascending: false }).limit(200)),
    purchasesFrom: (supplierId: number) =>
      read<Purchase[]>(db.from('purchases').select(purchaseFields).eq('supplier_id', supplierId).order('id', { ascending: false }).limit(50)),
    purchase: (id: number) => read<Purchase>(db.from('purchases').select(purchaseFields).eq('id', id).single()),
    addPurchase: (values: object, requestId: string) => add('purchases', values, requestId),
    changePurchase: (id: number, values: object) => change('purchases', id, values),

    batches: () => read<Batch[]>(db.from('batches').select('*, products(name)').order('id', { ascending: false }).limit(200)),
    batch: (id: number) => read<Batch>(db.from('batches').select('*, products(name)').eq('id', id).single()),
    addBatch: (values: object, requestId: string) => add('batches', values, requestId),
    changeBatch: (id: number, values: object) => change('batches', id, values),

    checksOf: (field: 'batch_id' | 'product_id' | 'supplier_id', id: number) =>
      read<Check[]>(db.from('quality_checks').select(checkFields).eq(field, id).order('id', { ascending: false }).limit(50)),
    addCheck: (values: object, requestId: string) => add('quality_checks', values, requestId),

    stock: () => read<Stock[]>(db.from('pack_stock').select(stockFields).or('available.gt.0,held.gt.0,awaiting_check.gt.0')),
    stockOf: (batchId: number) => read<Stock[]>(db.from('pack_stock').select(stockFields).eq('batch_id', batchId)),
    move: (values: object, requestId: string) => add('stock_movements', values, requestId),

    categories: () => read<CategoryRule[]>(db.from('categories').select('*').order('sort_order')),
    changeCategory: (id: number, values: object) => change('categories', id, values),
    products: () => read<Product[]>(db.from('products').select('*, pack_sizes(*)').order('name')),
    product: (id: number) => read<Product>(db.from('products').select('*, pack_sizes(*)').eq('id', id).single()),
    addProduct: async (values: object) => (await read<{ id: number }>(db.from('products').insert(values).select('id').single())).id,
    changeProduct: (id: number, values: object) => change('products', id, values),
    addPack: async (values: object) => { await read(db.from('pack_sizes').insert(values).select('id').single()) },
    changePack: (id: number, values: object) => change('pack_sizes', id, values),

    staff: () => read<StaffMember[]>(db.rpc('staff_list')),
    addStaff: async (email: string, role: Role) => { await read(db.rpc('add_staff', { p_email: email, p_role: role })) },
    removeStaff: async (userId: string, role: Role) => {
      await read(db.from('admin_roles').delete().eq('user_id', userId).eq('role', role).select('id').single())
    },
    settings: () => read<Settings>(db.from('shop_settings').select('*').single()),
    changeSettings: (values: object) => change('shop_settings', 1, values),
    coupons: () => read<Coupon[]>(db.from('coupons').select('*, coupon_uses(order_id)').order('id', { ascending: false }).limit(50)),
    addCoupon: async (values: object) => { await read(db.from('coupons').insert(values).select('id').single()) },
    changeCoupon: (id: number, values: object) => change('coupons', id, values),

    orders: (status: OrderStatus) => read<Order[]>(db.from('orders').select(orderFields).eq('status', status).order('id', { ascending: status === 'confirmed' }).limit(100)),
    findOrders: (words: string) => {
      const part = `*${words.replace(/[^\p{L}\p{N} -]/gu, '')}*`
      return read<Order[]>(db.from('orders').select(orderFields).or(['order_no', 'ship_name', 'ship_phone'].map((field) => `${field}.ilike.${part}`).join()).order('id', { ascending: false }).limit(30))
    },
    order: (id: number) => read<Order>(db.from('orders').select(orderFields).eq('id', id).single()),
    chooseBatches: async (itemId: number) => { await read(db.rpc('choose_batches', { p_item_id: itemId })) },
    startParcel: (values: object, requestId: string) => read<number>(db.rpc('start_parcel', { ...values, p_request_id: requestId })),
    changeParcel: (id: number, values: object) => change('shipments', id, values),
    blockCod: async (customerId: number, blocked: boolean) => { await read(db.rpc('block_cod', { p_customer_id: customerId, p_blocked: blocked })) },
    problems: () => read<Problem[]>(db.from('complaints').select(`*, order_items(product_name, pack_label, quantity, ${orderOf}), batches(id, batch_no, status)`).order('id', { ascending: false }).limit(100)),
    decideProblem: (id: number, values: object) => change('complaints', id, values),
    refunds: () => read<Refund[]>(db.from('refunds').select(`*, payments(method, razorpay_payment_id, ${orderOf})`).order('id', { ascending: false }).limit(100)),
    changeRefund: (id: number, values: object) => change('refunds', id, values),
    buyers: (batchId: number) => read<Buyer[]>(db.rpc('batch_customers', { p_batch_id: batchId })),
    report: (from: string, to: string) => read<Report>(db.rpc('report', { p_from: from, p_to: to })),

    lowStock: () => read<LowStock[]>(db.from('low_stock').select('*').order('product_name')),
    nearExpiry: () => read<NearExpiry[]>(db.from('near_expiry').select('*').order('expires_on')),

    // Files. A document gets a link that works for one hour; a product photo is public.
    upload: async (bucket: 'photos' | 'documents', folder: string, file: Blob, small?: Blob) => {
      const kind = file.type === 'image/webp' ? 'webp' : file.type === 'image/jpeg' ? 'jpg' : 'pdf'
      const path = `${folder}/${crypto.randomUUID()}.${kind}`
      const save = (name: string, content: Blob) => read(db.storage.from(bucket).upload(name, content, { contentType: content.type, cacheControl: '31536000' }))
      if (small) await save(smallPhoto(path), small)
      await save(path, file)
      return path
    },
    documentLinks: async (paths: string[], bucket: 'documents' | 'problems' = 'documents') => paths.length
      ? (await read<{ signedUrl: string }[]>(db.storage.from(bucket).createSignedUrls(paths, 3600))).map((file) => file.signedUrl)
      : [],
    photoUrl: (path: string) => db.storage.from('photos').getPublicUrl(path).data.publicUrl,
    removePhoto: async (path: string) => { await read(db.storage.from('photos').remove([path, smallPhoto(path)])) },
  }
}
export type Admin = ReturnType<typeof adminFor>
