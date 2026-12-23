import { useState } from 'react'
import { showDate, showRupees, today, toPaise } from '../../lib/units.ts'
import { Choice, Count, Field, Form, Rupees } from '../form.tsx'
import { admin, More, Show, Title, useData } from './parts.tsx'

export function Coupons() {
  const list = useData(admin.coupons)
  const [kind, setKind] = useState('percent')
  return (
    <>
      <Title>Coupons</Title>
      <Show from={list} empty="No coupons yet.">{(all) => (
        <ul className="list">
          {all.map((c) => {
            const over = c.ends_at !== null && Date.parse(c.ends_at) < Date.now()
            return (
              <li key={c.id}>
                <strong>{c.code}</strong> {c.percent_off ? `${c.percent_off}% off` : `${showRupees(c.amount_off_paise!)} off`}
                <p>{[!c.active ? 'Switched off' : over ? 'Finished' : 'Active', `used ${c.coupon_uses.length}${c.max_uses ? ` of ${c.max_uses}` : ''} times`,
                  c.min_order_paise > 0 && `food worth ${showRupees(c.min_order_paise)} or more`, c.max_discount_paise && `at most ${showRupees(c.max_discount_paise)} off`,
                  c.ends_at && `until ${showDate(c.ends_at)}`].filter(Boolean).join(' · ')}</p>
                <More title={c.active ? 'Switch off' : 'Switch on'}>
                  <Form button={`${c.active ? 'Switch off' : 'Switch on'} ${c.code}`} save={async () => { await admin.changeCoupon(c.id, { active: !c.active }); await list.reload() }}>
                    <p>{c.active ? 'New orders cannot use it. Orders already made keep their discount.' : 'Customers can use it again.'}</p>
                  </Form>
                </More>
              </li>
            )
          })}
        </ul>
      )}</Show>
      <h2>New coupon</h2>
      <Form button="Add coupon" done="Added" onChange={(v) => setKind(v.kind ?? 'percent')} save={async (v) => {
        await admin.addCoupon({
          code: v.code?.trim().toUpperCase(),
          ...(v.kind === 'amount' ? { amount_off_paise: toPaise(v.off ?? '') } : { percent_off: Number(v.off), max_discount_paise: toPaise(v.most ?? '') }),
          min_order_paise: toPaise(v.min ?? '') ?? 0, max_uses: Number(v.uses) || null, max_uses_per_customer: Number(v.each) || 1, ends_at: v.ends ? `${v.ends}T23:59:59+05:30` : null,
        })
        setKind('percent')
        await list.reload()
      }}>
        <Field label="Code" name="code" required autoComplete="off" autoCapitalize="characters" pattern="\s*[A-Za-z0-9]{3,20}\s*" help="Use 3 to 20 letters and numbers, without spaces" />
        <Choice label="Kind of discount" name="kind" value="percent" options={{ percent: 'Percent', amount: 'Rupees' }} />
        {kind === 'amount'
          ? <Rupees key="amount" label="Rupees off" name="off" required />
          : <><Count key="percent" label="Percent off" name="off" required pattern="[1-9][0-9]?|100" help="Enter a number from 1 to 100" /><Rupees label="Most rupees off" name="most" hint="Protects you on large orders." /></>}
        <Rupees label="Smallest order, food only" name="min" />
        <Count label="How many orders can use it" name="uses" />
        <Count label="Uses for each customer" name="each" required defaultValue={1} />
        <Field label="Last day" name="ends" type="date" min={today()} />
      </Form>
    </>
  )
}
