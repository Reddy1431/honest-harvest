import type { APIRoute } from 'astro'
import { categories, productCards } from '../lib/shop.ts'

export const prerender = false

export const GET: APIRoute = async ({ site, url }) => {
  const [kinds, products] = await Promise.all([categories(), productCards()])
  const pages = ['', 'about', 'how-we-test', 'contact', ...['delivery', 'refunds', 'privacy', 'terms'].map((page) => `policies/${page}`),
    ...kinds.map((kind) => `category/${kind.slug}`), ...products.filter((product) => !product.is_sample).map((product) => `product/${product.slug}`)]
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${pages.map((page) => `<url><loc>${new URL(page, site ?? url.origin)}</loc></url>`).join('\n')}
</urlset>`, { headers: { 'content-type': 'application/xml', 'cache-control': 'public, max-age=3600' } })
}
