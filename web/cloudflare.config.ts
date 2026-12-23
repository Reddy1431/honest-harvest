import { bindings, defineConfig } from 'cf/config'

export default defineConfig({
  worker: {
    name: 'honest-harvest-test',
    compatibilityDate: '2026-12-01',
    entrypoint: '@astrojs/cloudflare/entrypoints/server',
    env: { ASSETS: bindings.assets() },
    observability: { enabled: true },
  },
})
