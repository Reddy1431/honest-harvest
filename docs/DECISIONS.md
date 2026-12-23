# Decisions

One line each, newest last. The full database design is in [DATABASE.md](DATABASE.md).

- 2026-12-23: Stock is counted in finished packs. Each batch also records kilos received, packed and wasted.
- 2026-12-23: Phone, WhatsApp and counter sales go in the same system. Those customers need no login, but a phone number is required so that food can be traced.
- 2026-12-23: The owner can pass a batch they bought, but must enter a reason. Nobody else can pass a batch they bought.
- 2026-12-23: Stock is held for 15 minutes during payment. A late payment is confirmed if stock is still there; otherwise it becomes a refund request.
- 2026-12-23: Invoice numbers are given when an order is confirmed, have no gaps, and restart each April.
- 2026-12-23: Buying cost is stored on the purchase, not the batch, so packing staff cannot see it.
- 2026-12-23: Important rules live in the database, so a mistake in a screen cannot break them.
- 2026-12-23: The GitHub repository is public. Commits use GitHub's no-reply address to keep the owner's email private.
- 2026-12-23: Cloudflare and Supabase each deploy from GitHub by themselves, so no secret keys are stored in GitHub.
- 2026-12-23: Database tests run on GitHub, because they need Docker and the owner's computer does not have it.
