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
- 2026-12-23: The website uses Cloudflare's new `cf` tool instead of Wrangler, because the current Astro adapter requires it.
- 2026-12-23: Astro sessions and Cloudflare image processing are off, so no extra Cloudflare services are created.
- 2026-12-23: The Supabase address and public key are Cloudflare build variables. They are public values. Real secrets must use `bindings.secret()`.
- 2026-12-23: TypeScript stays on version 6, because Astro's type checker does not support version 7 yet.
- 2026-12-23: The test site link is not written in the repository, because it contains part of the owner's email address. The live shop will use its own domain.
- 2026-12-23: Claude Code uses the skills listed in SKILLS.md in every phase. CLAUDE.md wins if a skill disagrees with it.
- 2026-12-23: The owner asked Claude Code to build all phases without stopping, on the test site only. What is left for the owner is collected in OWNER-TODO.md.
- 2026-12-23: Admin screens talk to Supabase with the staff member's own login. The database checks the role each time, so no admin server routes or admin keys exist.
- 2026-12-23: Nobody has a password: email link or Google, plus an authenticator code for staff.
- 2026-12-23: `@supabase/supabase-js` is the only library added for the login and the admin panel.
- 2026-12-23: Every admin form sends its own number (`request_id`), so a double tap or a slow connection makes one record.
- 2026-12-23: Lab reports and supplier papers are private and cannot be replaced or deleted. Product photos are public.
- 2026-12-23: Near-expiry alerts start 30 days before the date. The owner can change this in the admin panel.
- 2026-12-23: Whole-system tests run on GitHub against a real, temporary Supabase.
