# Honest Harvest

Own-brand food shop. We buy from farmers and small makers, test, pack and sell under our own brand. There are no outside sellers. The full business plan is in `docs/PLAN.md`. Read it before starting a new phase.

The owner builds this alone and does not want to manage many services. Keep everything simple.

## Stack

- TypeScript everywhere, one repository
- Website and admin: Astro with React, on Cloudflare Workers
- Database, login, files: Supabase (PostgreSQL, Auth, Storage)
- Payments: Razorpay
- Courier: Shiprocket
- Email: Resend
- Mobile, after the website is live: Expo (React Native)

Do not add another service or a large library without asking. Do not use Vercel, Next.js, Clerk or Neon.

## Folders

- `web/` website, admin panel and server routes
- `supabase/migrations/` every database change
- `mobile/` Expo app (phase 7)
- `docs/` plan, decisions and setup steps

## How to work

1. Work on one phase from `docs/PROMPTS.md` at a time. Do not start the next one until the owner says so.
2. Before coding, give a short plan and list anything unclear. Wait for approval.
3. Write the fewest lines that do the job properly. Do not break or rewrite working features.
4. Run type checks and tests before saying something is done. If something fails or was not tested, say so.
5. End each phase with: what was built, how to check it on a phone, and what the owner must do.
6. Record important decisions in `docs/DECISIONS.md`, one line each.
7. Look up current documentation for Astro, Cloudflare, Supabase, Razorpay, Shiprocket and Expo instead of relying on memory.

## Rules that must not be broken

### Money and orders
- Store money in paise as whole numbers. Never use decimals for money.
- Calculate prices, discounts, delivery fee and total on the server. Never trust amounts sent by the browser.
- Verify the Razorpay signature on the server, and treat the webhook as the final word on payment status.
- Handle repeated webhooks and double taps safely: one payment makes one order.
- Reduce stock inside a database transaction. Stock can never go below zero.
- Never delete orders, purchases, batches or refunds. Change their status and keep a history.

### Food safety
- Every item sold is linked to a batch, and every batch to a supplier.
- A batch cannot be sold until its quality check is marked passed.
- Sell the earliest expiry first. Never sell an expired batch.
- An admin can stop a batch in one action and see every customer who bought it.

### Security
- Turn on row level security for every table. Customers can read only their own data.
- Admin roles: owner, sourcing, quality, packing. Check the role on the server for every admin action.
- Admin accounts use two-step login.
- Keep secrets in Cloudflare and Supabase settings. Never put them in code, logs, commits or chat. Keep `.env.example` with names only.
- Use test keys and the test database during development. Never touch live data without clear approval.

### Free plan limits
- Cloudflare's free plan allows 10 ms of processing per request. Prepare pages in advance where possible and keep server routes small.
- Supabase free: 500 MB database and 1 GB files. Compress images before upload.
- Resend free: 100 emails a day.

## Design

- English only.
- Phone first. Check every screen at 360 px width, then on desktop.
- Natural and premium: deep green, cream and a small amount of warm yellow. Define colours, fonts and spacing once and reuse them.
- Clear text, large tap areas, and proper loading, empty and error states on every screen.
- No fake reviews, ratings, test results or health claims, even as sample content. Mark placeholders clearly.
- Main content appears within 2.5 seconds on a mid-range phone.

## Tests required

- Price, discount and delivery fee calculation
- Payment success, failure, repeated webhook and lost connection
- Two customers buying the last item at the same time
- A customer trying to open another customer's order
- Each admin role trying an action it is not allowed to do
- Unchecked, stopped and expired batches cannot be sold
