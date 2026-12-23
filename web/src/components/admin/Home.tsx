import { showDate, showKilos, today } from '../../lib/units.ts'
import { menu } from './Admin.tsx'
import { admin, Show, Title, useData, useMe } from './parts.tsx'

export function Home() {
  const { can } = useMe()
  const low = useData(admin.lowStock)
  const expiring = useData(admin.nearExpiry)
  const waiting = useData(async () => (await admin.batches()).filter((batch) => batch.status === 'waiting'))
  return (
    <>
      <Title>Start</Title>
      <div className="tiles">
        {can('sourcing') && <a className="button" href="#/buying/new">Record a purchase</a>}
        {menu.filter(({ roles }) => can(...roles)).map(({ path, title }) => <a key={path} className="button light" href={`#/${path}`}>{title}</a>)}
      </div>
      <h2>Waiting for a quality check</h2>
      <Show from={waiting} empty="Nothing is waiting.">{(all) => (
        <ul className="list">{all.map((b) => <li key={b.id}><a href={`#/batches/${b.id}`}><strong>{b.batch_no}</strong> {b.products?.name}<p>Arrived {showDate(b.received_on)} · {showKilos(b.received_g)}</p></a></li>)}</ul>
      )}</Show>
      <h2>Expiring soon</h2>
      <Show from={expiring} empty="Nothing expires soon.">{(all) => (
        <ul className="list">{all.map((b) => (
          <li key={b.batch_id}><a href={`#/batches/${b.batch_id}`}><strong>{b.batch_no}</strong> {b.product_name}
            <p className={b.expires_on <= today() ? 'error' : 'warn'}>{b.expires_on <= today() ? 'Expired. Throw it away: ' : 'Expires '}{showDate(b.expires_on)}</p>
            <p>{[b.packs > 0 && `${b.packs} packs`, b.loose_g > 0 && `${showKilos(b.loose_g)} not packed`].filter(Boolean).join(' · ')}</p></a></li>
        ))}</ul>
      )}</Show>
      <h2>Low stock</h2>
      <Show from={low} empty="Everything on sale has enough stock.">{(all) => (
        <ul className="list">{all.map((s) => <li key={s.pack_size_id}><a href={`#/products/${s.product_id}`}><strong>{s.product_name}, {s.label}</strong><p className="warn">{s.packs ? `Only ${s.packs} packs left` : 'Sold out'}</p></a></li>)}</ul>
      )}</Show>
    </>
  )
}
