import type { APIRoute } from 'astro'
import { env } from 'cloudflare:workers'
import { getCategories } from '../../lib/categories.ts'

export const prerender = false

export const GET: APIRoute = () => getCategories(env)
