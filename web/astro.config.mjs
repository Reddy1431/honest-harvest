import cloudflare from '@astrojs/cloudflare'
import react from '@astrojs/react'
import { defineConfig, envField } from 'astro/config'
import { existsSync } from 'node:fs'

// On this computer the values come from .env. On Cloudflare they are build variables.
if (existsSync('.env')) process.loadEnvFile('.env')
const supabase = process.env.SUPABASE_URL || 'https://not-connected.invalid'

// Pages are prepared in advance. A page or route runs on the server only if it says "prerender = false".
// Sessions and image processing are off so that Cloudflare does not create extra services.
export default defineConfig({
  adapter: cloudflare({ imageService: 'compile' }),
  integrations: [react()],
  session: false,
  env: {
    schema: {
      SUPABASE_URL: envField.string({ context: 'client', access: 'public', default: supabase }),
      SUPABASE_PUBLISHABLE_KEY: envField.string({ context: 'client', access: 'public', default: 'not-connected' }),
    },
  },
  security: {
    // The browser refuses any script, style or connection that is not listed here. More rules are in public/_headers.
    csp: {
      directives: [
        "default-src 'self'", `connect-src 'self' ${supabase}`, `img-src 'self' data: blob: ${supabase}`,
        "object-src 'none'", "base-uri 'self'", "form-action 'self'",
      ],
    },
  },
})
