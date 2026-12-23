import type { APIRoute } from 'astro'
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from 'astro:env/client'
import { env, waitUntil } from 'cloudflare:workers'
import { cancel, closeAccount, courierMessage, parcel, refund } from '../../lib/fulfilment.ts'
import { answer, checkout, checkPayment, type Later, razorpayMessage, type Settings } from '../../lib/server.ts'

const actions = new Map<string | undefined, (request: Request, s: Settings, later: Later) => Promise<object>>([
  ['checkout', checkout], ['payment', checkPayment], ['razorpay-webhook', razorpayMessage],
  ['parcel', parcel], ['courier-update', courierMessage], ['cancel', cancel], ['refund', refund], ['close-account', closeAccount],
])
export const prerender = false
export const POST: APIRoute = ({ params, request }) => {
  const action = actions.get(params.action)
  return action ? answer(() => action(request, { ...env, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY }, waitUntil)) : Response.json({ message: 'Not found' }, { status: 404 })
}
