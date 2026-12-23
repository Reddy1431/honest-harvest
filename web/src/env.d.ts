// Values set in Cloudflare: Settings > Variables and Secrets.
declare module 'cloudflare:workers' {
  export const env: import('./lib/categories.ts').Settings
}
