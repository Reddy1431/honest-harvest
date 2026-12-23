-- Buying, quality checks and stock counts.
begin;
\ir fixtures.psql
select no_plan();

select throws_like($$insert into public.purchases (supplier_id, product_id, bought_by, bought_on, quantity_g, price_paise_per_kg)
  values (tests.id('Unvisited farmer'), tests.id('Oil'), tests.person('sourcing'), current_date, 1000, 100)$$,
  '%Record a visit%', 'cannot buy from a supplier nobody has visited');

-- Putting a product on sale
insert into public.products (category_id, name, slug) select id, 'New', 'new' from public.categories where sort_order = 1;
select throws_like($$update public.products set status = 'live' where slug = 'new'$$, '%HSN%', 'a product needs an HSN code and GST rate');
update public.products set hsn_code = '1508', gst_percent = 5 where slug = 'new';
select throws_like($$update public.products set status = 'live' where slug = 'new'$$, '%lab test%', 'a product needs a passed lab test');
update public.products set is_sample = true where slug = 'new';
select throws_like($$update public.products set status = 'live' where slug = 'new'$$, '%sample%', 'a sample product cannot go on sale');

-- Only a passed, unexpired batch can be packed
select tests.new_batch('waiting', 'Oil', 30, null);
select tests.new_batch('failed', 'Oil', 30, 'failed');
select tests.new_batch('stopped', 'Oil', 30, 'passed', 3);
insert into public.quality_checks (kind, product_id, batch_id, result, reason, decided_by)
  values ('batch', tests.id('Oil'), tests.id('stopped'), 'stopped', 'Customer felt ill', tests.person('quality'));
select tests.new_batch('expired', 'Oil', 30, 'passed', 3);
update public.batches set expires_on = private.today() where id = tests.id('expired');
select throws_like(format($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs) values (%s, tests.id('oil pack'), 'packed', 1)$$, tests.id(b)),
  '%has not passed%', 'cannot pack a batch that is ' || b) from unnest(array['waiting', 'failed', 'stopped', 'expired']) b;
select tests.new_order('no good stock', 'alice', 1);
select throws_ok($$select public.hold_stock(tests.id('no good stock'))$$, 'PT409', null, 'unchecked, failed, stopped and expired batches cannot be sold');

-- Decisions
select throws_ok($$insert into public.quality_checks (kind, product_id, batch_id, smell_ok, moisture_ok, dirt_ok, colour_ok, weight_ok, result, decided_by)
  values ('batch', tests.id('Oil'), tests.id('waiting'), true, true, false, true, true, 'passed', tests.person('quality'))$$,
  '23514', null, 'a batch cannot pass if one of the five checks is bad');
select throws_ok($$insert into public.quality_checks (kind, product_id, batch_id, result, decided_by)
  values ('batch', tests.id('Oil'), tests.id('waiting'), 'failed', tests.person('quality'))$$, '23514', null, 'failing a batch needs a reason');
select throws_like($$insert into public.quality_checks (kind, product_id, batch_id, smell_ok, moisture_ok, dirt_ok, colour_ok, weight_ok, result, reason, decided_by)
  values ('batch', tests.id('Oil'), tests.id('stopped'), true, true, true, true, true, 'passed', 'Looks fine', tests.person('quality'))$$,
  '%lab test%', 'a stopped batch needs a lab test before it is sold again');
select lives_ok($$insert into public.quality_checks (kind, product_id, batch_id, lab_name, lab_report, result, reason, decided_by)
  values ('lab', tests.id('Oil'), tests.id('stopped'), 'Test lab', 'report.pdf', 'passed', 'Lab found no problem', tests.person('quality'))$$,
  'a stopped batch can be sold again after a passed lab test');

-- Passing a batch you bought
insert into public.admin_roles (user_id, role) values (tests.person('sourcing'), 'quality');
select tests.new_batch('bought by staff', 'Oil', 30, null);
select tests.new_batch('bought by owner', 'Oil', 30, null, 0, 'owner');
create function tests.pass(batch_name text, why text) returns void language sql as $$
  insert into public.quality_checks (kind, product_id, batch_id, smell_ok, moisture_ok, dirt_ok, colour_ok, weight_ok, result, reason)
  values ('batch', tests.id('Oil'), tests.id(batch_name), true, true, true, true, true, 'passed', why)
$$;
select tests.sign_in('sourcing');
select throws_like($$select tests.pass('bought by staff', 'I checked it')$$, '%cannot pass a batch that you bought%', 'staff cannot pass a batch they bought');
select tests.sign_out();
select tests.sign_in('owner');
select throws_like($$select tests.pass('bought by owner', null)$$, '%Enter a reason%', 'the owner needs a reason to pass their own batch');
select throws_like($$select tests.pass('bought by owner', '  ')$$, '%Enter a reason%', 'blank spaces are not a reason');
select lives_ok($$select tests.pass('bought by owner', 'I am working alone')$$, 'the owner can pass their own batch with a reason');
select is((select changes ->> 'reason' from public.activity_history where table_name = 'quality_checks' and user_id = tests.person('owner')),
  'I am working alone', 'the reason stays in the history');
select tests.sign_out();
select is((select status from public.batches where id = tests.id('bought by owner')), 'passed', 'and the batch is passed');

-- After a check
select throws_like($$update public.batches set expires_on = expires_on + 1 where id = tests.id('bought by owner')$$, '%cannot be later%', 'an expiry date cannot be made later');
select lives_ok($$update public.batches set expires_on = expires_on - 1 where id = tests.id('bought by owner')$$, 'an expiry date can be made earlier');
select throws_like($$update public.batches set received_g = 99999 where id = tests.id('bought by owner')$$, '%cannot change%', 'the received weight cannot change');

-- Packs and kilos: 10 kg received, 500 g packs
select tests.new_batch('kilos', 'Oil', 30, 'passed', 18);
select is((select packed_g::int from public.batches where id = tests.id('kilos')), 9000, '18 packs of 500 g is 9 kg packed');
select lives_ok($$update public.batches set wasted_g = 1000 where id = tests.id('kilos')$$, 'the last 1 kg can be recorded as wasted');
select throws_ok($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs) values (tests.id('kilos'), tests.id('oil pack'), 'packed', 1)$$,
  '23514', null, 'cannot pack more than was received');
select throws_ok($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs, reason) values (tests.id('kilos'), tests.id('oil pack'), 'wasted', 19, 'x')$$,
  '23514', null, 'stock cannot go below zero');
select throws_ok($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs) values (tests.id('kilos'), tests.id('oil pack'), 'wasted', 1)$$,
  '23514', null, 'wastage needs a reason');
select throws_like($$insert into public.stock_movements (batch_id, pack_size_id, kind, packs) values (tests.id('kilos'), tests.id('sweet pack'), 'packed', 1)$$,
  '%different product%', 'a batch of oil cannot become packs of sweets');

select * from finish();
rollback;
