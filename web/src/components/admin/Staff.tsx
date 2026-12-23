import type { ComponentProps } from 'react'
import type { Role } from '../../lib/admin.ts'
import type { ShopDetails } from '../../lib/shop.ts'
import { fromPaise, showDate, toPaise } from '../../lib/units.ts'
import { Choice, Count, Field, Form, Phone, Rupees, Tick, type Values } from '../form.tsx'
import { admin, More, Show, Title, useData } from './parts.tsx'

const roles: Record<Role, string> = { sourcing: 'Sourcing: suppliers and buying', quality: 'Quality: checks and stopping batches', packing: 'Packing: packs and stock', owner: 'Owner: everything' }

export function Staff() {
  const list = useData(admin.staff)
  return (
    <>
      <Title>Staff</Title>
      <Show from={list}>{(all) => all.map((person) => (
        <section key={person.user_id} className="card">
          <strong>{person.email}</strong>
          <p>{person.two_step ? 'Two-step login is on' : 'Two-step login not set up yet'}{person.last_sign_in_at && ` · last sign-in ${showDate(person.last_sign_in_at)}`}</p>
          <ul>{person.roles.map((role) => (
            <li key={role}>{roles[role].split(':')[0]}
              <More title="Remove this role">
                <Form button={`Remove ${roles[role].split(':')[0]}`} save={async () => { await admin.removeStaff(person.user_id, role); await list.reload() }}><p>They lose this access at once.</p></Form>
              </More></li>
          ))}</ul>
        </section>
      ))}</Show>
      <h2>Add staff</h2>
      <p>Ask them to sign in on the website once. Then add their email here.</p>
      <Form button="Add this role" done="Added" save={async ({ email = '', role }) => { await admin.addStaff(email, role as Role); await list.reload() }}>
        <Field label="Email" name="email" type="email" required autoComplete="off" help="Enter an email like name@example.com" />
        <Choice label="What will they do?" name="role" options={roles} />
      </Form>
    </>
  )
}

export function Settings() {
  const settings = useData(admin.settings)
  const categories = useData(admin.categories)
  return (
    <>
      <Title>Settings</Title>
      <Show from={settings}>{(s) => {
        const text = (label: string, name: keyof ShopDetails, more: ComponentProps<typeof Field> | object = {}) =>
          <Field label={label} name={name} maxLength={300} defaultValue={s[name] ?? ''} {...more} />
        const save = async (v: Values) => {
          await admin.changeSettings(Object.fromEntries(Object.entries(v).map(([name, value]) => [name, value.trim() || null])))
          await settings.reload()
        }
        return (
          <>
            <h2>Alerts</h2>
            <Form button="Save alerts" save={save}>
              <Count label="Warn me this many days before expiry" name="expiry_alert_days" required defaultValue={s.expiry_alert_days} />
            </Form>
            <h2>Orders and delivery</h2>
            {s.delivery_paise_per_kg === null && <p className="warn">Nobody can order until you set the delivery price.</p>}
            <Form button="Save order rules" done="Saved" save={async (v) => {
              await admin.changeSettings({
                delivery_paise_per_kg: toPaise(v.perKg ?? ''), cod_max_paise: toPaise(v.cod ?? ''), delivery_days: Number(v.days), extra_days_made_to_order: Number(v.extra),
                complaint_days: Number(v.complaint) || null, pickup_pincode: v.pickup || null, pickup_name: v.pickupName?.trim(), deliver_to: v.areas?.split(',').map((start) => start.trim()).filter(Boolean),
              })
            }}>
              <Rupees label="Delivery price for each kilo" name="perKg" required hint="Counted for every started half kilo of packed weight." defaultValue={s.delivery_paise_per_kg === null ? '' : fromPaise(s.delivery_paise_per_kg)} />
              <Rupees label="Largest order for cash on delivery" name="cod" hint="Leave it empty to switch cash on delivery off." defaultValue={s.cod_max_paise === null ? '' : fromPaise(s.cod_max_paise)} />
              <Field label="Pincodes we deliver to" name="areas" required hint="First digits, with commas. 50 is Telangana. 51, 52 and 53 are Andhra Pradesh. For all of India enter 1, 2, 3, 4, 5, 6, 7, 8." defaultValue={s.deliver_to.join(', ')} />
              <Count label="Days until delivery" name="days" required defaultValue={s.delivery_days} />
              <Count label="Extra days for food made to order" name="extra" required defaultValue={s.extra_days_made_to_order} />
              <Count label="Days to report a problem after delivery" name="complaint" defaultValue={s.complaint_days ?? ''} />
              <Field label="Pincode of our packing centre" name="pickup" inputMode="numeric" pattern="[1-9][0-9]{5}" help="Enter the 6 digits" hint="Needed to compare couriers." defaultValue={s.pickup_pincode ?? ''} />
              <Field label="Name of our pickup address in Shiprocket" name="pickupName" required maxLength={36} defaultValue={s.pickup_name} />
            </Form>
            <h2>Shop details</h2>
            <p>Customers see these on the contact page, in emails and on invoices.</p>
            <Form button="Save shop details" save={save}>
              {text('Business name', 'legal_name')}
              {text('Address', 'address', { rows: 3 })}
              {text('State', 'state', { required: true })}
              <Phone label="Phone" name="phone" defaultValue={s.phone ?? ''} />
              <Phone label="WhatsApp number" name="whatsapp" hint="With country code, for example +91 98765 43210" defaultValue={s.whatsapp ?? ''} />
              {text('Email', 'support_email', { type: 'email', help: 'Enter an email like name@example.com' })}
              {text('Hours', 'support_hours', { hint: 'For example Monday to Saturday, 10 am to 6 pm' })}
              {text('Person for unsolved complaints', 'contact_person')}
              {text('FSSAI licence number', 'fssai_number', { inputMode: 'numeric', pattern: '[0-9]{14}', help: 'Enter the 14 digits' })}
              {text('GST number', 'gstin', { pattern: '[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]', help: 'Enter the 15 letters and numbers, in capitals', autoComplete: 'off' })}
            </Form>
          </>
        )
      }}</Show>
      <h2>Buying rules</h2>
      <p>A rule appears in the shop only after you mark it as settled.</p>
      <Show from={categories}>{(all) => all.map((c) => (
        <More key={c.id} title={`${c.name}${c.rule_settled ? '' : ', not settled'}`}>
          <Form button="Save rule" done="Saved" save={async (v) => {
            await admin.changeCategory(c.id, { we_buy: v.buy?.trim(), we_reject: v.reject?.trim(), rule_settled: v.settled === 'yes' })
            await categories.reload()
          }}>
            <Field label="We buy" name="buy" required rows={2} maxLength={300} defaultValue={c.we_buy} />
            <Field label="We refuse" name="reject" required rows={2} maxLength={300} defaultValue={c.we_reject} />
            <Tick label="Settled, show it in the shop" name="settled" defaultChecked={c.rule_settled} />
          </Form>
        </More>
      ))}</Show>
    </>
  )
}
