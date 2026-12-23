import cloudflare from '@astrojs/cloudflare'
import react from '@astrojs/react'
import { defineConfig } from 'astro/config'

// Pages are prepared in advance. A page or route runs on the server only if it says "prerender = false".
// Sessions and image processing are off so that Cloudflare does not create extra services.
export default defineConfig({
  adapter: cloudflare({ imageService: 'compile' }),
  integrations: [react()],
  session: false,
})
