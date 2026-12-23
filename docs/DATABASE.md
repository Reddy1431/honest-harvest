# Honest Harvest: database design

Approved by the owner on 23 December 2026. The rules here are enforced by the database itself, so a mistake in a screen cannot break them.

```
Supplier → Purchase → Batch → Quality check → Packs in stock
                                                    ↓
Customer → Cart → Order → Order items → Packs taken from a batch
                    ↓
        Payment, Shipment, Complaint, Refund
```

The chain works both ways: from a bad batch to every customer who bought it, and from a complaint back to the supplier.

## Tables

There are 25.

### People

| Table | Holds |
| --- | --- |
| `customers` | Name, phone, email, and whether cash on delivery is blocked. A customer may have no login (phone, WhatsApp and counter sales), but then a phone number is required |
| `addresses` | Saved delivery addresses |
| `admin_roles` | Who is owner, sourcing, quality or packing. One person can have more than one role |

### Products

| Table | Holds |
| --- | --- |
| `categories` | The 17 from the plan, with what we buy, what we reject, and whether the rule is settled |
| `products` | Description, ingredients, photos, HSN code, GST rate, made to order or not, status |
| `pack_sizes` | Label, price, MRP, net weight, packed weight for the delivery fee, low-stock level |

### Buying and quality

| Table | Holds |
| --- | --- |
| `suppliers` | Farmer, FPO or maker, place, FSSAI number, visit date, documents, and whether we may show their name |
| `purchases` | One product bought from one supplier: weight, price per kg, who bought it, when and how it was paid |
| `batches` | Batch number, making or harvest date, expiry date, storage place, status, and kilos received, packed and wasted |
| `quality_checks` | Samples, batch checks and lab tests: the results, the decision, who made it and why |

### Stock

| Table | Holds |
| --- | --- |
| `pack_stock` | For each batch and pack size: packs available, held for a payment, and returned but not yet checked |
| `stock_movements` | Every change to the numbers above, with who, when and why. This is the only way to change stock |

### Selling

| Table | Holds |
| --- | --- |
| `cart_items` | What each customer has in the cart. This is the cart; no separate table is needed |
| `orders` | Where the order came from (web, app, phone, WhatsApp, counter), a copy of the address, totals, status and invoice number |
| `order_items` | A copy of the product name, pack, HSN code, GST rate and price at the time of sale |
| `order_item_batches` | Which batch each pack came from |
| `payments` | Razorpay, cash on delivery, cash or UPI, and the payment status |
| `webhook_events` | Each Razorpay and Shiprocket message, saved once so that repeats are ignored |
| `shipments` | Courier, tracking number and status, including refused and returned. One order can have two |
| `complaints` | Problem, photos, batch, decision, reason, and whose fault it was |
| `refunds` | Amount, reason, how and when it was paid. Always linked to a payment |
| `coupons` | Discount, dates and limits |
| `coupon_uses` | Which customer used which coupon on which order |

### Control

| Table | Holds |
| --- | --- |
| `activity_history` | Who changed what and when. Nobody can edit or delete it |
| `shop_settings` | Delivery rate per kg, cash on delivery limit, days to report a problem. Empty until the owner decides |

## Rules

### Money

- All money is in paise, as whole numbers. Weight is in grams, as whole numbers.
- Prices include GST. A price cannot be higher than the MRP.
- When an item is added to an order, the database copies the name, HSN code, GST rate and price from the product itself. It ignores any price sent to it.
- The order total is worked out by the database: items − discount + delivery fee.

### Quality

- A supplier needs a recorded visit before the first purchase.
- A product needs an HSN code, a GST rate and a passed lab test before it goes on sale.
- A batch starts as **waiting**. Only a quality check can change that, to **passed**, **failed** or **stopped**.
- Nobody can pass a batch that they bought. The owner can, but must enter a reason, and both the check and the reason are permanent.
- A failed or stopped batch can be sold again only after a passed lab test with a reason.
- After a batch has passed, its expiry date can be made earlier but not later.

### Stock

- Stock is counted in finished packs. It can never go below zero.
- Kilos packed goes up by itself when packs are recorded. Packed plus wasted cannot be more than received.
- Kilos wasted means loose food lost before packing. Packs thrown away later are recorded as stock movements.
- Only a passed, unexpired batch can be packed or sold, and the earliest expiry goes first. Dates follow Indian time.
- Two people buying the last pack at the same moment: one gets it, the other is told it is out of stock.

### Orders and payment

- A new order holds its packs for 15 minutes. If payment is not completed, a job that runs every minute releases them and marks the order **expired**.
- **A payment that arrives late:** if the packs are still available, they are taken again and the order is confirmed. If not, the payment is marked **refund due** and a refund request is created for the owner. The money is never lost or ignored.
- The same payment message arriving twice changes nothing the second time. A second payment for the same order becomes a refund request.
- A payment for the wrong amount does not confirm the order. It becomes a refund request.
- Invoice numbers have no gaps and restart each April: `HH/26-27/00001`. The number is given when the order is confirmed, and can never change.
- A coupon's total limit and limit per customer are checked even if two orders are placed together. An expired or cancelled order does not count as a use.

### Delivery and returns

- A parcel cannot be dispatched unless every pack in it comes from a passed, unexpired batch. This also covers made-to-order sweets, which get their batch after the order.
- A parcel moves through: preparing → dispatched → delivered, refused or lost. A refused or undelivered parcel becomes **returned** when it reaches us.
- Returned packs are kept apart from normal stock. They cannot be sold until quality or the owner checks them, with a reason.
- Refunds for one payment can never add up to more than that payment.

### Records

- Orders, order items, purchases, batches, payments, refunds, quality checks, stock movements and the activity history cannot be deleted.
- If a customer deletes their login, their name, phone, email, saved addresses and cart are erased. Past orders stay for tax and food tracing.

## Who can do what

Every table has row level security. Admin roles work only after two-step login.

| Who | Can | Cannot |
| --- | --- | --- |
| Visitor | See products on sale, their source and test date | See costs or supplier phone numbers |
| Customer | See their own orders; edit their profile, addresses and cart; report a problem | See other customers' data, or change a price or an order |
| Sourcing | Add suppliers, purchases and batches | Pass a batch, record a supplier payment, or see customers |
| Quality | Pass, fail or stop batches; check returned packs; decide complaints | Change prices or purchases |
| Packing | Record packs and wastage; see orders to pack; handle shipments | See buying costs |
| Owner | Everything, including releasing refunds | Edit the history |

Orders, payments and invoice numbers are written only by our server, never directly from a browser.

## Changes from the first version shown to the owner

- The owner's seven additions of 23 December 2026 are included.
- `coupon_uses` was added, which makes 25 tables.
- Buying cost is stored on the purchase, not the batch. Packing staff can see batches, so this keeps costs hidden from them.

## Added in Phase 2

- A customer record is created at the first sign-in.
- `low_stock` and `near_expiry` are views that feed the alerts on the first admin screen.
- Two file stores: `photos` (public) and `documents` (private, for lab reports and supplier papers).
- The first batch marks its purchase as received. A received purchase cannot be cancelled.
- The last owner cannot be removed.

## Added in Phase 3

- `wishlist_items`: food a customer saved for later. This makes 26 tables.
- `shop_settings` also holds the business name, address, phone, FSSAI and GST numbers.
- `shop_products`, `shop_product` and `shop_packs` give the shop pages everything in one request. They show only what a visitor may see, and never more than 50 packs in stock.

## Added in Phase 4

**How we prevent overselling**

1. Placing an order and holding its packs happen in one step. Either both are saved or neither is.
2. The packs of a batch are locked while they are being taken, so two people cannot take the same pack. The second one is told that it is sold out.
3. The database itself refuses a stock number below zero.
4. Only passed, unexpired batches count. If a batch is stopped while someone is paying, another batch is used, or the money goes back.
5. Packs of an unpaid order are free again after 15 minutes, or at once if the customer gives up.

**How we prevent double charging**

1. Each tap on "Pay" carries its own number. If it arrives twice, the second one gets the first order.
2. One order has one Razorpay order, and Razorpay takes money for it only once. A second try uses the same one.
3. An unpaid order must be finished or given up before a new checkout.
4. A payment counts only after our server has checked Razorpay's signature or asked Razorpay itself. The browser's word is never enough.
5. Every Razorpay message has a number, and a repeated message changes nothing.
6. One order can have only one paid payment. The database refuses a second one, and that money becomes a refund request.

**Functions**

- `quote_order`: the price of a cart for the signed-in customer. `place_order` uses the same calculation again.
- `place_order`, `save_razorpay_order`, `order_to_pay`, `razorpay_event`, `take_order_email`: only for our server.
- `my_order`: one order with its items and batches, only for the customer who placed it.
- `shop_settings` also holds the pincodes we deliver to and the number of days until delivery.

## Added in Phase 5

**Packing and sending**

- `start_parcel` makes a parcel from the items of a confirmed order. A cash on delivery order goes in one parcel, because the cash is collected once.
- `choose_batches` gives food made to order its batch after the check. It takes the earliest expiry first.
- `parcel_to_book`: the address, weight and value for the courier. `courier_event`: a message from the courier. Only for our server.
- An order follows its parcels. Nobody sets "Shipped" or "Delivered" on an order by hand.

**When something goes wrong**

- `cancel_my_order` and `staff_cancel_order` put back the packs and the coupon, cancel the parcel and ask for a refund, all in one step. This works only until the courier takes the parcel.
- A parcel that comes back: the packs wait for a check and cannot be sold until someone decides. The refund is requested by itself.
- Two refused cash on delivery parcels switch off cash on delivery for that customer. The owner can switch it on again.
- A problem can be reported only for an item of the customer's own order that was sent, within the number of days in the settings, and with a photo. Photos are private.

**Refunds**

1. The database works out the amount. It can never be more than was paid.
2. Only the owner sends the money. Each refund has its own number at Razorpay, so a double tap or a lost connection cannot send it twice.
3. The refund counts as done only when Razorpay says so. Refunds for cash orders are paid by hand and need a reference.

**Lists for the owner**

- `batch_customers`: everyone who bought from a batch, with phone and email.
- `report`: sales by day, profit by product, waste and repeat customers. Delivery cost is what the courier charged.

## Added in Phase 6

- Photos of a problem: only from a customer whose food was sent, and at most 40 for each customer.
- `empty_old_messages` runs every night. It empties payment and courier messages after 90 days and keeps only their numbers.

## Left for later phases

- **In the plan but in no phase yet:** reviews, banners, gift boxes and referral rewards.

## To confirm with a tax adviser

- The invoice number format, and giving the number at confirmation rather than at dispatch.
- Whether refunds need numbered credit notes.
- GST on the delivery fee, and how the discount is shared between items with different GST rates.
- What an invoice must say if the business has no GST number yet.
