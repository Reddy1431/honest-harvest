-- Photo limits and old payment messages.
begin;
\ir fixtures.psql
select no_plan();

create function tests.photo(who text, file text) returns text language sql as
  $$ select format('insert into storage.objects (bucket_id, name) values (''problems'', %L)', tests.person(who) || '/' || file) $$;
grant execute on function tests.photo to authenticated;

select tests.new_batch('A', 'Oil', 60, 'passed', 20);
select tests.new_order('one', 'alice', 1);
select public.confirm_payment('rzp_one', 'pay_one', 10000);
select tests.sign_in('alice');
select throws_ok(tests.photo('alice', '1.webp'), '42501', null, 'no photos before the food was sent');
select tests.sign_out();
insert into public.shipments (order_id, packed_weight_g) values (tests.id('one'), 600);
update public.order_items set shipment_id = (select max(id) from public.shipments) where order_id = tests.id('one');
update public.shipments set status = 'dispatched' where order_id = tests.id('one');
select tests.sign_in('alice');
select lives_ok(tests.photo('alice', '1.webp'), 'a customer adds a photo after the food was sent');
select throws_ok(tests.photo('bob', '1.webp'), '42501', null, 'but not in the folder of another customer');
insert into storage.objects (bucket_id, name) select 'problems', tests.person('alice') || '/' || n || '.webp' from generate_series(2, 40) n;
select throws_ok(tests.photo('alice', '41.webp'), '42501', null, 'and at most 40 photos');
select tests.sign_out();
select tests.sign_in('bob');
select throws_ok(tests.photo('bob', '1.webp'), '42501', null, 'a customer without an order cannot add photos');
select tests.sign_out();

insert into public.webhook_events (source, event_id, payload, received_at) values
  ('razorpay', 'old', '{"phone": "9000000000"}', now() - interval '91 days'), ('razorpay', 'new', '{"phone": "9000000000"}', now() - interval '89 days');
select private.empty_old_messages();
select is(string_agg(event_id || payload, ' ' order by event_id), 'new{"phone": "9000000000"} old{}', 'old payment messages are emptied after 90 days, and their numbers stay') from public.webhook_events where event_id in ('old', 'new');
select is(public.razorpay_event('old', '{"event": "payment.captured"}') ->> 'result', 'repeat', 'an old message is still recognised');

select * from finish();
rollback;
