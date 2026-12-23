import type { APIRoute } from 'astro'

// The test site stays out of search engines. Only the live shop has an address set.
export const GET: APIRoute = ({ site }) => new Response(site
  ? `User-agent: *\nDisallow: /admin/\nDisallow: /account\nDisallow: /cart\nDisallow: /checkout\nDisallow: /api/\n\nSitemap: ${new URL('sitemap.xml', site)}\n`
  : 'User-agent: *\nDisallow: /\n')
