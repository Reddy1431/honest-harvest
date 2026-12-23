import type { APIContext } from 'astro'

// Only the pages that open the payment window may load anything from Razorpay.
export function allowRazorpay(csp: APIContext['csp']) {
  const razorpay = 'https://*.razorpay.com'
  csp?.insertScriptResource("'self'")
  csp?.insertScriptResource(razorpay)
  csp?.insertStyleResource({ resource: "'unsafe-inline'", kind: 'attribute' }) // Razorpay's window sets its own size and place
  csp?.insertDirective(`connect-src ${razorpay}`)
  csp?.insertDirective(`img-src ${razorpay}`)
  csp?.insertDirective(`frame-src ${razorpay}`)
}
