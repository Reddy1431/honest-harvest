#!/usr/bin/env bash
# Many customers acting at the same moment. This needs separate connections, so it cannot be a normal database test.
# It leaves test data behind: use it only on the throwaway database that GitHub creates.
set -euo pipefail
db="${1:?Give the database address}"
[[ "$db" == *127.0.0.1* || "$db" == *localhost* ]] || { echo "Refused: this is not a local test database"; exit 1; }
cd "$(dirname "$0")"
sql() { psql "$db" -v ON_ERROR_STOP=1 -qtAX "$@"; }
expect() { [[ "$2" == "$3" ]] && echo "ok - $1" || { echo "FAILED - $1: expected $3, got $2"; exit 1; }; }

sql -f fixtures.psql -c "select tests.new_batch('few', 'Oil', 30, 'passed', 5)" > /dev/null
sql -c "select tests.new_order('buyer ' || n, case when n % 2 = 0 then 'alice' else 'bob' end, 1) from generate_series(1, 20) n" > /dev/null

# 20 customers, 5 packs. Each connection pauses before finishing so that they overlap.
for n in $(seq 20); do
  sql -c "begin; select public.hold_stock(tests.id('buyer $n')); select pg_sleep(0.2); commit" > /dev/null 2>&1 &
done
wait
expect "20 people want the last 5 packs: 5 packs are held and none are left" "$(sql -c "select tests.stock('few')")" "0/5/0"
expect "exactly 5 orders got a pack" "$(sql -c "select count(*) from public.order_item_batches")" "5"

# The same payment message arrives 10 times at once for each of the 5 orders.
for order in $(sql -c "select p.razorpay_order_id from public.payments p join public.order_items i using (order_id) join public.order_item_batches b on b.order_item_id = i.id" | tr ' ' '+'); do
  for _ in $(seq 10); do
    sql -c "select public.confirm_payment(replace('$order', '+', ' '), 'pay_$order', 10000)" > /dev/null &
  done
done
wait
expect "50 payment messages: 5 packs are sold once" "$(sql -c "select tests.stock('few')")" "0/0/0"
expect "5 orders have invoices 1 to 5 with no gaps" \
  "$(sql -c "select string_agg(right(invoice_no, 5), ' ' order by invoice_no) from public.orders where invoice_no is not null")" "00001 00002 00003 00004 00005"

# One coupon with a single use, and 10 orders trying it together.
sql -c "insert into public.coupons (code, percent_off, max_uses) values ('ONLYONE', 10, 1)"
for n in $(sql -c "select id from public.orders where status = 'awaiting_payment' limit 10"); do
  sql -c "insert into public.coupon_uses (order_id, coupon_id, customer_id, discount_paise)
    select o.id, c.id, o.customer_id, 1000 from public.orders o, public.coupons c where o.id = $n" > /dev/null 2>&1 &
done
wait
expect "a single-use coupon is used once" "$(sql -c "select count(*) from public.coupon_uses")" "1"

# The whole order in one step: 12 taps of one customer with the same number, then two customers fighting for the last packs.
sql -c "update public.shop_settings set delivery_paise_per_kg = 9000" -c "select tests.new_batch('new', 'Oil', 40, 'passed', 3)" > /dev/null
place() { sql -c "begin; select public.place_order(tests.person('$1'), '$2', jsonb_build_array(jsonb_build_object('pack', tests.id('oil pack'), 'quantity', $3)),
  (select min(id) from public.addresses where customer_id = tests.id('$1')), null, 'razorpay', $4); select pg_sleep(0.1); commit" > /dev/null 2>&1; }
for _ in $(seq 12); do place alice 00000000-0000-4000-8000-00000000000a 1 19000 & done
wait
expect "12 taps make one order and hold one pack" "$(sql -c "select count(*) || ' ' || tests.stock('new') from public.orders where request_id is not null")" "1 2/1/0"
place alice 00000000-0000-4000-8000-00000000000b 2 33500 & place bob 00000000-0000-4000-8000-00000000000c 2 33500 &
wait
expect "two customers and the last packs: stock is never below zero" "$(sql -c "select available >= 0 and available + held = 3 and held in (2, 3) from public.pack_stock where batch_id = tests.id('new')")" "t"
expect "nobody holds more than they ordered" "$(sql -c "select bool_and(held = (select sum(i.quantity) from public.order_items i join public.orders o on o.id = i.order_id where o.request_id is not null and o.status = 'awaiting_payment')) from public.pack_stock where batch_id = tests.id('new')")" "t"

# The 5 paid orders are packed. Each customer cancels at the same moment as the courier takes the parcel: only one of the two can win.
sql -c "insert into public.shipments (order_id, packed_weight_g, tracking_no) select id, 1200, 'AWB-' || id from public.orders where invoice_no is not null and status = 'confirmed'" \
    -c "update public.order_items i set shipment_id = s.id from public.shipments s where s.order_id = i.order_id"
for order in $(sql -c "select order_id from public.shipments"); do
  sql -c "begin; select public.cancel_my_order(c.user_id, o.order_no) from public.orders o join public.customers c on c.id = o.customer_id where o.id = $order; select pg_sleep(0.1); commit" > /dev/null 2>&1 &
  sql -c "begin; select public.courier_event('taken $order', 'AWB-$order', 6, 'Picked up', '{}'); select pg_sleep(0.1); commit" > /dev/null 2>&1 &
done
wait
expect "cancel and hand-over at once: each order is either sent, or cancelled with one full refund" \
  "$(sql -c "select count(*) from (select o.status || ' ' || s.status || ' ' || (select count(*) || ' ' || coalesce(sum(r.amount_paise - o.total_paise), 0) from public.refunds r join public.payments p on p.id = r.payment_id where p.order_id = o.id) as ending
    from public.orders o join public.shipments s on s.order_id = o.id) x where ending in ('shipped dispatched 0 0', 'cancelled cancelled 1 0')")" "5"
