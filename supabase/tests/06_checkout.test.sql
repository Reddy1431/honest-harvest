-- Prices, delivery fee, coupons, placing an order and Razorpay messages.
begin;
\ir fixtures.psql
select no_plan();

create function tests.items(packs int, pack text default 'oil pack') returns jsonb language sql stable as $$
  select jsonb_build_array(jsonb_build_object('pack', tests.id(pack), 'quantity', packs))
$$;
create function tests.today() returns date language sql stable security definer as $$ select private.today() $$;
create function tests.address(who text) returns bigint language sql stable security definer as $$
  select id from public.addresses where customer_id = tests.id(who) limit 1
$$;
-- Places an order the way our server does, with the total that the customer saw.
create function tests.place(who text, packs int, total int, request uuid default gen_random_uuid(), pay_by text default 'razorpay', coupon text default null)
returns jsonb language sql as $$
  select public.place_order(tests.person(who), request, tests.items(packs), tests.address(who), coupon, pay_by, total)
$$;
create function tests.message(event text, order_ref text, pay text, amount int) returns jsonb language sql immutable as $$
  select jsonb_build_object('event', event, 'payload', jsonb_build_object('payment', jsonb_build_object('entity',
    jsonb_build_object('id', pay, 'order_id', order_ref, 'amount', amount, 'currency', 'INR'))))
$$;

-- Delivery fee: every started half kilo
select results_eq($$select private.delivery_fee(g, 9000)::int from unnest(array[1, 500, 501, 1000, 1001, 5000]) g$$,
  array[4500, 4500, 9000, 9000, 13500, 45000], 'the delivery fee follows the packed weight');
select is(private.delivery_fee(600, 9001), 9001::bigint, 'and is always whole paise');
select is(private.delivery_fee(100, 9001), 4501::bigint, 'rounded up');

-- Price
select tests.new_batch('stock', 'Oil', 60, 'passed', 8);
select tests.sign_in('alice', 'aal1');
select matches(public.quote_order(tests.items(1), tests.address('alice')) ->> 'problem', 'not taking orders yet', 'no order is possible before the owner sets a delivery price');
select tests.sign_out();
update public.shop_settings set delivery_paise_per_kg = 9000, cod_max_paise = 40000, delivery_days = 5, extra_days_made_to_order = 4;
insert into public.coupons (code, percent_off, max_discount_paise, min_order_paise, max_uses) values ('TEN', 10, 2500, 20000, 2);
insert into public.coupons (code, amount_off_paise, min_order_paise) values ('FLAT50', 5000, 0);
insert into public.coupons (code, percent_off, ends_at, starts_at) values ('OLD', 10, now() - interval '1 day', now() - interval '9 days');

select tests.sign_in('alice', 'aal1');
create temp table quote as select public.quote_order(tests.items(2), tests.address('alice')) as q;
select is(q - 'lines', jsonb_build_object('items_paise', 20000, 'weight_g', 1200, 'discount_paise', 0, 'coupon_id', null, 'coupon_problem', null,
  'delivery_paise', 13500, 'total_paise', 33500, 'problem', null, 'expected_on', tests.today() + 5, 'made_to_order_expected_on', null,
  'cod', true, 'cod_max_paise', 40000), 'the quote: 2 packs, 1.2 kg packed, delivery for 1.5 kg') from quote;
select is(public.quote_order(tests.items(2), tests.address('alice'), ' ten ') ->> 'total_paise', '31500', '10% off the food, not off delivery');
select is(public.quote_order(tests.items(4), tests.address('alice'), 'TEN') ->> 'discount_paise', '2500', 'a discount stops at its limit');
select matches(public.quote_order(tests.items(1), tests.address('alice'), 'TEN') ->> 'coupon_problem', '₹200 or more', 'a coupon has a smallest order');
select is(public.quote_order(tests.items(1), tests.address('alice'), 'OLD') ->> 'coupon_problem', 'This coupon is not active', 'a finished coupon');
select is(public.quote_order(tests.items(1), tests.address('alice'), 'NONSENSE') ->> 'coupon_problem', 'This coupon is not active', 'an unknown coupon');
select is(public.quote_order(tests.items(5), tests.address('alice')) ->> 'cod', 'false', 'no cash on delivery above the limit');
select is(public.quote_order(tests.items(1, 'sweet pack'), tests.address('alice')) ->> 'made_to_order_expected_on', (tests.today() + 9)::text, 'made to order takes longer');
select matches(public.quote_order(tests.items(9), tests.address('alice')) ->> 'problem', '^Only 8 packs of Oil are left', 'not enough stock');
select is(public.quote_order(tests.items(1), null) ->> 'problem', 'Choose an address', 'no address');
select is(public.quote_order(tests.items(1), tests.address('bob')) ->> 'problem', 'Choose an address', 'another person''s address cannot be used');
insert into public.addresses (name, phone, line1, city, state, pincode) values ('Far', '9000000000', '1 Far Street', 'Delhi', 'Delhi', '110001');
select matches(public.quote_order(tests.items(1), (select id from public.addresses where name = 'Far')) ->> 'problem', 'do not deliver to pincode 110001', 'a pincode we do not serve');
select throws_like($$select public.quote_order('[{"pack": 1, "quantity": -5}]')$$, '%mistake%', 'a negative quantity is refused');
select throws_like($$select public.quote_order('[{"pack": 1, "quantity": 1}, {"pack": 1, "quantity": 1}]')$$, '%mistake%', 'the same pack twice is refused');
select throws_like($$select public.quote_order('[]')$$, '%mistake%', 'an empty cart is refused');
select matches(public.quote_order('[{"pack": 999999, "quantity": 1}]', tests.address('alice')) ->> 'problem', 'no longer sold', 'a pack that is not sold');
select throws_ok($$select public.place_order(tests.person('alice'), gen_random_uuid())$$, '42501', null, 'a customer cannot place an order without our server');
select throws_ok($$select public.razorpay_event('x', '{}')$$, '42501', null, 'or send a payment message');
select throws_ok($$select private.price_order(1, '[]', null, null)$$, '42501', null, 'or ask for another person''s price');
select tests.sign_out();

-- Placing an order
select tests.become('service_role');
select throws_like($$select tests.place('alice', 2, 100)$$, '%price has changed%', 'a wrong total from the browser is refused');
create temp table first_order as select tests.place('alice', 2, 31500, '00000000-0000-4000-8000-000000000001', 'razorpay', 'TEN') as o;
select is(tests.place('alice', 2, 31500, '00000000-0000-4000-8000-000000000001', 'razorpay', 'TEN') ->> 'id', o ->> 'id', 'a double tap gives the same order') from first_order;
select throws_like($$select tests.place('bob', 2, 31500, '00000000-0000-4000-8000-000000000001')$$, '%someone else%', 'another person cannot use that request number');
select tests.sign_out();
select is((select count(*)::int from public.orders), 1, 'there is one order');
select is(tests.stock('stock'), '6/2/0', 'its stock is held once');
select results_eq($$select items_paise::int, discount_paise::int, delivery_paise::int, total_paise::int, ship_pincode, expected_on - private.today() from public.orders$$,
  $$values (20000, 2000, 13500, 31500, '522001', 5)$$, 'the order keeps the amounts and the address');
insert into tests.ids select 'first', (o ->> 'id')::bigint from first_order;

select tests.become('service_role');
select is(public.save_razorpay_order(tests.id('first'), 'order_A'), 'order_A', 'the Razorpay order is saved');
select is(public.save_razorpay_order(tests.id('first'), 'order_B'), 'order_A', 'a second one is not used');

-- Razorpay messages
select is(public.razorpay_event('evt_1', tests.message('payment.failed', 'order_A', 'pay_0', 31500)) ->> 'result', 'ignored', 'a failed try changes nothing');
select is((select status from public.orders where id = tests.id('first')), 'awaiting_payment', 'the order still waits');
insert into public.cart_items (customer_id, pack_size_id, quantity) select tests.id('alice'), tests.id(p), 1 from unnest(array['oil pack', 'sweet pack']) p;
select is(public.razorpay_event('evt_2', tests.message('payment.captured', 'order_A', 'pay_1', 31500)) ->> 'result', 'paid', 'the payment confirms the order');
select is((select array_agg(pack_size_id) from public.cart_items), array[tests.id('sweet pack')], 'what was ordered leaves the cart');
select is(public.razorpay_event('evt_2', tests.message('payment.captured', 'order_A', 'pay_1', 31500)) ->> 'result', 'repeat', 'the same message again is ignored');
select is(public.razorpay_event('evt_3', tests.message('order.paid', 'order_A', 'pay_1', 31500)) ->> 'result', 'paid', 'another message about the same payment changes nothing');
select is(public.razorpay_event('evt_4', tests.message('payment.captured', 'order_unknown', 'pay_9', 100)) ->> 'result', 'unknown order', 'a payment that is not ours is noted');
select throws_like($$select public.save_razorpay_order(tests.id('first'), 'order_C')$$, '%not waiting%', 'a paid order cannot be paid again');
select is(tests.place('alice', 2, 31500, '00000000-0000-4000-8000-000000000001') ->> 'status', 'confirmed', 'a late double tap shows the paid order');
select tests.sign_out();
select is(tests.stock('stock'), '6/0/0', 'the packs are sold once');
select is((select count(*)::int from public.payments where status = 'paid'), 1, 'one payment, one order');

-- The email is sent once
select tests.become('service_role');
select is(public.take_order_email(tests.id('first')) ->> 'email', 'alice@example.test', 'the first caller gets the email details');
select is(public.take_order_email(tests.id('first')), null, 'the next caller gets nothing');

-- A new order replaces an unpaid one
select tests.place('bob', 1, 19000);
select tests.place('bob', 2, 33500);
select tests.sign_out();
select results_eq($$select status from public.orders where customer_id = tests.id('bob') order by id$$, array['expired', 'awaiting_payment'], 'the older unpaid order is closed');
select is(tests.stock('stock'), '4/2/0', 'and its stock is free');
insert into tests.ids select 'bob order', max(id) from public.orders;

-- A payment for the closed order still counts if there is stock
select tests.become('service_role');
select tests.sign_in('alice', 'aal1');
select throws_like($$select public.drop_unpaid_order((select order_no from public.orders where id = tests.id('bob order')))$$, '%not waiting%', 'nobody can close another person''s order');
select tests.sign_out();
create temp table bob_no as select order_no from public.orders where id = tests.id('bob order');
grant select on bob_no to authenticated;
select tests.sign_in('alice', 'aal1');
select throws_like($$select public.drop_unpaid_order((select order_no from bob_no))$$, '%not waiting%', 'even when they know its number');
select is(public.my_order((select order_no from bob_no)), null, 'and they cannot open it');
select tests.sign_in('bob', 'aal1');
select is(public.my_order((select order_no from bob_no)) ->> 'total_paise', '33500', 'the customer can open their own order');
select is(public.my_order((select order_no from bob_no)) #>> '{items,0,batches}', '[]', 'without batch numbers before payment');
select lives_ok($$select public.drop_unpaid_order((select order_no from bob_no))$$, 'the customer gives up an unpaid order');
select tests.sign_out();
select is(tests.stock('stock'), '6/0/0', 'and its stock is free at once');

-- Cash on delivery
select tests.become('service_role');
create temp table cash_order as select tests.place('bob', 1, 19000, gen_random_uuid(), 'cod') as o;
select is(o ->> 'status', 'confirmed', 'cash on delivery is confirmed at once') from cash_order;
select throws_like($$select tests.place('bob', 4, 62500, gen_random_uuid(), 'cod')$$, '%Cash on delivery is not possible%', 'but not above the limit');
select tests.sign_out();
select is((select status || ' ' || amount_paise from public.payments where method = 'cod'), 'created 19000', 'the cash is still to be collected');
update public.customers set cod_blocked = true where id = tests.id('bob');
select tests.become('service_role');
select throws_like($$select tests.place('bob', 1, 19000, gen_random_uuid(), 'cod')$$, '%Cash on delivery is not possible%', 'and not for a blocked customer');
select throws_like($$select tests.place('bob', 1, 19000, gen_random_uuid(), 'gold')$$, '%Choose how to pay%', 'only known ways to pay');
select tests.sign_out();
update public.customers set cod_blocked = false;

-- Coupon limits
select tests.become('service_role');
select throws_like($$select tests.place('alice', 2, 31500, gen_random_uuid(), 'razorpay', 'TEN')$$, '%already been used%', 'one person uses a coupon once');
select lives_ok($$select tests.place('bob', 2, 31500, '00000000-0000-4000-8000-000000000002', 'razorpay', 'TEN')$$, 'another person can use it');
select tests.sign_out();

-- Unchecked, stopped and expired batches
insert into public.quality_checks (kind, product_id, batch_id, result, reason, decided_by)
  values ('batch', tests.id('Oil'), tests.id('stock'), 'stopped', 'Smell', tests.person('quality'));
select tests.new_batch('unchecked', 'Oil', 60, null);
select tests.become('service_role');
select throws_like($$select tests.place('alice', 1, 19000)$$, '%sold out%', 'a stopped or unchecked batch cannot be ordered');
select public.save_razorpay_order((select max(id) from public.orders where status = 'awaiting_payment'), 'order_D');
select is(public.razorpay_event('evt_5', tests.message('payment.captured', 'order_D', 'pay_5', 31500)) ->> 'result', 'refund_due', 'paying for a batch that was stopped meanwhile asks for a refund');
select tests.sign_out();
select is((select amount_paise::int || ' ' || status from public.refunds), '31500 requested', 'for the full amount');

select * from finish();
rollback;
