import { defineMiddleware } from 'astro:middleware'

// The same protection as in public/_headers. Cloudflare uses that file only for pages that are prepared in advance.
export const onRequest = defineMiddleware(async ({ isPrerendered }, next) => {
  const response = await next()
  if (isPrerendered) return response
  response.headers.append('Content-Security-Policy', "frame-ancestors 'none'")
  response.headers.set('X-Content-Type-Options', 'nosniff')
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin')
  response.headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
  response.headers.set('Strict-Transport-Security', 'max-age=31536000')
  return response
})
