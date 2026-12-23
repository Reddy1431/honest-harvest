-- Who can see and change what.
begin;
\ir fixtures.psql
select no_plan();

select is_empty($$select relname from pg_class where relnamespace in ('public'::regnamespace, 'private'::regnamespace)
  and relkind = 'r' and not relrowsecurity$$, 'every table has row level security');
select is_empty($$select p.proname from pg_proc p, unnest(array['anon', 'authenticated']) r
  where p.pronamespace = 'public'::regnamespace and p.proname not in ('product_sources', 'staff_list', 'add_staff', 'shop_products', 'shop_product', 'shop_packs',
    'quote_order', 'drop_unpaid_order', 'my_order', 'choose_batches', 'start_parcel', 'parcel_to_book', 'staff_cancel_order', 'block_cod', 'begin_refund', 'batch_customers', 'report') and has_function_privilege(r, p.oid, 'execute')$$,
  'visitors and customers cannot call our server functions');
select is_empty($$select t.tablename, r from pg_tables t, unnest(array['anon', 'authenticated', 'service_role']) r
  where t.schemaname = 'public' and t.tablename not in ('addresses', 'cart_items', 'wishlist_items', 'admin_roles')
  and has_table_privilege(r, format('public.%I', t.tablename), 'delete')$$, 'nobody can delete business records');
select is((select count(*)::int from public.categories), 17, 'all 17 categories exist');

select tests.new_batch('A', 'Oil', 30, 'passed', 5);
select tests.new_order('alice order', 'alice', 1);
select tests.new_order('bob order', 'bob', 1);
insert into tests.ids select 'alice item', id from public.order_items where order_id = tests.id('alice order');
select public.hold_stock(tests.id('alice order'));
select public.confirm_payment('rzp_alice order', 'pay_alice', 10000);
insert into public.shipments (order_id) values (tests.id('alice order'));
update public.order_items set shipment_id = (select max(id) from public.shipments) where id = tests.id('alice item');
update public.shipments set status = 'dispatched' where order_id = tests.id('alice order');
insert into public.products (category_id, name, slug) select id, 'Draft', 'draft' from public.categories where sort_order = 1;

-- Visitor
select tests.become('anon');
select is((select count(*)::int from public.products where name in ('Oil', 'Draft')), 1, 'a visitor sees products on sale but not drafts');
select is((select place from public.product_sources(tests.id('Oil'))), 'Tenali, Guntur, Andhra Pradesh', 'a visitor sees where the food came from');
select is((select supplier_name from public.product_sources(tests.id('Oil'))), null, 'the supplier name is hidden unless they agreed');
select throws_ok('select * from public.suppliers', '42501', null, 'a visitor cannot read suppliers');
select throws_ok('select * from public.orders', '42501', null, 'a visitor cannot read orders');
select throws_ok('select * from public.customers', '42501', null, 'a visitor cannot read customers');
select tests.sign_out();

-- Customer
select tests.sign_in('alice', 'aal1');
select results_eq('select id from public.orders', $$select tests.id('alice order')$$, 'a customer sees only their own orders');
select is_empty($$select * from public.orders where id = tests.id('bob order')$$, 'a customer cannot open another order by its number');
select results_eq('select order_id from public.order_items', $$select tests.id('alice order')$$, 'a customer sees only their own order items');
select results_eq('select order_id from public.payments', $$select tests.id('alice order')$$, 'a customer sees only their own payments');
select results_eq('select name from public.customers', $$values ('alice'::text)$$, 'a customer sees only their own profile');
select results_eq('select name from public.addresses', $$values ('alice'::text)$$, 'a customer sees only their own addresses');
select throws_ok($$insert into public.addresses (customer_id, name, phone, line1, city, state, pincode)
  values (tests.id('bob'), 'x', '9', 'x', 'x', 'x', '522001')$$, '42501', null, 'a customer cannot add an address for someone else');
select lives_ok($$insert into public.cart_items values (tests.id('alice'), tests.id('oil pack'), 2)$$, 'a customer can fill their own cart');
select throws_ok($$insert into public.cart_items values (tests.id('bob'), tests.id('oil pack'), 2)$$, '42501', null, 'but not another cart');
select lives_ok($$update public.customers set phone = '9333333333'$$, 'a customer can change their phone number');
select throws_ok('update public.customers set cod_blocked = false', '42501', null, 'a customer cannot unblock cash on delivery');
select throws_ok($$update public.orders set status = 'confirmed'$$, '42501', null, 'a customer cannot change an order');
select throws_ok($$insert into public.orders (customer_id, channel, payment_method) values (tests.id('alice'), 'web', 'cod')$$,
  '42501', null, 'a customer cannot write an order directly');
select throws_ok($$insert into public.order_items (order_id, pack_size_id, quantity) values (tests.id('alice order'), tests.id('sweet pack'), 1)$$,
  '42501', null, 'a customer cannot add items to an order directly');
select throws_ok($$select public.confirm_payment('rzp_alice order', 'pay_fake', 10000)$$, '42501', null, 'a customer cannot mark an order as paid');
select throws_ok($$insert into public.admin_roles (user_id, role) values (tests.person('alice'), 'owner')$$, '42501', null,
  'a customer cannot make themselves an admin');
select is_empty('update public.pack_sizes set price_paise = 1 returning id', 'a customer cannot change a price');
select is_empty('select * from public.suppliers', 'a customer cannot see suppliers');
select is_empty('select * from public.purchases', 'a customer cannot see buying costs');
select is_empty('select * from public.activity_history', 'a customer cannot see the history');
select is_empty('select * from public.coupons', 'a customer cannot list coupon codes');
select throws_ok('select rate_paise from public.shipments', '42501', null, 'a customer cannot see what the courier costs us');
select lives_ok($$insert into public.complaints (order_item_id, problem) values (tests.id('alice item'), 'missing')$$, 'a customer can report a problem with their own order');
select tests.sign_out();
select tests.sign_in('bob', 'aal1');
select throws_like($$insert into public.complaints (order_item_id, problem) values (tests.id('alice item'), 'missing')$$, '%after the food was sent%', 'a customer cannot report a problem with another order');
select is_empty('select * from public.complaints', 'a customer cannot see other complaints');
select is_empty($$update public.complaints set status = 'approved', decision_reason = 'x' returning id$$, 'a customer cannot approve a complaint');
select tests.sign_out();

-- Sourcing
select tests.sign_in('sourcing');
select is_empty('select * from public.customers where user_id is distinct from auth.uid()', 'sourcing cannot see customers');
select is_empty('select * from public.orders', 'sourcing cannot see orders');
select lives_ok($$insert into public.purchases (supplier_id, product_id, bought_on, quantity_g, price_paise_per_kg)
  values (tests.id('Visited farmer'), tests.id('Oil'), current_date, 1000, 100)$$, 'sourcing can record a purchase');
select throws_ok($$insert into public.purchases (supplier_id, product_id, bought_by, bought_on, quantity_g, price_paise_per_kg)
  values (tests.id('Visited farmer'), tests.id('Oil'), tests.person('quality'), current_date, 1000, 100)$$,
  '42501', null, 'sourcing cannot record a purchase in another name');
select throws_ok($$update public.purchases set paid_paise = 100, paid_on = current_date, paid_by_method = 'upi', paid_reference = 'x'$$,
  '42501', null, 'sourcing cannot mark a purchase as paid');
select throws_ok($$insert into public.quality_checks (kind, product_id, batch_id, result, reason)
  values ('lab', tests.id('Oil'), tests.id('A'), 'failed', 'x')$$, '42501', null, 'sourcing cannot make a quality decision');
select throws_ok($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs) values (tests.id('A'), tests.id('oil pack'), 'packed', 1)$$,
  '42501', null, 'sourcing cannot add stock');
select is_empty('update public.batches set location = $$x$$ returning id', 'sourcing cannot change a batch after its check');
select tests.sign_out();

-- Quality
select tests.sign_in('quality');
select is_empty('update public.pack_sizes set price_paise = 1 returning id', 'quality cannot change a price');
select is_empty('update public.purchases set quantity_g = 1 returning id', 'quality cannot change a purchase');
select throws_ok($$insert into public.purchases (supplier_id, product_id, bought_on, quantity_g, price_paise_per_kg)
  values (tests.id('Visited farmer'), tests.id('Oil'), current_date, 1000, 100)$$, '42501', null, 'quality cannot buy');
select throws_ok($$update public.batches set status = 'passed'$$, '42501', null, 'nobody can change a batch status directly');
select throws_ok($$insert into public.quality_checks (kind, product_id, result, decided_by)
  values ('sample', tests.id('Oil'), 'passed', tests.person('owner'))$$, '42501', null, 'a check cannot be made in another name');
select is_empty('select * from public.payments', 'quality cannot see payments');
select tests.sign_out();

-- Packing. First make a held pack, a returned pack and a paid payment, so that only the role can be the reason for a refusal.
select public.hold_stock(tests.id('bob order'));
insert into public.stock_movements (batch_id, pack_size_id, kind, packs) values (tests.id('A'), tests.id('oil pack'), 'returned', 1);
insert into tests.ids select 'bob payment', id from public.payments where order_id = tests.id('bob order');
update public.payments set status = 'paid' where id = tests.id('bob payment');
select tests.sign_in('packing');
select is((select count(*)::int from public.orders), 2, 'packing sees orders');
select is_empty('select * from public.purchases', 'packing cannot see buying costs');
select is_empty('select * from public.suppliers', 'packing cannot see suppliers');
select throws_ok($$insert into public.quality_checks (kind, product_id, result) values ('sample', tests.id('Oil'), 'passed')$$,
  '42501', null, 'packing cannot make a quality decision');
select throws_ok($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs, reason)
  values (tests.id('A'), tests.id('oil pack'), 'return_passed', 1, 'x')$$, '42501', null, 'packing cannot approve returned packs');
select throws_ok($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs)
  values (tests.id('A'), tests.id('oil pack'), 'sold', 1)$$, '42501', null, 'packing cannot mark packs as sold by hand');
select throws_ok('update public.pack_stock set available = 100', '42501', null, 'nobody can edit stock numbers directly');
select lives_ok($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs) values (tests.id('A'), tests.id('oil pack'), 'packed', 1)$$,
  'packing can add packs');
select lives_ok($$insert into public.customers (name, phone) values ('Phone customer', '9444444444')$$, 'packing can add a phone customer');
select throws_ok($$insert into public.refunds (payment_id, amount_paise, reason) values (tests.id('bob payment'), 1, 'x')$$, '42501', null, 'packing cannot refund');
select tests.sign_out();

-- Owner
select tests.sign_in('owner', 'aal1');
select is_empty('select * from public.orders', 'the owner has no admin access before two-step login');
select tests.sign_out();
select tests.sign_in('owner');
select is((select count(*)::int from public.orders), 2, 'the owner sees all orders after two-step login');
select lives_ok($$update public.pack_sizes set price_paise = 11000 where id = tests.id('oil pack')$$, 'the owner can change a price');
select is((select changes -> 'price_paise' from public.activity_history where table_name = 'pack_sizes' and action = 'update' order by id desc limit 1),
  '[10000, 11000]'::jsonb, 'the price change is in the history');
select is((select user_id from public.activity_history where table_name = 'pack_sizes' and action = 'update' order by id desc limit 1),
  tests.person('owner'), 'with the name of the person who made it');
select throws_ok('delete from public.activity_history', '42501', null, 'the owner cannot delete the history');
select throws_ok($$update public.activity_history set changes = '{}'$$, '42501', null, 'the owner cannot edit the history');
select tests.sign_out();

-- Even someone with full database access gets an error.
select throws_like('delete from public.orders', '%permanent%', 'orders cannot be deleted');
select throws_like('delete from public.batches', '%permanent%', 'batches cannot be deleted');
select throws_like('delete from public.purchases', '%permanent%', 'purchases cannot be deleted');
select throws_like('delete from public.refunds', '%permanent%', 'refunds cannot be deleted');
select throws_like('delete from public.activity_history', '%permanent%', 'the history cannot be deleted');
select throws_like($$update public.quality_checks set reason = 'x'$$, '%permanent%', 'a quality check cannot be edited');

select * from finish();
rollback;
