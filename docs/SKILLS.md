# Skills used in this project

Skills are ready-made instructions that Claude Code loads before a task. At the start of each phase, Claude reads this list and uses the skills for that phase.

If a skill disagrees with `CLAUDE.md`, `CLAUDE.md` wins. One skill is chosen for each job, so that two skills do not give opposite advice.

## In every phase

| Job | Skill |
| --- | --- |
| Agree on the plan before coding | `superpowers:brainstorming`, then `superpowers:writing-plans` |
| Write the test first | `superpowers:test-driven-development` |
| Keep the code short | `concise-code:concise-code` |
| Any database change | `supabase:supabase` and `supabase:supabase-postgres-best-practices` |
| Find the real cause of a bug | `superpowers:systematic-debugging` |
| Prove it works before saying "done" | `superpowers:verification-before-completion` |
| Review at the end of the phase | `code-review` |

## By phase

| Phase | Skills |
| --- | --- |
| 2. Login and admin panel | `form-design`, `error-handling-ux`, `ux-writing`, `better-accessibility`, `break-ui` |
| 3. Design and shop pages | `frontend-design:frontend-design`, `color-system`, `web-typography`, `copywriting`, `seo`, `core-web-vitals`, `fix-layout-shift`, `responsiveness-check`, `better-accessibility`, `privacy-policy` |
| 4. Checkout and payment | `razorpay-webhooks`, `security-threat-model`, `form-design`, `error-handling-ux` |
| 5. Packing, courier and refunds | `razorpay-webhooks`, `form-design`, `break-ui`, `dataviz` for the reports |
| 6. Final checks and launch | `security-audit`, `github-actions-hardening`, `accessibility`, `core-web-vitals`, `ux-audit` |
| 7. Mobile app | `react-native-design`, `mobile-app-ui-design` |

## From the companies whose services we use

| Skill | From | Used in |
| --- | --- | --- |
| `workers-best-practices`, `cf-cli` | `cloudflare/skills`, installed on 23 December 2026 | Every phase from 2 |
| `resend`, `email-best-practices` | `resend/resend-skills`, installed on 23 December 2026 | From the first email we send |
| Expo skills | `expo/skills`, not installed | Phase 7. Choose them then, because they change often |

No good skill was found for Shiprocket, GST invoices or Indian food rules. For those, and for Astro, use the current official documents.

## Not used

Skills for Vercel, Next.js, Clerk, Stripe, Tailwind, shadcn and Figma, because this project does not use those tools.
