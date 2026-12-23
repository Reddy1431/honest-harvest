-- Holding stock, confirming orders and handling payments.
-- The functions in "public" can be called only by our server (see the "access" migration).

-- Gives HH/26-27/00001. The Indian financial year starts in April.
-- If the order fails, the number is given back, so there are no gaps.
create function private.next_invoice_no(on_date date default private.today()) returns text
language plpgsql security definer set search_path = '' as $$
declare
  start_year int := extract(year from on_date - interval '3 months');
  year_label text := to_char(start_year % 100, 'FM00') || '-' || to_char((start_year + 1) % 100, 'FM00');
  n int;
begin
  insert into private.invoice_counters as c (year, last_no) values (year_label, 1)
  on conflict (year) do update set last_no = c.last_no + 1
  returning last_no into n;
  return 'HH/' || year_label || '/' || lpad(n::text, greatest(5, length(n::text)), '0');
end $$;

-- Takes packs for one order item, earliest expiry first. Error PT409 means out of stock.
create function private.allocate_item(item_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  item public.order_items;
  stock record;
  needed int;
  taken int;
begin
  select * into strict item from public.order_items where id = item_id;
  needed := item.quantity;
  for stock in
    select s.batch_id, s.available from public.pack_stock s join public.batches b on b.id = s.batch_id
    where s.pack_size_id = item.pack_size_id and s.available > 0 and private.sellable(b)
    order by b.expires_on, b.id for update of s
  loop
    taken := least(needed, stock.available);
    insert into public.stock_movements (batch_id, pack_size_id, kind, packs, order_id)
    values (stock.batch_id, item.pack_size_id, 'held', taken, item.order_id);
    insert into public.order_item_batches (order_item_id, batch_id, packs) values (item.id, stock.batch_id, taken);
    needed := needed - taken;
    exit when needed = 0;
  end loop;
  if needed > 0 then
    raise exception '% (%) is out of stock', item.product_name, item.pack_label using errcode = 'PT409';
  end if;
end $$;

create function private.release_order(p_order_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.stock_movements (batch_id, pack_size_id, kind, packs, order_id)
  select ib.batch_id, i.pack_size_id, 'released', ib.packs, i.order_id
  from public.order_items i join public.order_item_batches ib on ib.order_item_id = i.id
  where i.order_id = p_order_id order by i.pack_size_id, ib.batch_id;
  delete from public.order_item_batches where order_item_id in (select id from public.order_items where order_id = p_order_id);
end $$;

-- Holds stock for an order. Safe to call twice.
-- If a held batch has since been stopped or has expired, it is swapped for another.
create function public.hold_stock(p_order_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare
  item_id bigint;
  held int;
  still_sellable boolean;
begin
  perform 1 from public.orders where id = p_order_id and status = 'awaiting_payment' for update;
  if not found then raise exception 'This order is not waiting for payment'; end if;

  select count(*), bool_and(private.sellable(b)) into held, still_sellable
  from public.order_items i join public.order_item_batches ib on ib.order_item_id = i.id
  join public.batches b on b.id = ib.batch_id where i.order_id = p_order_id;
  if held > 0 and still_sellable then return; end if;
  if held > 0 then perform private.release_order(p_order_id); end if;

  for item_id in -- always in the same sequence, so two orders cannot block each other
    select i.id from public.order_items i
    join public.pack_sizes s on s.id = i.pack_size_id join public.products p on p.id = s.product_id
    where i.order_id = p_order_id and not p.made_to_order order by i.pack_size_id
  loop
    perform private.allocate_item(item_id);
  end loop;
end $$;

-- Confirms an order and returns its invoice number. Safe to call twice.
create function public.confirm_order(p_order_id bigint) returns text
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
begin
  select * into strict o from public.orders where id = p_order_id for update;
  if o.invoice_no is not null then return o.invoice_no; end if;
  if not exists (select 1 from public.order_items where order_id = o.id) then
    raise exception 'This order is empty';
  end if;
  if o.payment_method = 'razorpay' and not exists (
    select 1 from public.payments where order_id = o.id and status = 'paid'
  ) then
    raise exception 'This order has not been paid';
  end if;

  perform public.hold_stock(o.id);
  insert into public.stock_movements (batch_id, pack_size_id, kind, packs, order_id)
  select ib.batch_id, i.pack_size_id, 'sold', ib.packs, o.id
  from public.order_items i join public.order_item_batches ib on ib.order_item_id = i.id
  where i.order_id = o.id order by i.pack_size_id, ib.batch_id;

  update public.orders set status = 'confirmed', invoice_no = private.next_invoice_no(), invoiced_on = private.today()
  where id = o.id returning * into o;
  return o.invoice_no;
end $$;

-- Records a Razorpay payment after our server has verified its signature.
-- Returns 'paid' (order confirmed) or 'refund_due' (a refund request was created). Safe to call twice.
create function public.confirm_payment(p_razorpay_order_id text, p_razorpay_payment_id text, p_amount_paise bigint)
returns text language plpgsql security definer set search_path = '' as $$
declare
  pay public.payments;
  o public.orders;
  problem text;
begin
  select * into strict pay from public.payments where razorpay_order_id = p_razorpay_order_id;
  select * into strict o from public.orders where id = pay.order_id for update;
  select * into strict pay from public.payments where id = pay.id for update; -- read again after waiting for the lock

  if pay.status in ('paid', 'refund_due') then
    if pay.razorpay_payment_id = p_razorpay_payment_id then return pay.status; end if;
    raise exception 'Razorpay order % already has a different payment', p_razorpay_order_id;
  end if;

  if p_amount_paise <> o.total_paise then
    problem := 'The amount paid does not match the order';
  elsif exists (select 1 from public.payments where order_id = o.id and status = 'paid') then
    problem := 'The order was already paid';
  elsif o.status not in ('awaiting_payment', 'expired') then
    problem := 'The order was ' || o.status || ' when the payment arrived';
  else
    begin -- if the stock is gone, everything in this block is undone
      update public.orders set status = 'awaiting_payment' where id = o.id;
      update public.payments set status = 'paid', razorpay_payment_id = p_razorpay_payment_id, paid_at = now(),
        amount_paise = p_amount_paise where id = pay.id;
      perform public.confirm_order(o.id);
      return 'paid';
    exception when sqlstate 'PT409' then
      problem := 'The payment arrived late and the stock was gone';
    end;
  end if;

  update public.payments set status = 'refund_due', razorpay_payment_id = p_razorpay_payment_id, paid_at = now(),
    amount_paise = p_amount_paise where id = pay.id;
  insert into public.refunds (payment_id, amount_paise, reason) values (pay.id, p_amount_paise, problem);
  return 'refund_due';
end $$;

-- Made-to-order sweets get their batch after the order is confirmed.
create function public.allocate_made_to_order(p_order_item_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform 1 from public.orders o join public.order_items i on i.order_id = o.id
  join public.pack_sizes s on s.id = i.pack_size_id join public.products p on p.id = s.product_id
  where i.id = p_order_item_id and o.status = 'confirmed' and p.made_to_order
    and not exists (select 1 from public.order_item_batches where order_item_id = i.id)
  for update of o, i;
  if not found then
    raise exception 'This item is not waiting for a made-to-order batch';
  end if;
  perform private.allocate_item(p_order_item_id);
  insert into public.stock_movements (batch_id, pack_size_id, kind, packs, order_id)
  select ib.batch_id, i.pack_size_id, 'sold', ib.packs, i.order_id
  from public.order_items i join public.order_item_batches ib on ib.order_item_id = i.id where i.id = p_order_item_id;
end $$;

-- Source, dates and test date for the product page. Never shows costs, phone numbers or unapproved names.
create function private.product_sources(p_product_id bigint)
returns table (batch_no text, made_on date, expires_on date, place text, supplier_name text, tested_on date)
language sql stable security definer set search_path = '' as $$
  select b.batch_no, b.made_on, b.expires_on, concat_ws(', ', s.village, s.mandal, s.district, s.state),
    case when s.show_name then s.name end,
    (select max((q.created_at at time zone 'Asia/Kolkata')::date) from public.quality_checks q
      where q.batch_id = b.id and q.result = 'passed')
  from public.batches b
  join public.products pr on pr.id = b.product_id and pr.status = 'live'
  join public.purchases p on p.id = b.purchase_id
  join public.suppliers s on s.id = p.supplier_id
  where b.product_id = p_product_id and private.sellable(b)
    and exists (select 1 from public.pack_stock ps where ps.batch_id = b.id and ps.available > 0)
  order by b.expires_on, b.id
$$;
create function public.product_sources(p_product_id bigint)
returns table (batch_no text, made_on date, expires_on date, place text, supplier_name text, tested_on date)
language sql stable set search_path = '' as $$ select * from private.product_sources(p_product_id) $$;

-- Releases stock when payment was not completed in 15 minutes. Orders being paid right now are skipped.
create function private.release_expired_holds() returns void
language plpgsql security definer set search_path = '' as $$
declare
  expired_id bigint;
begin
  for expired_id in
    select id from public.orders where status = 'awaiting_payment' and hold_expires_at <= now()
    order by id for update skip locked
  loop
    perform private.release_order(expired_id);
    update public.orders set status = 'expired' where id = expired_id;
  end loop;
end $$;

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
select cron.schedule('release-expired-holds', '* * * * *', 'select private.release_expired_holds()');
-- The job above writes one log row a minute. Keep three days so the log does not fill the free database.
select cron.schedule('clean-job-log', '15 20 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '3 days'$$);
