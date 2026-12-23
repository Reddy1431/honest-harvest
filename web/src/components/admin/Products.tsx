import { useState } from 'react'
import type { Pack, Product } from '../../lib/admin.ts'
import { fromPaise, showRupees, toPaise } from '../../lib/units.ts'
import { Count, Field, Form, Rupees, Tick, type Values } from '../form.tsx'
import { admin, Checks, Facts, go, More, Show, Status, Title, Upload, useData, useMe } from './parts.tsx'
import { LabTest, SampleTest } from './Quality.tsx'

export function ProductList() {
  const { can } = useMe()
  const list = useData(admin.products)
  return (
    <>
      <Title>Products</Title>
      {can() && <a className="button" href="#/products/new">Add a product</a>}
      <Show from={list} empty="No products yet.">{(all) => (
        <ul className="list">{all.map((p) => (
          <li key={p.id}><a href={`#/products/${p.id}`}><strong>{p.name}</strong> <Status of={p.status} />
            {p.is_sample && <p>Sample, only for testing</p>}
            <p>{p.pack_sizes.filter((s) => s.active).map((s) => `${s.label} ${showRupees(s.price_paise)}`).join(' · ') || 'No pack sizes yet'}</p></a></li>
        ))}</ul>
      )}</Show>
    </>
  )
}

const toRow = (v: Values) => ({
  name: v.name?.trim(), category_id: Number(v.category), description: v.description?.trim() ?? '', ingredients: v.ingredients?.trim() ?? '',
  hsn_code: v.hsn?.trim() || null, gst_percent: v.gst?.trim() ? Number(v.gst) : null, made_to_order: v.made_to_order === 'yes',
})
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

function Fields({ of: p }: { of?: Product }) {
  const categories = useData(admin.categories)
  return (
    <>
      <Field label="Name" name="name" required maxLength={100} defaultValue={p?.name} />
      <Show from={categories}>{(all) => (
        <Field label="Category" name="category" required defaultValue={p?.category_id ?? ''}><option value="">Choose</option>{all.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Field>
      )}</Show>
      <Field label="Description" name="description" rows={4} maxLength={2000} hint="Only facts you can prove. No health claims." defaultValue={p?.description} />
      <Field label="Ingredients" name="ingredients" rows={2} maxLength={1000} defaultValue={p?.ingredients} />
      <Field label="HSN code" name="hsn" inputMode="numeric" pattern="[0-9]{4}|[0-9]{6}|[0-9]{8}" help="Enter 4, 6 or 8 digits" hint="Your tax adviser can tell you this. Needed before sale." defaultValue={p?.hsn_code ?? ''} />
      <Field label="GST (%)" name="gst" inputMode="decimal" pattern="[0-9]{1,2}(\.[0-9]{1,2})?" help="Enter a number, for example 5" hint="Needed before sale." defaultValue={p?.gst_percent ?? ''} />
      <Tick label="Made only after an order" name="made_to_order" defaultChecked={p?.made_to_order} />
    </>
  )
}

export const ProductForm = () => (
  <>
    <Title back="products">Add a product</Title>
    <Form button="Save product" save={async (v) => go(`products/${await admin.addProduct({ ...toRow(v), slug: slug(v.name ?? '') })}`)}><Fields /></Form>
  </>
)

const packRow = (v: Values) => ({
  label: v.label?.trim(), price_paise: toPaise(v.price ?? ''), mrp_paise: toPaise(v.mrp ?? ''), net_weight_g: Number(v.net), packed_weight_g: Number(v.packed),
  low_stock_at: Number(v.low), active: v.active === 'yes',
})
const PackFields = ({ of: s }: { of?: Pack }) => (
  <>
    <Field label="Name of the size" name="label" required maxLength={30} hint="For example 500 g" defaultValue={s?.label} />
    <Rupees label="Our price (₹)" name="price" required defaultValue={s && fromPaise(s.price_paise)} />
    <Rupees label="MRP (₹)" name="mrp" required hint="Printed on the pack, with GST. Our price cannot be higher." defaultValue={s && fromPaise(s.mrp_paise)} />
    <Count label="Weight of the food (g)" name="net" required defaultValue={s?.net_weight_g} />
    <Count label="Weight with packing (g)" name="packed" required hint="Used for the delivery fee." defaultValue={s?.packed_weight_g} />
    <Count label="Warn me when this many are left" name="low" required defaultValue={s?.low_stock_at ?? 5} />
    <Tick label="Sell this size" name="active" defaultChecked={s?.active ?? true} />
  </>
)

export function ProductDetail({ id }: { id: number }) {
  const { can } = useMe()
  const product = useData(() => admin.product(id), [id])
  const checks = useData(() => can('sourcing', 'quality') ? admin.checksOf('product_id', id) : Promise.resolve([]), [id])
  const [editing, setEditing] = useState(false)
  return (
    <Show from={product}>{(p) => (
      <>
        <Title back="products">{p.name}</Title>
        <p><Status of={p.status} />{p.is_sample && ' Sample, only for testing. It can never go on sale.'}</p>
        {editing ? (
          <>
            <Form button="Save changes" save={async (v) => { await admin.changeProduct(id, toRow(v)); setEditing(false); await product.reload() }}><Fields of={p} /></Form>
            <button type="button" className="plain" onClick={() => setEditing(false)}>Cancel</button>
          </>
        ) : (
          <>
            <Facts of={{ Description: p.description, Ingredients: p.ingredients, 'HSN code': p.hsn_code, GST: p.gst_percent != null && `${p.gst_percent}%`, 'Made to order': p.made_to_order && 'Yes' }} />
            {can() && <button type="button" className="light" onClick={() => setEditing(true)}>Edit</button>}
          </>
        )}
        {can() && !p.is_sample && (
          <Form key={p.status} button={p.status === 'live' ? 'Take off sale' : 'Put on sale'}
            save={async () => { await admin.changeProduct(id, { status: p.status === 'live' ? 'hidden' : 'live' }); await product.reload() }}>
            {p.status !== 'live' && <p className="hint">Before sale it needs an HSN code, GST, a pack size and a passed lab test.</p>}
          </Form>
        )}

        <h2>Photos</h2>
        <ul className="photos">{p.photos.map((path, index) => (
          <li key={path}><img src={admin.photoUrl(path)} alt={`Photo ${index + 1} of ${p.name}`} width="150" height="150" loading="lazy" />
            {can() && <div className="row">
              {index > 0 && <button type="button" className="plain" onClick={() => void admin.changeProduct(id, { photos: [path, ...p.photos.filter((other) => other !== path)] }).then(product.reload)}>Make first</button>}
              <button type="button" className="plain" onClick={async () => {
                await admin.changeProduct(id, { photos: p.photos.filter((other) => other !== path) })
                await admin.removePhoto(path)
                await product.reload()
              }}>Remove</button></div>}</li>
        ))}</ul>
        {can() ? <Upload label="Add a photo" bucket="photos" folder={`products/${id}`} onDone={async (path) => { await admin.changeProduct(id, { photos: [...p.photos, path] }); await product.reload() }} />
          : !p.photos.length && <p className="empty">No photos yet.</p>}

        <h2>Sizes and prices</h2>
        {!p.pack_sizes.length && <p className="empty">No sizes yet.</p>}
        {p.pack_sizes.sort((a, z) => a.net_weight_g - z.net_weight_g).map((s) => {
          const text = `${s.label}: ${showRupees(s.price_paise)}${s.mrp_paise > s.price_paise ? ` (MRP ${showRupees(s.mrp_paise)})` : ''}${s.active ? '' : ', not sold'}`
          return can()
            ? <More key={s.id} title={text}><Form button="Save size" done="Saved" save={async (v) => { await admin.changePack(s.id, packRow(v)); await product.reload() }}><PackFields of={s} /></Form></More>
            : <p key={s.id}>{text}</p>
        })}
        {can() && <More title="Add a size"><Form button="Add size" done="Added" save={async (v) => { await admin.addPack({ product_id: id, ...packRow(v) }); await product.reload() }}><PackFields /></Form></More>}

        {can('sourcing', 'quality') && (
          <>
            <h2>Tests</h2>
            <Show from={checks} empty="No tests yet.">{(all) => <Checks of={all} />}</Show>
            {can('quality') && <LabTest of={{ product_id: id }} title="Record a lab test" onDone={checks.reload} />}
            {can('quality') && <SampleTest productId={id} onDone={checks.reload} />}
          </>
        )}
      </>
    )}</Show>
  )
}
