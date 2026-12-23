import { bindings, defineConfig } from 'cf/config'

// Secret keys are not listed here. They are entered in Cloudflare and are optional until the owner has them.
export default defineConfig({
  worker: {
    name: 'honest-harvest-test',
    compatibilityDate: '2026-12-01',
    entrypoint: '@astrojs/cloudflare/entrypoints/server',
    env: { ASSETS: bindings.assets() },
    observability: { enabled: true },
  },
})
