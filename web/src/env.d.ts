// The keys are entered in Cloudflare, so any of them may be missing.
declare module 'cloudflare:workers' {
  export const env: import('./lib/server.ts').Keys
  export const waitUntil: (work: Promise<unknown>) => void
}
