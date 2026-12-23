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

## Working on this computer

| Task | Command, inside `web/` |
| --- | --- |
| Install packages | `npm install` |
| Open the site | `npm run dev` |
| Type checks | `npm run check` |
| Website tests | `npm test` |

Copy `web/.env.example` to `web/.dev.vars` and fill in the two values to see the categories. Git ignores that file.

The database tests run on GitHub. To run them here, install Docker and the Supabase CLI, then use `supabase db start` and `supabase test db`.
