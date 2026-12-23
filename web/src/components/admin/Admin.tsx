// The admin panel: checks who is there, then shows the screen for the address after #.
import { type ReactNode, useCallback, useEffect, useState } from 'react'
import type { Role } from '../../lib/admin.ts'
import { explain } from '../../lib/errors.ts'
import { db } from '../../lib/supabase.ts'
import { forgetDrafts } from '../form.tsx'
import { BatchDetail, BatchList, Receive, StockList } from './Batches.tsx'
import { Coupons } from './Coupons.tsx'
import { Home } from './Home.tsx'
import { OrderDetail, OrderList } from './Orders.tsx'
import { admin, go, type Me, MeContext, Title, useRoute } from './parts.tsx'
import { Problems, Refunds } from './Problems.tsx'
import { ProductDetail, ProductForm, ProductList } from './Products.tsx'
import { Buy, PurchaseDetail, PurchaseList } from './Purchases.tsx'
import { Reports } from './Reports.tsx'
import { Settings, Staff } from './Staff.tsx'
import { SupplierDetail, SupplierForm, SupplierList } from './Suppliers.tsx'
import { AddAuthenticator, EnterCode } from './TwoStep.tsx'

type Screen = { title: string; roles: Role[]; show: (id: number) => ReactNode; one?: (id: number) => ReactNode; add?: () => ReactNode; addRoles?: Role[] }
const screens: Record<string, Screen> = {
  orders: { title: 'Orders', roles: ['packing'], show: () => <OrderList />, one: (id) => <OrderDetail key={id} id={id} /> },
  problems: { title: 'Problems', roles: ['quality'], show: () => <Problems /> },
  refunds: { title: 'Refunds', roles: [], show: () => <Refunds /> },
  suppliers: { title: 'Suppliers', roles: ['sourcing', 'quality'], show: () => <SupplierList />, one: (id) => <SupplierDetail id={id} />, add: () => <SupplierForm />, addRoles: ['sourcing'] },
  buying: { title: 'Buying', roles: ['sourcing', 'quality'], show: () => <PurchaseList />, one: (id) => <PurchaseDetail id={id} />, add: () => <Buy />, addRoles: ['sourcing'] },
  batches: { title: 'Batches', roles: ['sourcing', 'quality', 'packing'], show: () => <BatchList />, one: (id) => <BatchDetail id={id} /> },
  stock: { title: 'Stock', roles: ['sourcing', 'quality', 'packing'], show: () => <StockList /> },
  products: { title: 'Products', roles: ['sourcing', 'quality', 'packing'], show: () => <ProductList />, one: (id) => <ProductDetail id={id} />, add: () => <ProductForm />, addRoles: [] },
  reports: { title: 'Reports', roles: [], show: () => <Reports /> },
  coupons: { title: 'Coupons', roles: [], show: () => <Coupons /> },
  staff: { title: 'Staff', roles: [], show: () => <Staff /> },
  settings: { title: 'Settings', roles: [], show: () => <Settings /> },
}
const hidden: Record<string, Screen> = {
  receive: { title: 'Goods arrived', roles: ['sourcing'], show: (id) => <Receive purchaseId={id} />, one: (id) => <Receive purchaseId={id} /> },
}
export const menu = Object.entries(screens).map(([path, { title, roles }]) => ({ path, title, roles }))
const allowed = (me: Me, roles: Role[] = []) => me.roles.includes('owner') || roles.some((role) => me.roles.includes(role))

type State = { step: 'loading' | 'code' | 'setup' | 'stranger' | 'ready' | 'problem'; me?: Me; problem?: string }

export default function Admin() {
  const [state, setState] = useState<State>({ step: 'loading' })
  const [page, id] = useRoute()

  const enter = useCallback(async () => {
    const { data: { session } } = await db.auth.getSession()
    if (!session) return location.replace(`/login?next=${encodeURIComponent('/admin/' + location.hash)}`)
    try {
      const me: Me = { id: session.user.id, email: session.user.email ?? '', roles: await admin.myRoles(session.user.id) }
      const { data: level, error } = await db.auth.mfa.getAuthenticatorAssuranceLevel()
      if (error) throw error
      setState({ me, step: !me.roles.length ? 'stranger' : level.currentLevel === 'aal2' ? 'ready' : level.nextLevel === 'aal2' ? 'code' : 'setup' })
    } catch (error) {
      setState({ step: 'problem', problem: explain(error) })
    }
  }, [])
  useEffect(() => {
    void enter()
    const { data } = db.auth.onAuthStateChange((event) => { if (event === 'SIGNED_OUT') location.replace('/login?next=/admin/') })
    return () => data.subscription.unsubscribe()
  }, [enter])

  const signOut = async () => {
    forgetDrafts()
    await db.auth.signOut({ scope: 'local' })
  }
  const { me, step } = state
  const out = <button type="button" className="plain" onClick={() => void signOut()}>Sign out</button>

  if (step === 'loading') return <main id="main"><p role="status">Loading…</p></main>
  if (step === 'problem') return <main id="main"><div role="alert" className="box"><p>{state.problem}</p><button type="button" onClick={() => void enter()}>Try again</button></div>{out}</main>
  if (step === 'code') return <main id="main"><EnterCode onDone={() => void enter()} />{out}</main>
  if (step === 'setup') return <main id="main"><AddAuthenticator first onDone={() => void enter()} />{out}</main>
  if (!me || step === 'stranger') return <main id="main"><h1>This page is for staff</h1><p>You are signed in as <strong>{me?.email}</strong>. If you work here, ask the owner to add this email.</p><p><a href="/">Go to the shop</a></p>{out}</main>

  const screen = screens[page ?? ''] ?? hidden[page ?? '']
  const view = !page ? <Home />
    : page === 'me' ? <Mine email={me.email} out={out} />
      : !screen ? <><Title>Page not found</Title><p><a href="#/">Go to the start</a></p></>
        : !allowed(me, id === 'new' ? screen.addRoles : screen.roles) ? <><Title>Not for your role</Title><p>Your role does not include this screen. Ask the owner if you need it.</p></>
          : id === 'new' && screen.add ? screen.add()
            : id && screen.one ? screen.one(Number(id)) : screen.show(Number(id))
  return (
    <MeContext value={me}>
      <nav aria-label="Admin">
        <a href="#/" aria-current={!page ? 'page' : undefined}>Start</a>
        {menu.filter(({ roles }) => allowed(me, roles)).map(({ path, title }) => <a key={path} href={`#/${path}`} aria-current={page === path ? 'page' : undefined}>{title}</a>)}
        <a href="#/me" aria-current={page === 'me' ? 'page' : undefined}>My login</a>
      </nav>
      <main id="main" tabIndex={-1}>{view}</main>
    </MeContext>
  )
}

function Mine({ email, out }: { email: string; out: ReactNode }) {
  const [adding, setAdding] = useState(false)
  if (adding) return <AddAuthenticator onDone={() => { setAdding(false); go('me') }} />
  return (
    <>
      <Title>My login</Title>
      <p>Signed in as <strong>{email}</strong>, with two-step login.</p>
      <p>Add a second authenticator, so that a lost phone does not lock you out.</p>
      <button type="button" onClick={() => setAdding(true)}>Add a second authenticator</button>
      {out}
    </>
  )
}
