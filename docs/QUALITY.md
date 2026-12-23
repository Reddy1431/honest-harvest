# Is the shop ready? Proof for each promise

Checked on 24 December 2026, on the test site and in the automatic tests. "Not tested" means that nobody has proved it yet.

## The quality bar from the plan

| Promise | Result | Proof |
| --- | --- | --- |
| **Speed:** main content within 2.5 seconds | **Passed in a simulation.** Not tested on a real phone | Test site, slowed down to a mid-range phone with 1.6 Mbps. Middle of 3 tries: home 2.1 s, category 2.0 s, product 2.0 s, search 1.7 s, cart 1.8 s, checkout 1.1 s. There are no real photos yet, so measure again when they are in |
| **Design:** one set of colours, fonts and buttons | **Passed** | Defined once in `web/src/styles/global.css` and used by the shop and the admin panel |
| **Design:** real product photos | **Not done** | Every product shows a drawing marked "Photo to come" |
| **Checkout:** success, failure, double tap, lost connection, last item | **Passed with a copy of Razorpay.** Not tested with the real Razorpay | `web/tests/checkout.test.ts`, `supabase/tests/06_checkout.test.sql`, `supabase/tests/at_the_same_time.sh` (20 people, 5 packs, a real database) |
| **Automated tests:** login, prices, stock, orders and refunds, before every release | **Passed** | GitHub runs them on every change. A change goes to `main` only after they pass |
| **Security:** customers see only their own orders | **Passed** | `supabase/tests/01_access.test.sql`, `web/tests/checkout.test.ts` |
| **Security:** admin accounts use two-step login | **Passed** | The database refuses every admin action without the second step, for each role |
| **Backup:** restored at least once | **Passed with test data.** Not switched on yet | On every change, GitHub encrypts a copy, deletes the database, makes a new one and restores every row. The daily copy starts after the owner sets it up in [RUNBOOK.md](RUNBOOK.md) |
| **Real users:** 5 to 10 people order without help | **Not tested** | The owner must do this |

## Security review

| Question | Answer |
| --- | --- |
| Can a visitor read private tables? | No. Every table has row level security, and a test lists exactly what visitors, customers and staff may open |
| Can someone change a price in the browser? | No. The browser sends only pack numbers and quantities. The database works out every amount again |
| Can a person without the right role do an admin action? | No. Each action is tested for each role, also without two-step login |
| Can someone fake a payment or courier message? | No. Razorpay's signature is checked. Shiprocket's messages have no signature, so a secret token is checked |
| Are secret keys in the code? | No. They are only in Cloudflare. GitHub holds none |
| Can another website show ours inside a frame, or run its own script in it? | No. Every page sends safety rules to the browser. Only checkout and the order page may load Razorpay |
| Can a change on GitHub bring in unsafe tools? | Each tool is fixed to one exact version, and the checks can only read the code |

**Fixed in this review**

- Pages made on request did not send all the safety rules. They do now.
- One customer could have filled our storage with photos. Now only a customer whose food was sent can add photos, and at most 40.
- Old payment messages kept email addresses and phone numbers for ever. They are emptied after 90 days.
- Words typed in the search box on the search page were cream on white, so nobody could read them.

**Known and accepted**

- A signed-in person can hold packs for 15 minutes without paying, again and again. If it happens, block the person in Supabase > Authentication > Users.
- `npm audit` lists 7 warnings in a tool that Astro uses while building. It is not part of the website that customers open.
- The first visit after a quiet time used up to 23 ms of processing. The free plan allows 10 ms. All of these visits worked, and none of 84 visits in a row went over. If "Error 1102" ever appears in Cloudflare, move to Workers Paid.

## Usable by everyone

An automatic check (axe) found no problem on 18 customer screens and 16 admin screens at 360 px. The home, product and checkout pages work with only a keyboard. Not tested: a real screen reader, and an iPhone.

## Not tested, because it needs an account or a person

- Real Razorpay, in Test Mode and with one real payment and refund
- Real Shiprocket: booking, label, pickup and the amount of cash that is collected
- Real emails through Resend, and signing in with Google
- Printing the packing list and the label
- The legal pages, the invoice and the food label. A food licence consultant and a tax adviser must read them
