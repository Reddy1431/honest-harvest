// The admin panel's own functions against a real Supabase: login, two-step login, roles, files, double taps and alerts.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { before, test } from 'node:test'
import { type Admin, adminFor, type Role } from '../src/lib/admin.ts'
import { today } from '../src/lib/units.ts'
import { server, signIn, sql, twoStep, visitor } from './people.ts'

const run = Date.now() // keeps names unique when the tests run twice
const email = (who: string) => `${who}-${run}@example.test`
const file = (type: string) => new Blob(['test'], { type })
const refused = { code: '42501' }
const staff = {} as Record<Role, Admin>
let productId: number, supplierId: number, purchaseId: number, batchId: number, packId: number

before(async () => {
  const owner = await signIn(email('owner'))
  sql(`insert into public.admin_roles (user_id, role) select id, 'owner' from auth.users where email = '${email('owner')}'`)
  await twoStep(owner)
  staff.owner = adminFor(owner)
})

test('a new customer gets a record and sees nothing of the business', async () => {
  const db = await signIn(email('customer'))
  const { data } = await db.from('customers').select('email')
  assert.deepEqual(data, [{ email: email('customer') }])
  const customer = adminFor(db)
  assert.deepEqual([await customer.suppliers(), await customer.purchases(), await customer.batches(), await customer.staff()], [[], [], [], []])
  await assert.rejects(customer.addSupplier({ name: 'x', kind: 'farmer', mandal: 'x', district: 'x', state: 'x' }, randomUUID()), refused)
  await assert.rejects(customer.addStaff(email('customer'), 'owner'), refused)
})

test('the owner adds staff, who can do nothing before two-step login', async () => {
  await assert.rejects(staff.owner.addStaff(email('nobody'), 'quality'), { message: /Nobody has signed in with this email/ })
  for (const role of ['sourcing', 'quality', 'packing'] as const) {
    const db = await signIn(email(role))
    await staff.owner.addStaff(email(role), role)
    staff[role] = adminFor(db)
    assert.deepEqual(await staff[role].batches(), [])
    if (role === 'sourcing') {
      await assert.rejects(staff.sourcing.addSupplier({ name: 'x', kind: 'farmer', mandal: 'x', district: 'x', state: 'x' }, randomUUID()), refused)
    }
    await twoStep(db)
  }
  const list = await staff.owner.staff()
  assert.ok(['owner', 'sourcing', 'quality', 'packing'].every((role) => list.some((person) => person.email === email(role) && person.two_step)))
})

test('only the owner adds products and prices', async () => {
  const category = (await staff.packing.categories())[0]!
  const product = { name: `Test oil ${run}`, slug: `test-oil-${run}`, category_id: category.id, hsn_code: '1508', gst_percent: 5 }
  await assert.rejects(staff.sourcing.addProduct(product), refused)
  productId = await staff.owner.addProduct(product)
  await staff.owner.addPack({ product_id: productId, label: '1 litre', price_paise: 45000, mrp_paise: 48000, net_weight_g: 910, packed_weight_g: 1000, low_stock_at: 10 })
  packId = (await staff.packing.product(productId)).pack_sizes[0]!.id
  await assert.rejects(staff.packing.changePack(packId, { price_paise: 1 }), { code: 'PGRST116' })
  await assert.rejects(staff.owner.changeProduct(productId, { status: 'live' }), { message: /passed lab test/ })
})

test('buying: a form that is sent twice makes one record', async () => {
  const supplier = { name: 'Test farmer', kind: 'farmer', mandal: 'Tenali', district: 'Guntur', state: 'Andhra Pradesh' }
  const id = randomUUID()
  const both = await Promise.all([staff.sourcing.addSupplier(supplier, id), staff.sourcing.addSupplier(supplier, id)])
  assert.equal(both[0], both[1])
  supplierId = both[0]
  const purchase = { supplier_id: supplierId, product_id: productId, quantity_g: 50500, price_paise_per_kg: 28250, bought_on: today() }
  await assert.rejects(staff.sourcing.addPurchase(purchase, randomUUID()), { message: /Record a visit/ })
  await staff.sourcing.changeSupplier(supplierId, { visited_on: today() })
  await assert.rejects(staff.packing.addPurchase(purchase, randomUUID()), refused)
  purchaseId = await staff.sourcing.addPurchase(purchase, randomUUID())
  assert.equal((await staff.sourcing.purchase(purchaseId)).total_paise, 1426625)
  assert.deepEqual(await staff.packing.purchases(), []) // packing never sees what we paid
  const taps = randomUUID()
  const batch = { purchase_id: purchaseId, product_id: productId, received_g: 50500, received_on: today(), expires_on: today(10) }
  const ids = await Promise.all([1, 2, 3].map(() => staff.sourcing.addBatch(batch, taps)))
  assert.equal(new Set(ids).size, 1)
  batchId = ids[0]!
  assert.equal((await staff.sourcing.purchase(purchaseId)).status, 'received')
})

test('a batch cannot be packed until quality passes it', async () => {
  const pack = { batch_id: batchId, pack_size_id: packId, kind: 'packed', packs: 5 }
  const all = { smell_ok: true, moisture_ok: true, dirt_ok: true, colour_ok: true, weight_ok: true }
  await assert.rejects(staff.packing.move(pack, randomUUID()), { message: /has not passed its quality check/ })
  await assert.rejects(staff.sourcing.addCheck({ kind: 'batch', batch_id: batchId, ...all, result: 'passed' }, randomUUID()), { message: /cannot pass a batch that you bought/ })
  for (const role of ['sourcing', 'packing'] as const) {
    await assert.rejects(staff[role].addCheck({ kind: 'sample', product_id: productId, result: 'passed' }, randomUUID()), refused)
  }
  await staff.quality.addCheck({ kind: 'batch', batch_id: batchId, ...all, weight_ok: false, result: 'failed', reason: '2 kg short' }, randomUUID())
  await assert.rejects(staff.packing.move(pack, randomUUID()), { message: /has not passed its quality check/ })
  await assert.rejects(staff.quality.addCheck({ kind: 'batch', batch_id: batchId, ...all, result: 'passed', reason: 'ok now' }, randomUUID()), { message: /needs a passed lab test/ })
  const report = await staff.quality.upload('documents', 'lab', file('application/pdf'))
  await staff.quality.addCheck({ kind: 'lab', batch_id: batchId, lab_name: 'Test lab', lab_report: report, result: 'passed', reason: 'Weighed again' }, randomUUID())
  const taps = randomUUID()
  await Promise.all([staff.packing.move(pack, taps), staff.packing.move(pack, taps)])
  assert.equal((await staff.packing.stockOf(batchId))[0]!.available, 5)
  assert.equal((await staff.packing.batch(batchId)).products?.name, `Test oil ${run}`)
  assert.equal((await staff.sourcing.checksOf('batch_id', batchId)).length, 2)
})

test('the start screen warns about low stock and near expiry', async () => {
  await staff.owner.changeProduct(productId, { status: 'live' })
  assert.equal((await staff.packing.lowStock()).find((row) => row.pack_size_id === packId)?.packs, 5)
  assert.equal((await staff.sourcing.nearExpiry()).find((row) => row.batch_id === batchId)?.loose_g, 50500 - 5 * 910)
  assert.ok((await staff.packing.stock()).some((row) => row.batch_id === batchId))
})

test('documents are private, photos are public, and each role uploads only its own kind', async () => {
  const noAccess = { message: /row-level security/ }
  const paper = await staff.sourcing.upload('documents', `suppliers/${supplierId}`, file('image/webp'))
  await staff.sourcing.changeSupplier(supplierId, { documents: [paper] })
  const [link] = await staff.quality.documentLinks([paper])
  assert.equal((await fetch(link!)).status, 200)
  for (const db of [visitor(), await signIn(email('customer'))]) assert.ok((await db.storage.from('documents').download(paper)).error)
  await assert.rejects(staff.packing.upload('documents', 'lab', file('application/pdf')), noAccess)
  await assert.rejects(staff.sourcing.upload('documents', 'lab', file('application/pdf')), noAccess)
  await assert.rejects(staff.quality.upload('photos', `products/${productId}`, file('image/webp')), noAccess)
  await assert.rejects(staff.owner.upload('photos', `products/${productId}`, file('image/svg+xml')), { message: /mime type/ })
  const photo = await staff.owner.upload('photos', `products/${productId}`, file('image/webp'))
  assert.equal((await fetch(staff.owner.photoUrl(photo))).status, 200)
  await staff.owner.removePhoto(photo)
})

test('a removed role stops working at once, and the last owner stays', async () => {
  const people = await staff.owner.staff()
  const idOf = (who: string) => people.find((person) => person.email === email(who))!.user_id
  await staff.owner.removeStaff(idOf('packing'), 'packing')
  assert.deepEqual(await staff.packing.batches(), [])
  if (people.filter((person) => person.roles.includes('owner')).length === 1) {
    await assert.rejects(staff.owner.removeStaff(idOf('owner'), 'owner'), { message: /at least one owner/ })
  }
})

test('our server cannot act as staff', async () => {
  const { error } = await server.from('suppliers').insert({ name: 'x', kind: 'farmer', mandal: 'x', district: 'x', state: 'x' })
  assert.equal(error?.code, '42501')
})
