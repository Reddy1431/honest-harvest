-- Orders, payments, invoices, coupons, delivery and returns.
begin;
\ir fixtures.psql
select no_plan();

select tests.new_batch('later', 'Oil', 60, 'passed', 5);
select tests.new_batch('sooner', 'Oil', 30, 'passed', 2);

-- Price and stock
select tests.new_order('first', 'alice', 3);
select is((select total_paise::int from public.orders where id = tests.id('first')), 30000, 'the database works out the total');
insert into public.orders (customer_id, channel, payment_method) values (tests.id('alice'), 'counter', 'cash');
insert into public.order_items (order_id, pack_size_id, quantity, product_name, unit_price_paise)
  select max(id), tests.id('oil pack'), 1, 'Cheap', 1 from public.orders;
select results_eq($$select product_name, hsn_code, gst_percent, unit_price_paise from public.order_items order by id desc limit 1$$,
  $$values ('Oil'::text, '1508'::text, 5.00::numeric(4, 2), 10000::bigint)$$, 'a price or name sent from outside is ignored');

select public.hold_stock(tests.id('first'));
select is(tests.stock('sooner') || ' ' || tests.stock('later'), '0/2/0 4/1/0', 'the earliest expiry is used first');
select public.hold_stock(tests.id('first'));
select is(tests.stock('sooner') || ' ' || tests.stock('later'), '0/2/0 4/1/0', 'a double tap does not hold stock twice');
select tests.new_order('too many', 'bob', 5);
select throws_ok($$select public.hold_stock(tests.id('too many'))$$, 'PT409', null, 'cannot order more than is left');
select is(tests.stock('later'), '4/1/0', 'and a refused order holds nothing');

-- Payment
select throws_like($$select public.confirm_order(tests.id('first'))$$, '%not been paid%', 'an unpaid order cannot be confirmed');
select tests.become('service_role');
select is(public.confirm_payment('rzp_first', 'pay_1', 30000), 'paid', 'our server can confirm a payment');
select is(public.confirm_payment('rzp_first', 'pay_1', 30000), 'paid', 'the same message again is accepted');
select tests.sign_out();
select is(tests.order_status('first'), 'confirmed', 'the order is confirmed');
select is(tests.stock('sooner') || ' ' || tests.stock('later'), '0/0/0 4/0/0', 'the packs are sold once');
select matches((select invoice_no from public.orders where id = tests.id('first')), '^HH/[0-9]{2}-[0-9]{2}/00001$', 'the first invoice is number 1');
select is((select count(*)::int from public.payments where order_id = tests.id('first') and status = 'paid'), 1, 'one payment makes one order');
update public.pack_sizes set price_paise = 12000 where id = tests.id('oil pack');
select is((select unit_price_paise::int from public.order_items where order_id = tests.id('first')), 10000, 'a later price change does not affect the order');
update public.pack_sizes set price_paise = 10000 where id = tests.id('oil pack');
select throws_like($$update public.orders set delivery_paise = 1 where id = tests.id('first')$$, '%invoiced order cannot change%', 'an invoiced order cannot change');

-- Failed, then paid
select tests.new_order('second try', 'alice', 1);
select public.hold_stock(tests.id('second try'));
update public.payments set status = 'failed' where order_id = tests.id('second try');
select is(public.confirm_payment('rzp_second try', 'pay_2', 10000), 'paid', 'a payment can succeed after a failed try');
select matches((select invoice_no from public.orders where id = tests.id('second try')), '/00002$', 'the next invoice is number 2');

-- 15 minute limit
select tests.new_order('slow', 'alice', 1);
select tests.new_order('in time', 'bob', 1);
select public.hold_stock(tests.id('slow'));
select public.hold_stock(tests.id('in time'));
select is(tests.stock('later'), '1/2/0', 'two packs are held');
select is((select hold_expires_at - created_at from public.orders where id = tests.id('slow')), interval '15 minutes', 'for 15 minutes');
update public.orders set hold_expires_at = now() - interval '1 second' where id = tests.id('slow');
select private.release_expired_holds();
select is(tests.order_status('slow') || ', ' || tests.order_status('in time'), 'expired, awaiting_payment', 'only the late order expires');
select is(tests.stock('later'), '2/1/0', 'and its pack goes back on sale');
select is((select count(*)::int from cron.job where jobname = 'release-expired-holds' and schedule = '* * * * *' and active), 1, 'the release job runs every minute');

-- Late payments
select is(public.confirm_payment('rzp_slow', 'pay_3', 10000), 'paid', 'a late payment is accepted while stock is left');
select is(tests.order_status('slow') || ' ' || tests.stock('later'), 'confirmed 1/1/0', 'and the order is confirmed');
select tests.new_order('too late', 'alice', 1);
update public.orders set hold_expires_at = now() - interval '1 second' where id = tests.id('too late');
select private.release_expired_holds();
insert into public.stock_movements (batch_id, pack_size_id, kind, packs, reason) values (tests.id('later'), tests.id('oil pack'), 'wasted', 1, 'Test');
select is(public.confirm_payment('rzp_too late', 'pay_4', 10000), 'refund_due', 'a late payment without stock becomes a refund');
select is(public.confirm_payment('rzp_too late', 'pay_4', 10000), 'refund_due', 'the same message again is accepted');
select results_eq($$select r.amount_paise, r.status from public.refunds r join public.payments p on p.id = r.payment_id where p.order_id = tests.id('too late')$$,
  $$values (10000::bigint, 'requested'::text)$$, 'one refund request for the full amount');
select is(tests.order_status('too late'), 'expired', 'the order stays expired');
select is((select invoice_no from public.orders where id = tests.id('too late')), null, 'and gets no invoice number');

-- Wrong or second payment
select is(public.confirm_payment('rzp_in time', 'pay_5', 100), 'refund_due', 'a payment of the wrong amount does not confirm the order');
select is(tests.order_status('in time'), 'awaiting_payment', 'the order still waits');
insert into public.payments (order_id, method, amount_paise, razorpay_order_id) values (tests.id('in time'), 'razorpay', 10000, 'rzp_again');
select is(public.confirm_payment('rzp_again', 'pay_6', 10000), 'paid', 'the right payment confirms it');
insert into public.payments (order_id, method, amount_paise, razorpay_order_id) values (tests.id('in time'), 'razorpay', 10000, 'rzp_twice');
select is(public.confirm_payment('rzp_twice', 'pay_7', 10000), 'refund_due', 'a second payment for the same order is refunded');
select matches((select invoice_no from public.orders where id = tests.id('in time')), '/00004$', 'problems leave no gap in invoice numbers');
select matches(private.next_invoice_no('2027-03-31'), '^HH/26-27/', 'March belongs to the old financial year');
select is(private.next_invoice_no('2027-04-01'), 'HH/27-28/00001', 'numbers restart in April');

-- Refund limit
select throws_like($$insert into public.refunds (payment_id, amount_paise, reason) select id, 30001, 'x' from public.payments where order_id = tests.id('first')$$,
  '%more than the payment%', 'cannot refund more than was paid');
insert into public.refunds (payment_id, amount_paise, reason) select id, 20000, 'x' from public.payments where order_id = tests.id('first');
select throws_like($$insert into public.refunds (payment_id, amount_paise, reason) select id, 10001, 'x' from public.payments where order_id = tests.id('first')$$,
  '%more than the payment%', 'two refunds together cannot be more than was paid');

-- Coupons
insert into public.coupons (code, percent_off) values ('WELCOME', 10);
select tests.new_batch('coupon stock', 'Oil', 90, 'passed', 10);
select tests.new_order(n, c, 1) from (values ('coupon 1', 'alice'), ('coupon 2', 'alice'), ('coupon 3', 'bob')) v (n, c);
create function tests.use_coupon(order_name text) returns void language sql as $$
  insert into public.coupon_uses (order_id, coupon_id, customer_id, discount_paise)
  select o.id, c.id, o.customer_id, 1000 from public.orders o, public.coupons c where o.id = tests.id(order_name) and c.code = 'WELCOME'
$$;
select tests.use_coupon('coupon 1');
select is((select total_paise::int from public.orders where id = tests.id('coupon 1')), 9000, 'the discount is taken off the total');
select throws_like($$select tests.use_coupon('coupon 2')$$, '%already been used%', 'a customer cannot use a coupon twice');
select lives_ok($$select tests.use_coupon('coupon 3')$$, 'another customer can use it');
update public.orders set status = 'expired' where id = tests.id('coupon 1');
select lives_ok($$select tests.use_coupon('coupon 2')$$, 'an expired order does not count as a use');

-- Phone and counter sales
select throws_ok($$insert into public.customers (name) values ('No phone')$$, '23514', null, 'a customer without a login needs a phone number');
with c as (insert into public.customers (name, phone) values ('Walk-in', '9555555555') returning id),
  o as (insert into public.orders (customer_id, channel, payment_method) select id, 'counter', 'cash' from c returning id)
insert into tests.ids select 'counter sale', id from o;
insert into public.order_items (order_id, pack_size_id, quantity) values (tests.id('counter sale'), tests.id('oil pack'), 1);
select matches(public.confirm_order(tests.id('counter sale')), '^HH/', 'a counter sale without a login gets an invoice');
select throws_ok($$insert into public.orders (customer_id, channel, payment_method) values (tests.id('alice'), 'phone', 'cod')$$, '23514', null, 'a phone order needs an address');

-- A batch is stopped while an order is being paid
select tests.new_batch('bad', 'Oil', 10, 'passed', 1);
select tests.new_order('swap', 'bob', 1);
select public.hold_stock(tests.id('swap'));
select is(tests.stock('bad'), '0/1/0', 'the order holds the batch that expires first');
insert into public.quality_checks (kind, product_id, batch_id, result, reason, decided_by)
  values ('batch', tests.id('Oil'), tests.id('bad'), 'stopped', 'Smell', tests.person('quality'));
select is(public.confirm_payment('rzp_swap', 'pay_8', 10000), 'paid', 'the payment is accepted');
select isnt((select ib.batch_id from public.order_item_batches ib join public.order_items i on i.id = ib.order_item_id where i.order_id = tests.id('swap')),
  tests.id('bad'), 'and the stopped batch is swapped for a good one');

-- Tracing: from a batch to everyone who bought it
select results_eq($$select distinct c.name from public.order_item_batches ib join public.order_items i on i.id = ib.order_item_id
  join public.orders o on o.id = i.order_id join public.customers c on c.id = o.customer_id
  where ib.batch_id = tests.id('later') and o.invoice_no is not null order by 1$$, $$values ('alice'::text), ('bob'::text)$$, 'every buyer of a batch can be found');

-- Parcels, refused and returned
create function tests.new_parcel(order_name text) returns void language plpgsql as $$
declare s bigint;
begin
  insert into public.shipments (order_id) values (tests.id(order_name)) returning id into s;
  update public.order_items set shipment_id = s where order_id = tests.id(order_name);
  insert into tests.ids values (order_name || ' parcel', s);
end $$;
create function tests.move_parcel(order_name text, new_status text) returns void language sql as $$
  update public.shipments set status = new_status where id = tests.id(order_name || ' parcel')
$$;
grant insert on tests.ids to authenticated;
select tests.sign_in('packing');
select tests.new_parcel('first');
select throws_like($$select tests.move_parcel('first', 'delivered')$$, '%cannot go from%', 'a parcel cannot be delivered before it is sent');
select lives_ok($$select tests.move_parcel('first', 'dispatched')$$, 'packing can dispatch a parcel');
select tests.move_parcel('first', 'refused');
select is(tests.stock('sooner'), '0/0/0', 'a refused parcel is still on its way back');
select tests.move_parcel('first', 'returned');
select is(tests.stock('sooner') || ' ' || tests.stock('later'), '0/0/2 0/0/1', 'returned packs wait for a check');
select throws_like($$select tests.move_parcel('first', 'returned'); select tests.move_parcel('first', 'dispatched')$$, '%cannot go from%', 'a returned parcel cannot be sent again');
select tests.sign_out();
select tests.new_order('wants returned', 'bob', 1);
insert into public.stock_movements (batch_id, pack_size_id, kind, packs, reason)
  select batch_id, pack_size_id, 'wasted', available, 'Test' from public.pack_stock where available > 0;
select throws_ok($$select public.hold_stock(tests.id('wants returned'))$$, 'PT409', null, 'returned packs cannot be sold before a check');
select tests.sign_in('quality');
select throws_ok($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs) values (tests.id('sooner'), tests.id('oil pack'), 'return_passed', 1)$$,
  '23514', null, 'checking a returned pack needs a reason');
insert into public.stock_movements (batch_id, pack_size_id, kind, packs, reason) values
  (tests.id('sooner'), tests.id('oil pack'), 'return_passed', 1, 'Sealed and undamaged'),
  (tests.id('sooner'), tests.id('oil pack'), 'return_failed', 1, 'Leaking');
select tests.sign_out();
select is(tests.stock('sooner'), '1/0/0', 'a pack that passes can be sold, one that fails is gone');
select lives_ok($$select public.hold_stock(tests.id('wants returned'))$$, 'and the next customer can buy it');

-- A parcel with a stopped batch
select tests.new_parcel('swap');
insert into public.quality_checks (kind, product_id, batch_id, result, reason, decided_by)
  select 'batch', tests.id('Oil'), ib.batch_id, 'stopped', 'Smell', tests.person('quality')
  from public.order_item_batches ib join public.order_items i on i.id = ib.order_item_id where i.order_id = tests.id('swap');
select throws_like($$select tests.move_parcel('swap', 'dispatched')$$, '%passed, unexpired batch%', 'a stopped batch cannot be dispatched');

-- Made to order
select tests.new_order('sweets', 'alice', 2, 'sweet pack');
select public.hold_stock(tests.id('sweets'));
select is(public.confirm_payment('rzp_sweets', 'pay_9', 20000), 'paid', 'made-to-order sweets can be ordered without stock');
select tests.new_parcel('sweets');
select throws_like($$select tests.move_parcel('sweets', 'dispatched')$$, '%passed, unexpired batch%', 'but cannot be sent without a passed batch');
select tests.new_batch('fresh sweets', 'Sweet', 15, 'passed', 2);
select tests.sign_in('packing');
select public.choose_batches((select id from public.order_items where order_id = tests.id('sweets')));
select tests.sign_out();
select is(tests.stock('fresh sweets'), '0/0/0', 'the new batch goes to the order');
select lives_ok($$select tests.move_parcel('sweets', 'dispatched')$$, 'and the parcel can be sent');

-- Webhook messages
insert into public.webhook_events (source, event_id, payload) values ('razorpay', 'evt_1', '{}');
select throws_ok($$insert into public.webhook_events (source, event_id, payload) values ('razorpay', 'evt_1', '{}')$$, '23505', null, 'a message is saved only once');

-- Deleting an account
delete from auth.users where id = tests.person('alice');
select results_eq($$select name, phone, email from public.customers where id = tests.id('alice')$$, $$values (null::text, null::text, null::text)$$, 'personal details are erased');
select is_empty($$select * from public.addresses where customer_id = tests.id('alice')$$, 'saved addresses are erased');
select is(tests.order_status('first'), 'cancelled', 'past orders stay. This one came back');

select * from finish();
rollback;
