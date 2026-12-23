# Setup steps

How the test site is connected. Passwords and secret keys are typed only into Supabase or Cloudflare, never into the code or a chat.

## How a change reaches the test site

1. A change is pushed to a branch on GitHub.
2. GitHub runs the checks in `.github/workflows/checks.yml`.
3. When they pass, the change goes to `main`.
4. Supabase updates the test database, and Cloudflare updates the test site.

## Supabase (test database)

Done on 23 December 2026. The project is `honest-harvest-test`, in the "Bolt Supabase" organization.

1. Create a project in the Mumbai region. Turn off **Grant API access to new tables automatically**. Save the database password in a password manager.
2. Open **Project Settings > Integrations**, click **Connect GitHub** and authorize Supabase.
3. Click **Add GitHub Repositories**, choose **Only select repositories**, and pick `honest-harvest`.
4. Choose the repository, then set **Working directory** to `.` and the production branch to `main`.
5. Turn on **Deploy to production**, then **Enable integration**. "Production" here means this test project.
6. Sample products are not added automatically. Run `supabase/seed.sql` once in the **SQL Editor**. Never do this in the live project.

The free plan allows two active projects. Keep the second one for the live shop.

## Cloudflare (test site)

Done on 23 December 2026. The link to the test site is on the project's **Domains** page. It is not written here because it contains part of an email address and this repository is public.

1. Open **Workers & Pages > Create application > Import a repository**. Allow only the `honest-harvest` repository, then choose it.
2. Cloudflare may create the project straight away with the wrong name and commands. If it does, cancel that first build and correct everything on the project's **Settings** page.
3. Under **General**, set the name to `honest-harvest-test`. It must match the name in `web/cloudflare.config.ts`.
4. Under **Builds**, fill in:

| Setting | Value |
| --- | --- |
| Production branch | `main` |
| Root directory | `web` |
| Build command | `npm run check && npm test && npm run build` |
| Deploy command | `npm run deploy` |

5. Still under **Builds**, find **Variables and secrets**. Add `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` there, not under the runtime variables at the top of the page. In Supabase, the address is under **Project Settings > Data API** and the key is under **Project Settings > API Keys**. Use the key that starts with `sb_publishable_`, never the one that starts with `sb_secret_`.
6. At the top of **Builds**, choose **Previews Base** and turn off **Builds for Preview branches**. Only `main` should build.
7. Open **Deployments**, open the cancelled build and press **Retry build**. After this, every change to `main` updates the site by itself.

## Login

Nobody has a password. People sign in with a link sent by email, or with Google once it is switched on. Staff also need a code from an authenticator app.

1. In Supabase, open **Authentication > URL Configuration**. Set **Site URL** to the address of the site. Add the same address followed by `/**` under **Redirect URLs**.
2. Sign in on the website once with your own email.
3. In Supabase, open **SQL Editor** and run this once, with your email in place of `YOUR EMAIL`:

```sql
insert into public.admin_roles (user_id, role) select id, 'owner' from auth.users where email = 'YOUR EMAIL';
```

4. Open `/admin/` on the website and set up two-step login. Then add a second authenticator under **My login**, so that a lost phone does not lock you out.
5. Add staff on **Staff**. They must sign in on the website once first.

To place test orders, run `supabase/test_shop.sql` once in the **SQL Editor** after step 3. It adds products marked TEST with test stock. Never run it in the live project.

Until our own email sender is set up, Supabase sends the emails: at most 2 an hour, and only to members of the Supabase team.

If the owner loses every authenticator, open **Authentication > Users** in Supabase, choose the person and remove their factors. They then set up two-step login again.

## Working on this computer

| Task | Command, inside `web/` |
| --- | --- |
| Install packages | `npm install` |
| Open the site | `npm run dev` |
| Type checks | `npm run check` |
| Website tests | `npm test` |
| Tests of the whole system | `npm run test:api` (needs a local Supabase, see below) |

Copy `web/.env.example` to `web/.env` and fill in the values. Git ignores that file.

The database and whole-system tests run on GitHub, on a Supabase that is created for the test and thrown away. To run them here, install Docker and the Supabase CLI, then follow the commands in `.github/workflows/checks.yml`.

## Keys for orders, payments and email

Open Cloudflare > Workers & Pages > `honest-harvest-test` > **Settings** > **Variables and Secrets**. Add each one with the type **Secret**, then press **Deploy**. A publish from GitHub keeps them.

| Name | Where to copy it from | Without it |
| --- | --- | --- |
| `SUPABASE_SECRET_KEY` | Supabase > Project Settings > API Keys > **Secret keys** (starts with `sb_secret_`) | Nobody can order |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Razorpay in **Test Mode** > Account & Settings > API Keys (starts with `rzp_test_`) | Only cash on delivery |
| `RAZORPAY_WEBHOOK_SECRET` | You make it up yourself: a long random password | Orders are confirmed only while the customer's page is open |
| `RESEND_API_KEY` | Resend > API Keys, permission **Sending access** | No order emails |
| `EMAIL_FROM` | `Honest Harvest <orders@your-domain>`, after the domain is verified in Resend | No order emails |
| `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD` | The **API user** you make in Shiprocket (see below), not your own login | No courier booking. Parcels can still be sent by hand |
| `COURIER_WEBHOOK_TOKEN` | You make it up yourself: a long random password | Orders do not change to "Delivered" by themselves |

Then tell Razorpay where to send its messages: Razorpay in **Test Mode** > Account & Settings > **Webhooks** > Add.

- Address: the test site link followed by `/api/razorpay-webhook`
- Secret: the same value as `RAZORPAY_WEBHOOK_SECRET`
- Events: `payment.captured`, `payment.failed`, `order.paid`, `refund.processed`, `refund.failed`

Use only test keys here. The live shop gets its own keys later.

**Shiprocket.** It has no test mode: every booking is real and costs money from the wallet.

1. Settings > **Pickup Address**: add the place where the courier collects. Remember its short name, for example `Primary`.
2. In our admin panel > **Staff** > Orders and delivery: type the same name and its pincode.
3. Settings > API > **Configure** > Create an API User. Use a different email from your own login. Put that email and its password in Cloudflare.
4. Settings > API > **Webhooks**: the address is the site link followed by `/api/courier-update`. The token is the same value as `COURIER_WEBHOOK_TOKEN`.
5. Send one real cash on delivery order to yourself. Check that the amount on the label is the same as the total in our order.

To try it, use Razorpay's test cards and test UPI names from https://razorpay.com/docs/payments/payments/test-card-details/. No real money moves.
