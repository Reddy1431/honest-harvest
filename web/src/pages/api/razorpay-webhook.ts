import type { APIRoute } from 'astro'
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from 'astro:env/client'
import { env, waitUntil } from 'cloudflare:workers'
import { answer, razorpayMessage } from '../../lib/server.ts'

export const prerender = false
export const POST: APIRoute = ({ request }) => answer(() => razorpayMessage(request, { ...env, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY }, waitUntil))
