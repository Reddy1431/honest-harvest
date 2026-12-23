// Values declared in cloudflare.config.ts.
declare module 'cloudflare:workers' {
  export const env: import('./lib/categories.ts').Settings
}
