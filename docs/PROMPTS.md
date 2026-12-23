# Honest Harvest: prompts for Claude Code

Give these one at a time. Check the result on your phone before moving to the next.

## Before you start

1. Create an empty GitHub repository named `honest-harvest` and open it in Claude Code.
2. Put `CLAUDE.md` in the main folder.
3. Put this file in `docs/PROMPTS.md`.
4. Download the plan document as Markdown and save it as `docs/PLAN.md`.
5. Create free accounts: Supabase, Cloudflare and Resend.
6. Apply early for the ones that need your documents: Razorpay KYC and Shiprocket.

Enter secret keys yourself in each service's settings. Do not paste them into the chat.

---

## Phase 1: Setup and database

```
Read CLAUDE.md and docs/PLAN.md fully.

Phase 1: set up the project and the database.
- Create the web app with Astro, React and TypeScript, ready for Cloudflare Workers.
- Design the database: customers, addresses, categories, products, pack sizes, suppliers, purchases, batches, quality checks, stock movements, carts, orders, order items, payments, shipments, refunds, complaints, coupons, admin roles and an activity history.
- Create it as Supabase migrations with row level security on every table.
- Add the 17 categories from the plan, and a few clearly marked sample products.
- Set up type checks, tests and automatic deployment of a test site from GitHub.

First show me the database design in simple words and any questions. Do not write code until I approve.
```

Check: the test site opens on your phone, and Claude Code reports that all tests pass.

## Phase 2: Login and admin panel

```
Phase 2: login and admin panel.
- Customer login with Google and email.
- Admin login with two-step login and the roles in CLAUDE.md.
- Admin screens: suppliers, purchases, batches, quality checks, stock, products and prices, with photo and lab report upload.
- The sourcing screens must be easy to use on a phone in a village: large buttons, few fields.
- Low-stock and near-expiry alerts.
- A batch cannot be sold until its quality check passes.

Give me the plan first, then build after I approve.
```

Check: add one supplier, buy one batch, fail its quality check, and confirm it cannot be sold. Then pass it.

## Phase 3: Design and shop pages

```
Phase 3: the customer website.
- First create the design: colours, fonts, buttons, cards and form fields. Show me the home page and product page before building the rest.
- Pages: home, category, search, product, cart, wishlist, profile, addresses, about, how we test, contact and policies.
- The product page shows photos, ingredients, source, batch, expiry, test result, weight and price.
- Good search engine basics: titles, descriptions, sitemap and product data.
- Meet the speed target in CLAUDE.md.
```

Check: open it on a mid-range phone using mobile data, not Wi-Fi.

## Phase 4: Checkout and payment

```
Phase 4: checkout and payment, in Razorpay test mode only.
- Address with pincode check, delivery fee by packed weight, coupons, and an expected delivery date.
- Razorpay payment, plus cash on delivery with a maximum order value that I can set.
- Stock is held during payment and released if payment fails.
- Order confirmation page and email, and an invoice.
- Write every payment, stock and security test listed in CLAUDE.md.

Explain how you prevent double charging and overselling before you write code.
```

Check: test a successful payment, a failed one, and closing the page in the middle of a payment.

## Phase 5: Packing, courier and refunds

```
Phase 5: from order to delivery.
- Packing screen: orders to pack, which batch to use, and packing list.
- Shiprocket: rates, booking, label and tracking updates.
- Customer order page with tracking, cancellation before dispatch, and problem report with a photo.
- Refunds through Razorpay, approved by an admin.
- Stop-batch action that lists every affected customer.
- Reports: sales, profit by product, wastage and repeat customers.
```

Check: place one order and follow it from payment to a refund.

## Phase 6: Final checks and launch

```
Phase 6: prepare for launch. Do not add features.
- Check every line of the "Quality bar" section in docs/PLAN.md. Show proof for each: passed, failed or not tested.
- Review security: row level security, admin roles, secrets and server-side prices.
- Set up an encrypted daily database backup, then restore it into a separate test project to prove it works.
- Write docs/RUNBOOK.md in simple steps: what to do if payments fail, the site is down, or a batch must be stopped.
- List everything I must do myself to switch from test mode to live.
```

Check: 5 to 10 people place an order without your help. Fix what confuses them, then go live.

## Phase 7: Mobile app, after the website is selling

```
Phase 7: customer mobile app with Expo, Android first.
- Use the same database, server routes and design as the website.
- Home, search, product, cart, checkout, tracking, profile and account deletion.
- Order update notifications.
- Prepare the Play Store listing text, screenshots and privacy details for my review.
- List what will change for iOS, including Sign in with Apple.
```

---

## Useful prompts at any time

**Something is broken**

```
This is broken: [what you did, what you expected, what happened].
Find the real cause first and explain it simply. Then fix only that, and add a test so it does not come back.
```

**Before accepting a phase**

```
Review this phase as a strict senior engineer. Check it against CLAUDE.md. List real problems only, worst first. Do not change anything yet.
```
