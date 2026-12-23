# What to do when something goes wrong

Keep this page open on your phone. Start with the part that matches your problem.

## Stop all new orders

Use this when something is wrong and you need time.

1. Open the admin panel > **Settings** > **Orders and delivery**.
2. Write down what is in **Pincodes we deliver to**.
3. Replace it with `999999` and press **Save order rules**.

Nobody can place a new order now. Orders that are already placed are not touched. To start again, put the old pincodes back.

## A batch must be stopped

For example: a customer became ill, a pack smells wrong, or a lab says no.

1. Admin panel > **Batches** > open the batch > **Stop this batch**. Give the reason. From this moment nobody can buy it, and it cannot leave the packing centre.
2. On the same page, open **Who bought it**. Call everyone whose parcel has left. Tell them not to eat it.
3. For parcels that have not left: open the order and choose another batch, or cancel the order.
4. Give the money back: **Problems** for customers who reported it, **Refunds** to send the money.
5. Send the batch to the lab. It can be sold again only after a new lab test passes.

If someone is ill, do steps 1 and 2 on the same day.

## Payments fail

1. Look at https://status.razorpay.com. If Razorpay has a problem, wait. Customers can still choose cash on delivery.
2. **A customer paid, but the order says "waiting for payment".** Ask them to open the order again under **Account**. The site then asks Razorpay and corrects the order.
3. **Still not right?** Search the payment in Razorpay. If it says "Captured" and our order expired, look at **Refunds** in the admin panel. A payment that came too late is listed there, and you send it back with one tap.
4. **Every payment fails.** In Razorpay, open **Account & Settings > Webhooks** and look for red messages. In Cloudflare, check that the three `RAZORPAY_` keys exist. If you changed a key in Razorpay, enter the new one in Cloudflare too.
5. Never ask a customer to pay a second time before you have looked at Razorpay.

## The website is down

1. Open the site on mobile data, not only on Wi-Fi.
2. Look at https://www.cloudflarestatus.com and https://status.supabase.com. If one of them has a problem, wait. No order is lost.
3. **Pages open, but there is no food and nobody can sign in.** Open Supabase. A free project is paused after a week without visitors. Press **Restore project** and wait a few minutes.
4. **It broke right after a change.** Cloudflare > the project > **Deployments** > open the last good one > **Rollback**. The site works again in a minute. Then ask Claude Code to repair the change.
5. **"Error 1102".** The free plan of Cloudflare allows very little processing for each visit. Move to **Workers Paid** (from $5 a month), then publish the site again.
6. **"Something went wrong" on one page.** Cloudflare > the project > **Logs** shows the reason. Copy it to Claude Code. Logs are kept for 3 days.

## The courier does not work

Shiprocket is down, or its wallet is empty. In the order, open **Send it another way**, type who takes the parcel, and send it. You then enter "Delivered" by hand.

## You cannot sign in to the admin panel

Use your second authenticator. If you have none left: Supabase > **Authentication > Users** > choose yourself > remove the factors. Then sign in and set up two-step login again.

If a phone or laptop of a staff member is lost: admin panel > **Staff** > remove their role at once.

## A secret key was seen by someone

1. Make a new key where it came from: Supabase, Razorpay, Resend or Shiprocket.
2. Enter it in Cloudflare > the project > **Settings > Variables and Secrets**, and press **Deploy**.
3. Delete the old key where it came from.

## Backup

Every night a copy of the live database is made, encrypted, and restored into a throwaway database to prove that it works. GitHub sends you an email if this fails. Copies are kept for 30 days.

The copy holds orders, customers, stock, batches and logins. It does **not** hold photos, lab reports or supplier papers. Keep the original papers in your own folder.

### Set it up once

1. On GitHub, make a new **Private** repository, for example `honest-harvest-backup`.
2. In it, choose **Add file > Create new file**. Name: `.github/workflows/backup.yml`. Paste the text of [backup.yml](../supabase/backup/backup.yml) and press **Commit**.
3. Open **Settings > Secrets and variables > Actions > New repository secret** and add two secrets:
   - `DATABASE_ADDRESS`: in the live Supabase project, press **Connect**, choose **Session pooler**, copy the address, and put your database password in it.
   - `BACKUP_PASSWORD`: a long password that you make up. Save it in your password manager too. **Without it nobody can open the backup, not even you.**
4. Open **Actions > Backup > Run workflow**. Leave the box empty. A green tick means that the copy was made and restored.

### Get the data back

1. Make a new Supabase project and connect it to GitHub, as in [SETUP.md](SETUP.md). Do not run `seed.sql`. Do not place orders in it.
2. In the backup repository, add the secret `NEW_DATABASE_ADDRESS`: the Session pooler address of the new project.
3. Open **Actions**, open the backup you want, and copy the number at the end of its address.
4. **Actions > Backup > Run workflow**, enter that number, and run it.
5. In Cloudflare, change `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY` to the new project, then publish again.
6. Set the login addresses in Supabase again (see [SETUP.md](SETUP.md), "Login"). Staff may have to set up two-step login again. Upload product photos again.

## Every week, 10 minutes

- **Problems** and **Refunds** in the admin panel are empty.
- The last backup has a green tick.
- Supabase > the project's usage page: the database is under 400 MB and files are under 800 MB. Above that, move to the paid plan.
- Cloudflare > the project > **Metrics**: requests are under 80,000 a day.
- Resend: fewer than 80 emails a day.
