-- Login, staff, receiving goods, repeated forms, alerts and files.
begin;
\ir fixtures.psql
select no_plan();

-- Sign-up
insert into auth.users (id, email, raw_user_meta_data) values ('00000000-0000-0000-0000-000000000001', 'new@example.test', '{"full_name": "New Person"}');
select results_eq($$select name, email from public.customers where user_id = '00000000-0000-0000-0000-000000000001'$$,
  $$values ('New Person'::text, 'new@example.test'::text)$$, 'signing up creates a customer record');

-- Staff
select tests.become('anon');
select throws_ok('select * from public.staff_list()', '42501', null, 'a visitor cannot list staff');
select tests.sign_out();
select tests.sign_in('alice');
select is_empty('select * from public.staff_list()', 'a customer cannot list staff');
select throws_ok($$select public.add_staff('alice@example.test', 'owner')$$, '42501', null, 'a customer cannot make themselves staff');
select tests.sign_out();
select tests.sign_in('sourcing');
select is_empty('select * from public.staff_list()', 'sourcing cannot list staff');
select throws_ok($$select public.add_staff('sourcing@example.test', 'owner')$$, '42501', null, 'sourcing cannot make themselves owner');
select tests.sign_out();
select tests.sign_in('quality');
select throws_ok($$select public.add_staff('quality@example.test', 'owner')$$, '42501', null, 'quality cannot make themselves owner');
select tests.sign_out();
select tests.sign_in('packing');
select throws_ok($$select public.add_staff('packing@example.test', 'owner')$$, '42501', null, 'packing cannot make themselves owner');
select tests.sign_out();
select tests.sign_in('owner', 'aal1');
select is_empty('select * from public.staff_list()', 'the owner cannot list staff before two-step login');
select throws_ok($$select public.add_staff('bob@example.test', 'packing')$$, '42501', null, 'the owner cannot add staff before two-step login');
select tests.sign_out();
select tests.sign_in('owner');
select is((select count(*)::int from public.staff_list()), 4, 'the owner lists all staff');
select lives_ok($$select public.add_staff(' Bob@Example.test ', 'packing')$$, 'the owner adds a person by email');
select lives_ok($$select public.add_staff('bob@example.test', 'packing')$$, 'adding the same role twice changes nothing');
select is((select roles from public.staff_list() where email = 'bob@example.test'), array['packing'], 'the new role is listed once');
select throws_like($$select public.add_staff('stranger@example.test', 'packing')$$, '%signed in%', 'only people who have signed in can be added');
select throws_ok($$select public.add_staff('bob@example.test', 'king')$$, '23514', null, 'an unknown role is refused');
select throws_like($$delete from public.admin_roles where role = 'owner'$$, '%at least one owner%', 'the last owner cannot be removed');
select throws_like($$update public.admin_roles set role = 'packing' where role = 'owner'$$, '%at least one owner%', 'the last owner cannot be changed');
select public.add_staff('bob@example.test', 'owner');
select lives_ok($$delete from public.admin_roles where role = 'owner' and user_id = tests.person('owner')$$, 'an owner can leave when there is another owner');
select tests.sign_out();
insert into public.admin_roles (user_id, role) values (tests.person('owner'), 'owner');

-- Receiving goods
select tests.sign_in('sourcing');
insert into public.purchases (supplier_id, product_id, bought_on, made_on, quantity_g, price_paise_per_kg, request_id)
  values (tests.id('Visited farmer'), tests.id('Oil'), current_date, current_date - 3, 50000, 8200, '00000000-0000-0000-0000-00000000000a');
select is((select total_paise from public.purchases where request_id = '00000000-0000-0000-0000-00000000000a'), 410000::bigint, '50 kg at 82 rupees is 4,100 rupees');
select throws_ok($$insert into public.purchases (supplier_id, product_id, bought_on, quantity_g, price_paise_per_kg, request_id)
  values (tests.id('Visited farmer'), tests.id('Oil'), current_date, 50000, 8200, '00000000-0000-0000-0000-00000000000a')$$, '23505', null,
  'a double tap does not record the purchase twice');
select lives_ok($$insert into public.batches (purchase_id, product_id, received_on, made_on, expires_on, received_g, location, request_id)
  select id, product_id, current_date, made_on, current_date + 90, 49000, 'Rack 1', '00000000-0000-0000-0000-00000000000b'
  from public.purchases where request_id = '00000000-0000-0000-0000-00000000000a'$$, 'sourcing receives the goods');
select is((select status from public.purchases where request_id = '00000000-0000-0000-0000-00000000000a'), 'received', 'the purchase is then marked received');
select throws_like($$update public.purchases set status = 'cancelled' where request_id = '00000000-0000-0000-0000-00000000000a'$$, '%have arrived%',
  'a received purchase cannot be cancelled');
insert into public.purchases (supplier_id, product_id, bought_on, quantity_g, price_paise_per_kg, status, request_id)
  values (tests.id('Visited farmer'), tests.id('Oil'), current_date, 1000, 8200, 'cancelled', '00000000-0000-0000-0000-00000000000c');
select throws_like($$insert into public.batches (purchase_id, product_id, received_on, expires_on, received_g)
  select id, product_id, current_date, current_date + 90, 1000 from public.purchases where request_id = '00000000-0000-0000-0000-00000000000c'$$,
  '%was cancelled%', 'goods from a cancelled purchase cannot be received');
select tests.sign_out();

-- Double taps on the stock form
select tests.new_batch('A', 'Oil', 60, 'passed', 0);
select tests.sign_in('packing');
insert into public.stock_movements (batch_id, pack_size_id, kind, packs, request_id)
  values (tests.id('A'), tests.id('oil pack'), 'packed', 5, '00000000-0000-0000-0000-00000000000d');
select throws_ok($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs, request_id)
  values (tests.id('A'), tests.id('oil pack'), 'packed', 5, '00000000-0000-0000-0000-00000000000d')$$, '23505', null, 'a double tap does not add packs twice');
select is(tests.stock('A'), '5/0/0', 'the stock is counted once');

-- Alerts
select is_empty($$select * from public.low_stock where pack_size_id = tests.id('oil pack')$$, 'no low-stock alert while there is enough');
select is_empty($$select * from public.near_expiry where batch_id = tests.id('A')$$, 'no expiry alert 60 days before');
select tests.sign_out();
update public.pack_sizes set low_stock_at = 5 where id = tests.id('oil pack');
select tests.new_batch('soon', 'Oil', 20, 'passed', 1);
select tests.new_batch('gone', 'Oil', 20, 'passed', 1);
update public.batches set expires_on = private.today() where id = tests.id('gone');
select tests.new_batch('empty', 'Oil', 20, 'passed', 20);
insert into public.stock_movements (batch_id, pack_size_id, kind, packs, reason) values (tests.id('empty'), tests.id('oil pack'), 'wasted', 20, 'Test');
select tests.sign_in('packing');
select is_empty($$select * from public.low_stock where pack_size_id = tests.id('oil pack')$$, '5 + 1 packs can be sold, which is above the alert level of 5');
select results_eq($$select batch_id from public.near_expiry where batch_id in (tests.id('A'), tests.id('soon'), tests.id('gone'), tests.id('empty')) order by 1$$,
  $$select unnest(array[tests.id('soon'), tests.id('gone')]) order by 1$$, 'batches near or past expiry are listed, unless nothing is left of them');
insert into public.stock_movements (batch_id, pack_size_id, kind, packs, reason) values (tests.id('A'), tests.id('oil pack'), 'wasted', 1, 'Broken');
select is((select packs from public.low_stock where pack_size_id = tests.id('oil pack')), 5, 'the low-stock alert appears at the level, and ignores expired packs');
select tests.sign_out();
select tests.sign_in('alice');
select is_empty('select * from public.near_expiry', 'a customer sees no expiry alerts');
select is_empty('select * from public.low_stock where packs > 0', 'a customer sees no stock numbers');
select tests.sign_out();

-- Files
create function tests.upload(bucket text, path text) returns text language sql as
  $$ select format('insert into storage.objects (bucket_id, name) values (%L, %L)', bucket, path) $$;
select tests.sign_in('sourcing');
select lives_ok(tests.upload('documents', 'suppliers/1/a.webp'), 'sourcing adds supplier papers');
select throws_ok(tests.upload('documents', 'lab/a.pdf'), '42501', null, 'sourcing cannot add a lab report');
select throws_ok(tests.upload('photos', '1/a.webp'), '42501', null, 'sourcing cannot add product photos');
select tests.sign_out();
select tests.sign_in('quality');
select lives_ok(tests.upload('documents', 'lab/b.pdf'), 'quality adds a lab report');
select throws_ok(tests.upload('documents', 'suppliers/1/b.webp'), '42501', null, 'quality cannot add supplier papers');
select throws_ok(tests.upload('documents', 'b.pdf'), '42501', null, 'a document must be in the right folder');
select is((select count(*)::int from storage.objects where bucket_id = 'documents'), 2, 'quality reads documents');
select is_empty($$update storage.objects set name = 'lab/c.pdf' where name = 'lab/b.pdf' returning id$$, 'a lab report cannot be replaced');
select tests.sign_out();
select tests.sign_in('packing');
select is_empty('select * from storage.objects', 'packing cannot read documents');
select throws_ok(tests.upload('documents', 'lab/d.pdf'), '42501', null, 'packing cannot add documents');
select tests.sign_out();
select tests.sign_in('alice');
select is_empty('select * from storage.objects', 'a customer cannot read documents');
select throws_ok(tests.upload('photos', '1/a.webp'), '42501', null, 'a customer cannot add photos');
select tests.sign_out();
select tests.sign_in('owner', 'aal1');
select is_empty('select * from storage.objects', 'the owner cannot read documents before two-step login');
select tests.sign_out();
select tests.sign_in('owner');
select lives_ok(tests.upload('photos', '1/a.webp'), 'the owner adds product photos');
select is((select count(*)::int from storage.objects), 3, 'the owner sees every file');
select tests.sign_out();
select is((select public from storage.buckets where id = 'documents'), false, 'documents are private');

select * from finish();
rollback;
