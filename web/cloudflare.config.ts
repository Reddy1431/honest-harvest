import { bindings, defineConfig } from 'cf/config'

// These two are public values, filled in from Cloudflare's build variables.
// Real secrets must use bindings.secret() and be entered in Cloudflare, never here.
const fromBuild = (name: string) => bindings.text(process.env[name] ?? '')

export default defineConfig({
  worker: {
    name: 'honest-harvest-test',
    compatibilityDate: '2026-12-01',
    entrypoint: '@astrojs/cloudflare/entrypoints/server',
    env: {
      ASSETS: bindings.assets(),
      SUPABASE_URL: fromBuild('SUPABASE_URL'),
      SUPABASE_PUBLISHABLE_KEY: fromBuild('SUPABASE_PUBLISHABLE_KEY'),
    },
    observability: { enabled: true },
  },
})
