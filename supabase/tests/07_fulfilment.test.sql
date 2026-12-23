-- Packing, courier messages, cancelling, problems, refunds, stopped batches and reports.
begin;
\ir fixtures.psql
select no_plan();

create function tests.confirmed(order_name text, who text, packs int, pack text default 'oil pack', pay_by text default 'razorpay') returns void language plpgsql as $$
declare o bigint;
begin
  o := tests.new_order(order_name, who, packs, pack);
  insert into tests.ids select order_name || ' item', id from public.order_items where order_id = o;
  if pay_by = 'cod' then
    update public.orders set payment_method = 'cod' where id = o;
    update public.payments set method = 'cod', razorpay_order_id = null where order_id = o;
    perform public.confirm_order(o);
  else
    perform public.confirm_payment('rzp_' || order_name, 'pay_' || order_name, packs * 10000);
  end if;
end $$;
create function tests.pack(order_name text, request uuid default gen_random_uuid()) returns bigint language sql as $$
  select public.start_parcel(tests.id(order_name), array[tests.id(order_name || ' item')], 1200, 20, 15, 10, request)
$$;
-- Packs a confirmed order and gives it a tracking number, like our server does after booking a courier.
create function tests.booked(order_name text) returns void language plpgsql as $$
begin
  perform tests.sign_in('packing');
  perform tests.pack(order_name);
  perform tests.sign_out();
  update public.shipments set courier = 'Test courier', tracking_no = 'AWB-' || order_name, courier_order_id = tests.id(order_name), rate_paise = 6000 where order_id = tests.id(order_name);
end $$;
create function tests.scan(order_name text, status_id int, note text default 'Scan') returns text language sql as $$
  select public.courier_event(order_name || status_id || note, 'AWB-' || order_name, status_id, note, '{}') ->> 'result'
$$;
create function tests.parcel_status(order_name text) returns text language sql stable as $$ select status from public.shipments where order_id = tests.id(order_name) order by id desc limit 1 $$;
create function tests.payment_status(order_name text) returns text language sql stable as $$ select status from public.payments where order_id = tests.id(order_name) $$;
create function tests.refund(order_name text) returns text language sql stable as $$
  select r.amount_paise || ' ' || r.status from public.refunds r join public.payments p on p.id = r.payment_id where p.order_id = tests.id(order_name) order by r.id desc limit 1
$$;

update public.shop_settings set complaint_days = 3;
select tests.new_batch('A', 'Oil', 60, 'passed', 20);

-- Packing
select tests.confirmed('one', 'alice', 2);
select is(tests.stock('A'), '18/0/0', 'two packs are sold');
select tests.sign_in('quality');
select throws_ok($$select tests.pack('one')$$, '42501', null, 'quality cannot pack an order');
select throws_ok($$select public.parcel_to_book(1)$$, '42501', null, 'quality cannot book a courier');
select throws_ok($$select public.staff_cancel_order(tests.id('one'), 'x')$$, '42501', null, 'quality cannot cancel an order');
select tests.sign_out();
select tests.sign_in('packing', 'aal1');
select throws_ok($$select tests.pack('one')$$, '42501', null, 'packing needs two-step login');
select tests.sign_out();
select tests.sign_in('packing');
select is(tests.pack('one', '11111111-1111-4111-8111-111111111111'), tests.pack('one', '11111111-1111-4111-8111-111111111111'), 'a double tap makes one parcel');
select throws_like($$select tests.pack('one')$$, '%not in another parcel%', 'an item goes in one parcel only');
select is(b - 'id' - 'ordered_on' - 'order_no', jsonb_build_object('status', 'preparing', 'weight_g', 1200, 'length', 20, 'breadth', 15, 'height', 10, 'courier_order_id', null, 'courier_shipment_id', null,
  'tracking_no', null, 'label_file', null, 'cod', false, 'name', 'alice', 'phone', '9000000000', 'line1', '1 Test Street', 'line2', null, 'city', 'Guntur', 'state', 'Andhra Pradesh', 'pincode', '522001',
  'email', 'alice@example.test', 'value_paise', 20000, 'pickup_name', 'Primary', 'pickup_pincode', null,
  'items', jsonb_build_array(jsonb_build_object('name', 'Oil, 500 g', 'sku', 'PACK-' || tests.id('oil pack'), 'units', 2, 'price_paise', 10000, 'gst', 5, 'hsn', '1508'))), 'the courier gets the address and the value')
  from (select public.parcel_to_book((select id from public.shipments where order_id = tests.id('one'))) as b) x;
select tests.sign_out();
select tests.sign_in('alice', 'aal1');
select is(public.my_order((select order_no from public.orders)) -> 'parcels', '[]', 'the customer sees a parcel only after it leaves');
select throws_ok($$select public.courier_event('fake', 'AWB-one', 7, 'Delivered', '{}')$$, '42501', null, 'a customer cannot send a courier message');
select throws_ok($$select public.cancel_my_order(tests.person('bob'), 'HH-1001')$$, '42501', null, 'a customer cannot cancel without our server');
select throws_ok($$select public.report(current_date, current_date)$$, '42501', null, 'a customer cannot see reports');
select throws_ok($$select public.begin_refund(1)$$, '42501', null, 'a customer cannot refund');
select is_empty($$select * from public.batch_customers(tests.id('A'))$$, 'a customer cannot see who bought a batch');
select tests.sign_out();

select tests.sign_in('packing');
select isnt((select public.my_order(order_no) from public.orders where id = tests.id('one')), null, 'packing can print the invoice');
select tests.sign_out();
select tests.sign_in('quality');
select is((select public.my_order(order_no) from public.orders where id = tests.id('one')), null, 'quality does not need it');
select tests.sign_out();

-- Courier messages
update public.shipments set courier = 'Test courier', tracking_no = 'AWB-one', rate_paise = 6000 where order_id = tests.id('one');
select is(tests.scan('one', 999, 'New status'), 'noted', 'an unknown status changes nothing');
select is(tests.parcel_status('one'), 'preparing', 'the parcel still waits');
select is(tests.scan('one', 42, 'Picked up'), 'dispatched', 'the courier picked it up');
select is(tests.order_status('one'), 'shipped', 'the order is on its way');
select is(tests.scan('one', 42, 'Picked up'), 'repeat', 'the same message is used once');
select is(public.take_parcel_email((select id from public.shipments where tracking_no = 'AWB-one')) ->> 'tracking_no', 'AWB-one', 'the customer gets an email');
select is(public.take_parcel_email((select id from public.shipments where tracking_no = 'AWB-one')), null, 'once');
select throws_like($$select public.cancel_my_order(tests.person('alice'), (select order_no from public.orders where id = tests.id('one')))$$, '%already left%', 'an order that left cannot be cancelled');
select is(tests.scan('one', 7, 'Delivered'), 'delivered', 'delivered');
select is(tests.order_status('one'), 'delivered', 'the order is delivered');
select is(tests.scan('one', 18, 'In transit'), 'noted', 'a late message does not move the parcel back');
select is(tests.parcel_status('one'), 'delivered', 'it stays delivered');
select is(public.courier_event('test', '123456', 7, 'Delivered', '{}') ->> 'result', 'unknown parcel', 'a test message from the courier is accepted');

-- Cash on delivery
select tests.confirmed('cash', 'bob', 1, 'oil pack', 'cod');
select tests.booked('cash');
select tests.scan('cash', 6);
select is(tests.payment_status('cash'), 'created', 'the cash is not here yet');
select tests.scan('cash', 7);
select is(tests.payment_status('cash'), 'paid', 'the cash is paid on delivery');
select is(tests.order_status('cash'), 'delivered', 'and the order is done');

-- Refused, came back, and cash on delivery is blocked after two
select tests.confirmed('no 1', 'bob', 1, 'oil pack', 'cod');
select tests.confirmed('no 2', 'bob', 1, 'oil pack', 'cod');
select tests.booked('no 1');
select tests.booked('no 2');
select tests.scan('no 1', 6), tests.scan('no 1', 9, 'Refused by customer');
select is((select cod_blocked from public.customers where id = tests.id('bob')), false, 'one refused parcel is forgiven');
select tests.scan('no 1', 10, 'Back at the centre');
select is(tests.order_status('no 1') || ' ' || tests.payment_status('no 1'), 'cancelled failed', 'the order is closed and no cash is expected');
select is(tests.stock('A'), '15/0/1', 'the pack waits for a check, apart from the stock');
select is((select return_reason from public.shipments where tracking_no = 'AWB-no 1'), 'Refused by customer', 'the first reason is kept');
select tests.scan('no 2', 6), tests.scan('no 2', 10, 'Back');
select is((select cod_blocked from public.customers where id = tests.id('bob')), true, 'two refused parcels block cash on delivery');
select tests.sign_in('packing');
select lives_ok($$select public.block_cod(tests.id('bob'), false)$$, 'packing can allow it again');
select tests.sign_out();
select is((select cod_blocked from public.customers where id = tests.id('bob')), false, 'allowed again');

-- Lost by the courier
select tests.confirmed('lost', 'alice', 1);
select tests.booked('lost');
select tests.scan('lost', 12, 'Lost');
select is(tests.order_status('lost') || ', ' || tests.refund('lost'), 'cancelled, 10000 requested', 'a lost paid parcel asks for a full refund');

-- Cancelling
select tests.confirmed('stop', 'alice', 3);
select is(tests.stock('A'), '11/0/2', 'three packs are sold');
select throws_like($$select public.cancel_my_order(tests.person('bob'), (select order_no from public.orders where id = tests.id('stop')))$$, '%not found%', 'a customer cannot cancel another order');
select tests.booked('stop');
select is(public.cancel_my_order(tests.person('alice'), (select order_no from public.orders where id = tests.id('stop'))), jsonb_build_array(tests.id('stop')), 'cancelling names the courier booking to cancel');
select is(tests.stock('A'), '14/0/2', 'the packs are back');
select is(tests.order_status('stop') || ', ' || tests.parcel_status('stop') || ', ' || tests.refund('stop'), 'cancelled, cancelled, 30000 requested', 'the parcel is cancelled and a refund is asked');
select is(public.cancel_my_order(tests.person('alice'), (select order_no from public.orders where id = tests.id('stop'))), '[]', 'cancelling twice does nothing');
select is((select count(*)::int from public.refunds r join public.payments p on p.id = r.payment_id where p.order_id = tests.id('stop')), 1, 'one refund only');
select is(tests.stock('A'), '14/0/2', 'and the stock is right');
select tests.confirmed('staff stop', 'bob', 1, 'oil pack', 'cod');
select tests.sign_in('packing');
select throws_like($$select public.staff_cancel_order(tests.id('staff stop'), ' ')$$, '%reason%', 'staff must give a reason');
select lives_ok($$select public.staff_cancel_order(tests.id('staff stop'), 'The customer called')$$, 'staff can cancel');
select tests.sign_out();
select is(tests.order_status('staff stop') || ' ' || tests.payment_status('staff stop'), 'cancelled failed', 'a cash order needs no refund');
select is(tests.refund('staff stop'), null, 'none is asked');

-- A batch is stopped before the parcel leaves
select tests.confirmed('swap', 'alice', 2);
insert into public.quality_checks (kind, product_id, batch_id, result, reason, decided_by) values ('batch', tests.id('Oil'), tests.id('A'), 'stopped', 'Smell', tests.person('quality'));
select tests.sign_in('packing');
select throws_like($$select tests.pack('swap')$$, '%no good batch%', 'a stopped batch cannot be packed');
select throws_ok($$select public.choose_batches(tests.id('swap item'))$$, 'PT409', null, 'there is no other batch');
select tests.sign_out();
select tests.new_batch('B', 'Oil', 50, 'passed', 5);
select tests.sign_in('packing');
select lives_ok($$select public.choose_batches(tests.id('swap item'))$$, 'another batch is used');
select lives_ok($$select tests.pack('swap')$$, 'and the order can be packed');
select tests.sign_out();
select is(tests.stock('A') || ' ' || tests.stock('B'), '14/0/2 3/0/0', 'the old packs are back with the stopped batch');
select tests.sign_in('quality');
select results_eq($$select order_no, packs, order_status from public.batch_customers(tests.id('A')) order by order_id$$,
  $$select o.order_no, i.quantity, o.status from public.orders o join public.order_items i on i.order_id = o.id where o.id in (tests.id('one'), tests.id('cash'), tests.id('no 1'), tests.id('no 2'), tests.id('lost')) order by o.id$$,
  'quality sees every customer who bought from a stopped batch');
select tests.sign_out();

-- Problems
select tests.sign_in('alice', 'aal1');
create temp table photo as select array[tests.person('alice') || '/one.webp'] as mine, array[tests.person('bob') || '/one.webp'] as other;
select throws_like($$insert into public.complaints (order_item_id, problem) values (tests.id('one item'), 'spoiled')$$, '%photo%', 'spoiled food needs a photo');
select throws_like($$insert into public.complaints (order_item_id, problem, photos) select tests.id('one item'), 'spoiled', other from photo$$, '%cannot be used%', 'not a photo of someone else');
select throws_like($$insert into public.complaints (order_item_id, problem) values (tests.id('swap item'), 'missing')$$, '%after the food was sent%', 'not before the food is sent');
select throws_ok($$insert into public.complaints (order_item_id, problem, status, decision_reason) values (tests.id('one item'), 'missing', 'approved', 'x')$$, '42501', null, 'a customer cannot approve their own problem');
select lives_ok($$insert into public.complaints (order_item_id, problem, photos) select tests.id('one item'), 'spoiled', mine from photo$$, 'a problem with a photo is saved');
select throws_ok($$insert into public.complaints (order_item_id, problem, photos) select tests.id('one item'), 'spoiled', mine from photo$$, '23505', null, 'once');
select tests.sign_out();
select is((select batch_id from public.complaints), tests.id('A'), 'the batch is filled in');
select tests.sign_in('packing');
select is_empty($$update public.complaints set status = 'approved', decision_reason = 'x' returning id$$, 'packing cannot decide a problem');
select tests.sign_out();
select tests.sign_in('quality');
select lives_ok($$update public.complaints set status = 'approved', decision_reason = 'Mould in the photo', fault = 'us'$$, 'quality approves it');
select throws_like($$update public.complaints set status = 'declined'$$, '%already decided%', 'a decision is final');
select tests.sign_out();
select is(tests.refund('one'), '20000 requested', 'a refund for this item is asked');
update public.shipments set delivered_at = now() - interval '4 days' where tracking_no in ('AWB-one', 'AWB-cash');
select tests.sign_in('bob', 'aal1');
select throws_like($$insert into public.complaints (order_item_id, problem) values (tests.id('cash item'), 'missing')$$, '%within 3 days%', 'too late to report');
select lives_ok($$insert into public.complaints (order_item_id, problem) values (tests.id('cash item'), 'illness')$$, 'illness can always be reported');
select tests.sign_out();

-- Refunds
insert into tests.ids select 'refund', r.id from public.refunds r join public.payments p on p.id = r.payment_id where p.order_id = tests.id('one');
select tests.sign_in('packing');
select throws_ok($$select public.begin_refund(tests.id('refund'))$$, '42501', null, 'packing cannot send money');
select tests.sign_out();
select tests.sign_in('owner');
select is(public.begin_refund(tests.id('refund')), jsonb_build_object('id', tests.id('refund'), 'razorpay_payment_id', 'pay_one', 'amount', 20000, 'key', 'honest-harvest-refund-' || tests.id('refund') || '-1'), 'the owner sends a refund');
select is(public.begin_refund(tests.id('refund')) ->> 'key', 'honest-harvest-refund-' || tests.id('refund') || '-1', 'asking again uses the same key, so the money goes once');
select throws_ok($$select public.save_refund(tests.id('refund'), 'x', 'processed')$$, '42501', null, 'only our server records the answer');
select tests.sign_out();
select is(public.save_refund(tests.id('refund'), 'rfnd_1', 'pending'), 'approved', 'Razorpay is working on it');
select tests.sign_in('owner');
select throws_like($$select public.begin_refund(tests.id('refund'))$$, '%on its way%', 'it cannot be sent twice');
select tests.sign_out();
create function tests.refund_message(id text, kind text, ref text) returns text language sql as $$
  select public.razorpay_event(id, jsonb_build_object('event', kind, 'payload', jsonb_build_object('refund', jsonb_build_object('entity',
    jsonb_build_object('id', ref, 'notes', jsonb_build_object('refund_id', tests.id('refund')::text)))))) ->> 'result'
$$;
select is(tests.refund_message('r1', 'refund.failed', 'rfnd_1'), 'failed', 'the bank refused it');
select tests.sign_in('owner');
select is(public.begin_refund(tests.id('refund')) ->> 'key', 'honest-harvest-refund-' || tests.id('refund') || '-2', 'a new try has a new key');
select tests.sign_out();
select is(tests.refund_message('r2', 'refund.processed', 'rfnd_2'), 'sent', 'a message that is faster than the answer finds the refund');
select is(public.save_refund(tests.id('refund'), 'rfnd_2', 'pending'), 'sent', 'and the late answer changes nothing');
select is(tests.refund('one'), '20000 sent', 'the refund is sent');
select is(tests.refund_message('r3', 'refund.processed', 'rfnd_other'), 'unknown refund', 'an unknown refund is ignored');

-- Reports
select tests.sign_in('quality');
select throws_ok($$select public.report(current_date, current_date)$$, '42501', null, 'quality cannot see reports');
select tests.sign_out();
insert into public.stock_movements (batch_id, pack_size_id, kind, packs, reason) values (tests.id('A'), tests.id('oil pack'), 'wasted', 4, 'Smell');
update public.shop_settings set gstin = '37AAAAA0000A1Z5';
select tests.sign_in('owner');
create temp table numbers as select public.report(current_date - 1, current_date + 1) as r;
select is(r - 'by_day' - 'products' - 'waste', jsonb_build_object('orders', 3, 'food_paise', 50000, 'delivery_paise', 0, 'total_paise', 50000, 'cancelled', 5, 'refunds_paise', 20000,
  'courier_paise', 30000, 'customers', 2, 'repeat_customers', 1), 'orders, money and customers add up') from numbers;
select is(r #> '{products,0}', jsonb_build_object('name', 'Oil', 'packs', 5, 'income_paise', 47620, 'cost_paise', 50000, 'refunds_paise', 20000, 'profit_paise', -22380),
  'profit is the price without GST, minus buying cost and refunds') from numbers;
select is(r -> 'waste', jsonb_build_array(jsonb_build_object('name', 'Oil', 'grams', 2000, 'cost_paise', 40000)), 'waste is counted') from numbers;
select tests.sign_out();

select * from finish();
rollback;
