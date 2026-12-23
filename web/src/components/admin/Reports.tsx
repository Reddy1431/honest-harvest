// What we sold, what we earned and what we lost. The database does the sums.
import { useState } from 'react'
import type { Report } from '../../lib/admin.ts'
import { showDate, showKilos, showRupees, today } from '../../lib/units.ts'
import { Field, Form } from '../form.tsx'
import { admin, Facts, More, Show, Title, useData } from './parts.tsx'

const minus = (paise: number) => paise ? `−${showRupees(paise)}` : showRupees(0)

export function Reports() {
  const [[from, to], setDates] = useState<[string, string]>([`${today().slice(0, 8)}01`, today()])
  const report = useData(() => admin.report(from, to), [from, to])
  return (
    <>
      <Title>Reports</Title>
      <Form button="Show" save={async (v) => setDates([v.from ?? from, v.to ?? to])}>
        <div className="three"><Field label="From" name="from" type="date" required max={today()} defaultValue={from} /><Field label="To" name="to" type="date" required max={today()} defaultValue={to} /></div>
      </Form>
      <Show from={report}>{(r) => !r.orders && !r.cancelled && !r.waste.length ? <p className="empty">Nothing was sold in these days.</p> : (
        <>
          <h2>Sales</h2>
          <p className="big">{showRupees(r.total_paise)}<small> from {r.orders} {r.orders === 1 ? 'order' : 'orders'}</small></p>
          {r.by_day.length > 0 && <Bars days={r.by_day} from={from} to={to} />}
          <Facts of={{
            Food: showRupees(r.food_paise), 'Delivery fees': showRupees(r.delivery_paise), 'Paid to couriers': minus(r.courier_paise), 'Refunds sent': minus(r.refunds_paise),
            Cancelled: `${r.cancelled} ${r.cancelled === 1 ? 'order' : 'orders'}, not counted above`,
            Customers: r.customers, 'Bought before': `${r.repeat_customers} of ${r.customers}`,
          }} />
          <h2>Profit by product</h2>
          <p>Price without GST, minus what we paid the farmer, minus refunds. Packaging, courier, payment fees and staff are not in it.</p>
          <div className="scroll" tabIndex={0} role="region" aria-label="Profit by product">
            <table>
              <thead><tr><th>Product</th><th>Profit</th><th>Packs</th><th>Sales</th><th>Buying</th><th>Refunds</th></tr></thead>
              <tbody>{r.products.map((p) => (
                <tr key={p.name}><td>{p.name}</td><td>{p.profit_paise === null ? 'No batch yet' : <strong>{showRupees(p.profit_paise)}</strong>}</td><td>{p.packs}</td><td>{showRupees(p.income_paise)}</td>
                  <td>{showRupees(p.cost_paise ?? 0)}</td><td>{showRupees(p.refunds_paise)}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <h2>Thrown away or lost</h2>
          {r.waste.length ? <Facts of={Object.fromEntries(r.waste.map((w) => [w.name, `${showKilos(w.grams)}, bought for ${showRupees(w.cost_paise)}`]))} /> : <p className="empty">Nothing.</p>}
        </>
      )}</Show>
    </>
  )
}

// One bar for each day, or for each month when the time is longer. Touch a bar to read it. The table has the same numbers.
function Bars({ days, from, to }: { days: Report['by_day']; from: string; to: string }) {
  const [chosen, setChosen] = useState<number>()
  const next = (day: string) => new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10)
  const all: string[] = []
  for (let day = from; day <= to; day = next(day)) all.push(day)
  const monthly = all.length > 35
  const month = (day: string) => new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(day))
  const groups = [...Map.groupBy(all, (day) => monthly ? day.slice(0, 7) : day)].map(([key, inside]) => {
    const sold = days.filter(({ day }) => day.startsWith(key))
    return { name: monthly ? month(inside[0]!) : showDate(key), orders: sold.reduce((sum, d) => sum + d.orders, 0), paise: sold.reduce((sum, d) => sum + d.total_paise, 0) }
  })
  const most = Math.max(...groups.map(({ paise }) => paise)), best = groups.findIndex(({ paise }) => paise === most), shown = groups[chosen ?? best]!
  return (
    <figure className="chart">
      <figcaption>{chosen === undefined && 'Best: '}{shown.name}, <strong>{showRupees(shown.paise)}</strong> from {shown.orders} {shown.orders === 1 ? 'order' : 'orders'}</figcaption>
      <div className="bars" aria-hidden="true" onPointerLeave={() => setChosen(undefined)}>
        {groups.map(({ name, paise }, index) => (
          <span key={name} className={index === (chosen ?? best) ? 'on' : ''} onPointerEnter={() => setChosen(index)} onPointerDown={() => setChosen(index)}><i style={{ height: `${(paise / most) * 100}%` }} /></span>
        ))}
      </div>
      <p className="ends" aria-hidden="true"><span>{groups[0]!.name}</span>{groups.length > 1 && <span>{groups.at(-1)!.name}</span>}</p>
      <More title="See the numbers">
        <table><thead><tr><th>{monthly ? 'Month' : 'Day'}</th><th>Orders</th><th>Sales</th></tr></thead>
          <tbody>{groups.filter(({ orders }) => orders).map(({ name, orders, paise }) => <tr key={name}><td>{name}</td><td>{orders}</td><td>{showRupees(paise)}</td></tr>)}</tbody></table>
      </More>
    </figure>
  )
}
