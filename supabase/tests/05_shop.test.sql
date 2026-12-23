-- Phase 3: what visitors and customers can read in the shop.
begin;
\ir fixtures.psql
select no_plan();

update public.products set ingredients = 'Groundnuts', photos = '{products/1/a.webp}' where id = tests.id('Oil');
select tests.new_batch('good ' || n, 'Oil', 30, 'passed', 20) from generate_series(1, 3) n;
select tests.new_batch('expired soon', 'Oil', 5, 'passed', 2);
select tests.new_batch('unchecked', 'Oil', 30, null);
insert into public.products (category_id, name, slug) select id, 'Secret draft', 'secret-draft' from public.categories where sort_order = 1;
insert into public.pack_sizes (product_id, label, price_paise, mrp_paise, net_weight_g, packed_weight_g)
select id, '1 kg', 5000, 5000, 1000, 1100 from public.products where slug = 'secret-draft';
insert into public.pack_sizes (product_id, label, price_paise, mrp_paise, net_weight_g, packed_weight_g)
values (tests.id('Oil'), '1 kg', 19000, 20000, 1000, 1100);

-- Visitors ---------------------------------------------------------------------
select tests.become('anon');
select set_eq($$ select name from public.shop_products() where not is_sample $$, array['Oil', 'Sweet'], 'visitors see products on sale, not drafts');
select results_eq($$ select from_paise, from_label, sizes, in_stock, photo from public.shop_products(p_search => 'oil') where name = 'Oil' $$,
  $$ values (10000::bigint, '500 g', 2, true, 'products/1/a.webp') $$, 'a product card shows the lowest price and whether it is in stock');
select is((select count(*)::int from public.shop_products(p_search => 'groundnuts OILS') where not is_sample), 1, 'search finds every word, in any case, with or without a final s');
select is((select count(*)::int from public.shop_products(p_search => 'groundnut honey') where not is_sample), 0, 'search needs every word');
select is((select count(*)::int from public.shop_products(p_search => '%')), 0, 'a percent sign is not a wildcard');
select is((select count(*)::int from public.shop_products(p_category => 'rice')), 0, 'a category shows only its own products');
select is((select packs_left from private.packs_left(array[tests.id('oil pack')])), 50, 'visitors never see that we have more than 50 packs');
select is(public.shop_product('secret-draft')::text, null, 'a draft has no page');
select is(public.shop_product('oil') ->> 'name', 'Oil', 'a product on sale has a page');
select is(json_array_length(public.shop_product('oil') -> 'sources'), 4, 'the page lists the batches that can be sold');
select is(public.shop_product('oil') -> 'sources' -> 0 ->> 'expires_on', (current_date + 5)::text, 'the batch we send first is listed first');
select is(public.shop_product('oil') -> 'sources' -> 0 ->> 'supplier_name', null, 'the supplier has not agreed to show their name');
select is(public.shop_product('oil') -> 'lab' ->> 'lab_name', 'Test lab', 'the page shows the last passed lab test');
select ok(public.shop_product('oil')::text !~ 'report.pdf|9111111111', 'the page never shows the report file or a supplier phone number');
select is((public.shop_product('sweet') -> 'packs' -> 0 ->> 'packs_left')::int, 50, 'made-to-order sweets are not limited by stock');
select results_eq($$ select name, price_paise, packs_left from public.shop_packs(array[tests.id('oil pack'), 999999]) $$,
  $$ values ('Oil', 10000::bigint, 50) $$, 'a cart gets the price from the database, and ignores packs that do not exist');
select throws_ok('select * from public.wishlist_items', '42501', null, 'visitors have no wishlist');

-- A stopped batch disappears from the shop at once.
select tests.sign_out();
insert into public.quality_checks (kind, batch_id, product_id, result, reason, decided_by)
select 'batch', tests.id(n), tests.id('Oil'), 'stopped', 'Test', tests.person('quality') from unnest(array['good 1', 'good 2', 'good 3', 'expired soon']) n;
select tests.become('anon');
select is((select in_stock from public.shop_products(p_search => 'oil') where name = 'Oil'), false, 'a stopped batch cannot be bought');
select is(json_array_length(public.shop_product('oil') -> 'sources'), 0, 'a stopped batch is not shown');

-- Customers --------------------------------------------------------------------
select tests.sign_out();
select tests.sign_in('alice', 'aal1');
select lives_ok($$ insert into public.wishlist_items (product_id) values (tests.id('Oil')) $$, 'alice saves a product');
select lives_ok($$ insert into public.cart_items (pack_size_id, quantity) values (tests.id('oil pack'), 2) $$, 'alice fills her cart');
select lives_ok($$ insert into public.addresses (name, phone, line1, city, state, pincode) values ('A', '9000000000', '1', 'Guntur', 'Andhra Pradesh', '522001') $$, 'alice adds an address');
select throws_ok($$ insert into public.wishlist_items (customer_id, product_id) values (tests.id('bob'), tests.id('Oil')) $$, '42501', null, 'alice cannot change the wishlist of bob');
select tests.sign_out();
select tests.sign_in('bob', 'aal1');
select is_empty('select * from public.wishlist_items', 'bob does not see the wishlist of alice');
select is_empty('select * from public.cart_items', 'bob does not see the cart of alice');
select tests.sign_out();
delete from auth.users where id = tests.person('alice');
select is_empty('select * from public.wishlist_items', 'the wishlist is erased with the login');

-- Shop details -------------------------------------------------------------------
select tests.sign_in('owner');
select lives_ok($$ update public.shop_settings set phone = '9000000000', fssai_number = '12345678901234' $$, 'the owner fills in the shop details');
select throws_ok($$ update public.shop_settings set gstin = 'wrong' $$, '23514', null, 'a wrong GST number is refused');
select tests.sign_out();

select * from finish();
rollback;
