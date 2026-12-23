import type { Role } from '../../lib/admin.ts'
import { showDate } from '../../lib/units.ts'
import { Choice, Count, Field, Form } from '../form.tsx'
import { admin, More, Show, Title, useData } from './parts.tsx'

const roles: Record<Role, string> = { sourcing: 'Sourcing: suppliers and buying', quality: 'Quality: checks and stopping batches', packing: 'Packing: packs and stock', owner: 'Owner: everything' }

export function Staff() {
  const list = useData(admin.staff)
  const settings = useData(admin.settings)
  return (
    <>
      <Title>Staff and settings</Title>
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
      <h2>Settings</h2>
      <Show from={settings}>{(s) => (
        <Form button="Save settings" save={async ({ days }) => { await admin.changeSettings({ expiry_alert_days: Number(days) }); await settings.reload() }}>
          <Count label="Warn me this many days before expiry" name="days" required defaultValue={s.expiry_alert_days} />
        </Form>
      )}</Show>
    </>
  )
}
