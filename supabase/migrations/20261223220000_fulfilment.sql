-- Phase 5: packing, courier, cancelling, problems, refunds, stopped batches and reports.

-- Tables -------------------------------------------------------------------------

alter table public.stock_movements drop constraint stock_movements_kind_check, add constraint stock_movements_kind_check check (kind in (
  'packed', 'held', 'released', 'sold', 'wasted', 'corrected', 'returned', 'return_passed', 'return_failed', 'taken_back')); -- taken_back: sold, but it never left our centre

alter table public.shipments
  drop constraint shipments_status_check,
  add constraint shipments_status_check check (status in ('preparing', 'dispatched', 'delivered', 'refused', 'returned', 'lost', 'cancelled')),
  add column request_id uuid unique,
  add column length_cm int not null default 20 check (length_cm between 1 and 200),
  add column breadth_cm int not null default 20 check (breadth_cm between 1 and 200),
  add column height_cm int not null default 15 check (height_cm between 1 and 200),
  add column courier_order_id bigint,    -- numbers that Shiprocket gives
  add column courier_shipment_id bigint,
  add column rate_paise bigint check (rate_paise >= 0), -- what the courier costs us
  add column last_update text,
  add column last_update_at timestamptz,
  add column dispatched_at timestamptz,
  add column delivered_at timestamptz,
  add column email_sent_at timestamptz;

alter table public.refunds
  add column attempt int not null default 0,
  add column note text,
  add column sent_at timestamptz;
create unique index one_open_complaint_per_item on public.complaints (order_item_id) where status = 'open';

alter table public.shop_settings
  add column pickup_name text not null default 'Primary', -- the name of our address in Shiprocket
  add column pickup_pincode text check (pickup_pincode ~ '^[1-9][0-9]{5}$');

-- Stock that was sold but never left ------------------------------------------------

create or replace function private.apply_stock_movement() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  b public.batches;
  size public.pack_sizes;
  available_change int := case
    when new.kind in ('packed', 'released', 'corrected', 'return_passed', 'taken_back') then new.packs
    when new.kind in ('held', 'wasted') then -new.packs
    else 0 end;
  held_change int := case new.kind when 'held' then new.packs when 'released' then -new.packs when 'sold' then -new.packs else 0 end;
  returned_change int := case new.kind when 'returned' then new.packs when 'return_passed' then -new.packs when 'return_failed' then -new.packs else 0 end;
begin
  select * into strict b from public.batches where id = new.batch_id;
  select * into strict size from public.pack_sizes where id = new.pack_size_id;
  if size.product_id <> b.product_id then
    raise exception 'This pack size belongs to a different product';
  end if;
  if new.kind in ('packed', 'held', 'return_passed') and not private.sellable(b) then
    raise exception 'Batch % has not passed its quality check, was stopped, or has expired', b.batch_no;
  end if;

  insert into public.pack_stock (batch_id, pack_size_id) values (new.batch_id, new.pack_size_id) on conflict do nothing;
  update public.pack_stock set
    available = available + available_change,
    held = held + held_change,
    awaiting_check = awaiting_check + returned_change
  where batch_id = new.batch_id and pack_size_id = new.pack_size_id;

  if new.kind = 'packed' then
    update public.batches set packed_g = packed_g + new.packs::bigint * size.net_weight_g where id = new.batch_id;
  end if;
  return new;
end $$;

-- Puts the packs of an order, or of one item, back on the shelf.
create function private.take_back(p_order_id bigint, p_item_id bigint, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.stock_movements (batch_id, pack_size_id, kind, packs, order_id, reason)
  select ib.batch_id, i.pack_size_id, 'taken_back', ib.packs, i.order_id, p_reason
  from public.order_items i join public.order_item_batches ib on ib.order_item_id = i.id
  where i.order_id = p_order_id and (p_item_id is null or i.id = p_item_id) order by i.pack_size_id, ib.batch_id;
  delete from public.order_item_batches where order_item_id in (
    select id from public.order_items where order_id = p_order_id and (p_item_id is null or id = p_item_id));
end $$;

-- Money of an order ------------------------------------------------------------------

-- What the customer paid for some items: the price minus their share of the discount.
create function private.paid_for(o public.orders, p_items_paise numeric) returns bigint
language sql immutable set search_path = '' as $$
  select case when o.items_paise = 0 then 0 else round(p_items_paise * (o.items_paise - o.discount_paise) / o.items_paise)::bigint end
$$;

-- Asks the owner to refund. Never more than what is left of the payment, and nothing if no money was received.
create function private.request_refund(p_order_id bigint, p_amount_paise bigint, p_reason text, p_complaint_id bigint default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  pay public.payments;
  amount bigint;
begin
  select * into pay from public.payments where order_id = p_order_id and status = 'paid' for update;
  if pay.id is null then return; end if;
  select least(p_amount_paise, pay.amount_paise - coalesce(sum(amount_paise), 0)) into amount
  from public.refunds where payment_id = pay.id and status not in ('failed', 'declined');
  if amount > 0 then
    insert into public.refunds (payment_id, complaint_id, amount_paise, reason) values (pay.id, p_complaint_id, amount, p_reason);
  end if;
end $$;

-- Parcels ----------------------------------------------------------------------------

create or replace function private.check_shipment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'preparing' then raise exception 'A new parcel starts as preparing'; end if;
    return new;
  end if;
  if new.status = old.status then return new; end if;
  if old.status || ' > ' || new.status not in (
    'preparing > dispatched', 'preparing > cancelled', 'dispatched > delivered', 'dispatched > refused', 'dispatched > returned',
    'dispatched > lost', 'refused > returned', 'refused > lost'
  ) then
    raise exception 'A parcel cannot go from % to %', old.status, new.status;
  end if;

  if new.status = 'dispatched' then
    perform 1 from public.orders where id = new.order_id and status in ('confirmed', 'shipped') for update;
    if not found then raise exception 'This order is not confirmed'; end if;
    if not exists (select 1 from public.order_items where shipment_id = new.id) or exists (
      select 1 from public.order_items i where i.shipment_id = new.id and i.quantity <> (
        select coalesce(sum(ib.packs), 0) from public.order_item_batches ib
        join public.batches b on b.id = ib.batch_id
        where ib.order_item_id = i.id and private.sellable(b)
      )
    ) then
      raise exception 'Every pack in this parcel must come from a passed, unexpired batch';
    end if;
    new.dispatched_at := now();
  elsif new.status = 'delivered' then
    new.delivered_at := now();
  elsif new.status = 'returned' then -- kept apart until someone checks the packs
    insert into public.stock_movements (batch_id, pack_size_id, kind, packs, order_id, reason)
    select ib.batch_id, i.pack_size_id, 'returned', ib.packs, i.order_id, new.return_reason
    from public.order_items i join public.order_item_batches ib on ib.order_item_id = i.id
    where i.shipment_id = new.id;
  end if;
  return new;
end $$;

-- The order follows its parcels.
create function private.follow_parcel() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  items bigint;
  is_open boolean;
  any_delivered boolean;
begin
  select * into strict o from public.orders where id = new.order_id for update;
  if new.status = 'cancelled' then
    update public.order_items set shipment_id = null where shipment_id = new.id;
    return null;
  elsif new.status = 'dispatched' then
    update public.orders set status = 'shipped' where id = o.id and status = 'confirmed';
    return null;
  elsif new.status in ('refused', 'returned') then
    if o.payment_method = 'cod' and (select count(*) from public.shipments s join public.orders x on x.id = s.order_id
      where x.customer_id = o.customer_id and x.payment_method = 'cod' and s.status in ('refused', 'returned')) >= 2 then
      update public.customers set cod_blocked = true where id = o.customer_id; -- the courier is paid both ways
    end if;
    if new.status = 'refused' then return null; end if; -- still on its way back
  end if;

  if new.status in ('returned', 'lost') then
    select coalesce(sum(line_paise), 0) into items from public.order_items where shipment_id = new.id;
    perform private.request_refund(o.id, case when items = o.items_paise then o.total_paise else private.paid_for(o, items) end,
      case new.status when 'lost' then 'The courier lost the parcel' else 'The parcel came back' || coalesce(': ' || new.return_reason, '') end);
  end if;
  select bool_or(s.id is null or s.status in ('preparing', 'dispatched', 'refused')), bool_or(s.status = 'delivered') into is_open, any_delivered
  from public.order_items i left join public.shipments s on s.id = i.shipment_id where i.order_id = o.id;
  if is_open then return null; end if;
  update public.orders set status = case when any_delivered then 'delivered' else 'cancelled' end where id = o.id;
  update public.payments set status = case when any_delivered then 'paid' else 'failed' end, paid_at = case when any_delivered then now() end
  where order_id = o.id and method = 'cod' and status = 'created';
  return null;
end $$;
create trigger follow_parcel after update of status on public.shipments for each row
  when (new.status <> old.status) execute function private.follow_parcel();

-- Packing ------------------------------------------------------------------------------

-- Gives an item its batches: made-to-order food after it was made, or another batch when the first one was stopped.
create function private.choose_batches(p_item_id bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare item public.order_items;
begin
  if not private.has_role('packing', 'quality') then raise exception 'Your role does not allow this' using errcode = '42501'; end if;
  select i.* into item from public.order_items i where i.id = p_item_id;
  perform 1 from public.orders where id = item.order_id and status in ('confirmed', 'shipped') for update;
  if not found or exists (select 1 from public.shipments where id = item.shipment_id and status <> 'preparing') then
    raise exception 'This item is not waiting to be packed';
  end if;
  perform private.take_back(item.order_id, item.id, 'Another batch is used');
  perform private.allocate_item(item.id);
  insert into public.stock_movements (batch_id, pack_size_id, kind, packs, order_id)
  select batch_id, item.pack_size_id, 'sold', packs, item.order_id from public.order_item_batches where order_item_id = item.id;
end $$;
create function public.choose_batches(p_item_id bigint) returns void
language sql set search_path = '' as $$ select private.choose_batches(p_item_id) $$;

drop function public.allocate_made_to_order(bigint); -- the function above does this too

create function private.start_parcel(p_order_id bigint, p_item_ids bigint[], p_weight_g int, p_length int, p_breadth int, p_height int, p_request_id uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  parcel bigint;
  problem text;
begin
  if not private.has_role('packing') then raise exception 'Your role does not allow this' using errcode = '42501'; end if;
  select * into o from public.orders where id = p_order_id for update;
  select id into parcel from public.shipments where request_id = p_request_id;
  if parcel is not null then return parcel; end if;
  if o.id is null or o.status not in ('confirmed', 'shipped') then raise exception 'This order is not waiting to be packed'; end if;
  if (select count(*) from public.order_items where order_id = o.id and id = any (p_item_ids) and shipment_id is null) <> cardinality(p_item_ids) or cardinality(p_item_ids) = 0 then
    raise exception 'Choose items that are not in another parcel';
  end if;
  if o.payment_method = 'cod' and exists (select 1 from public.order_items where order_id = o.id and id <> all (p_item_ids)) then
    raise exception 'A cash on delivery order goes in one parcel, because the cash is collected once';
  end if;
  select min(i.product_name) into problem from public.order_items i where i.id = any (p_item_ids) and i.quantity <> (
    select coalesce(sum(ib.packs), 0) from public.order_item_batches ib join public.batches b on b.id = ib.batch_id where ib.order_item_id = i.id and private.sellable(b));
  if problem is not null then raise exception '% has no good batch yet. Choose a batch first', problem; end if;
  insert into public.shipments (order_id, packed_weight_g, length_cm, breadth_cm, height_cm, expected_on, request_id)
  values (o.id, p_weight_g, p_length, p_breadth, p_height, o.expected_on, p_request_id) returning id into parcel;
  update public.order_items set shipment_id = parcel where id = any (p_item_ids);
  return parcel;
end $$;
create function public.start_parcel(p_order_id bigint, p_item_ids bigint[], p_weight_g int, p_length int, p_breadth int, p_height int, p_request_id uuid) returns bigint
language sql set search_path = '' as $$ select private.start_parcel(p_order_id, p_item_ids, p_weight_g, p_length, p_breadth, p_height, p_request_id) $$;

-- Everything the courier needs. Our server asks this with the staff member's own login, so the role is checked here.
create function private.parcel_to_book(p_parcel_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_role('packing') then raise exception 'Your role does not allow this' using errcode = '42501'; end if;
  return (select jsonb_build_object('id', s.id, 'status', s.status, 'weight_g', s.packed_weight_g, 'length', s.length_cm, 'breadth', s.breadth_cm, 'height', s.height_cm,
      'courier_order_id', s.courier_order_id, 'courier_shipment_id', s.courier_shipment_id, 'tracking_no', s.tracking_no, 'label_file', s.label_file,
      'order_no', o.order_no, 'ordered_on', to_char(o.created_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), 'cod', o.payment_method = 'cod', 'name', o.ship_name, 'phone', o.ship_phone,
      'line1', o.ship_line1, 'line2', o.ship_line2, 'city', o.ship_city, 'state', o.ship_state, 'pincode', o.ship_pincode, 'email', coalesce(c.email, t.support_email),
      'value_paise', case when i.items_paise = o.items_paise then o.total_paise else private.paid_for(o, i.items_paise) end, 'items', i.items,
      'pickup_name', t.pickup_name, 'pickup_pincode', t.pickup_pincode)
    from public.shipments s join public.orders o on o.id = s.order_id join public.customers c on c.id = o.customer_id cross join public.shop_settings t
    cross join lateral (select sum(x.line_paise) as items_paise, jsonb_agg(jsonb_build_object('name', x.product_name || ', ' || x.pack_label, 'sku', 'PACK-' || x.pack_size_id,
      'units', x.quantity, 'price_paise', x.unit_price_paise, 'gst', x.gst_percent, 'hsn', x.hsn_code)) as items from public.order_items x where x.shipment_id = s.id) i
    where s.id = p_parcel_id);
end $$;
create function public.parcel_to_book(p_parcel_id bigint) returns jsonb
language sql stable set search_path = '' as $$ select private.parcel_to_book(p_parcel_id) $$;

-- Courier messages ------------------------------------------------------------------------

-- The numbers are Shiprocket's shipment statuses. An unknown number only changes the text that the customer reads.
create function public.courier_event(p_event_id text, p_awb text, p_status_id int, p_text text, p_event jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.shipments;
  target text := case
    when p_status_id in (6, 17, 18, 22, 38, 39, 42, 48, 51) then 'dispatched'
    when p_status_id in (7, 26) then 'delivered'
    when p_status_id in (9, 14, 40, 41, 46, 74, 78) then 'refused'
    when p_status_id in (10, 91) then 'returned'
    when p_status_id in (12, 24, 25, 44, 93) then 'lost' end;
  result text := 'noted';
begin
  insert into public.webhook_events (source, event_id, payload, processed_at) values ('shiprocket', p_event_id, p_event, now()) on conflict (source, event_id) do nothing;
  if not found then return jsonb_build_object('result', 'repeat'); end if;
  select * into s from public.shipments where tracking_no = p_awb for update;
  if s.id is null then return jsonb_build_object('result', 'unknown parcel'); end if;
  update public.shipments set last_update = p_text, last_update_at = now() where id = s.id;
  begin
    if target is not null and s.status = 'preparing' then
      update public.shipments set status = 'dispatched' where id = s.id returning * into s;
      result := 'dispatched';
    end if;
    if s.status || ' > ' || target in ('dispatched > delivered', 'dispatched > refused', 'dispatched > returned', 'dispatched > lost', 'refused > returned', 'refused > lost') then
      update public.shipments set status = target, return_reason = case when target in ('refused', 'returned') then coalesce(return_reason, p_text) end where id = s.id;
      result := target;
    end if;
  exception when raise_exception then -- for example a batch that was stopped after the parcel left
    update public.shipments set last_update = p_text || '. Check this parcel: ' || sqlerrm where id = s.id;
    result := 'problem';
  end;
  return jsonb_build_object('result', result, 'parcel_id', s.id);
end $$;

-- Gives the details for the "on its way" email once.
create function public.take_parcel_email(p_parcel_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare s public.shipments;
begin
  update public.shipments set email_sent_at = now() where id = p_parcel_id and status = 'dispatched' and email_sent_at is null returning * into s;
  if s.id is null then return null; end if;
  return (select jsonb_build_object('order_no', o.order_no, 'name', o.ship_name, 'email', c.email, 'courier', s.courier, 'tracking_no', s.tracking_no, 'can_track', s.courier_order_id is not null,
      'items', (select jsonb_agg(product_name || ', ' || pack_label || ' × ' || quantity order by id) from public.order_items where shipment_id = s.id),
      'cod_paise', case when o.payment_method = 'cod' then o.total_paise end, 'support_email', t.support_email)
    from public.orders o join public.customers c on c.id = o.customer_id cross join public.shop_settings t where o.id = s.order_id);
end $$;

-- Cancelling --------------------------------------------------------------------------------

-- Everything goes back in one step: packs, coupon, parcel and a refund request. Returns the parcels that our server must also cancel at the courier.
create function private.cancel_order(p_order_id bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  o public.orders;
  booked jsonb;
begin
  perform 1 from public.shipments where order_id = p_order_id order by id for update; -- waits if the parcel is being handed over right now
  select * into o from public.orders where id = p_order_id for update;
  if o.id is null then raise exception 'This order was not found'; end if;
  if o.status = 'cancelled' then return '[]'; end if;
  if o.status <> 'confirmed' then
    raise exception '%', case when o.status in ('shipped', 'delivered') then 'The parcel has already left us, so the order cannot be cancelled' else 'This order is not confirmed' end;
  end if;
  select coalesce(jsonb_agg(courier_order_id), '[]') into booked from public.shipments where order_id = o.id and status = 'preparing' and courier_order_id is not null;
  update public.shipments set status = 'cancelled' where order_id = o.id and status = 'preparing';
  perform private.take_back(o.id, null, p_reason);
  update public.orders set status = 'cancelled' where id = o.id;
  update public.payments set status = 'failed' where order_id = o.id and method = 'cod' and status = 'created';
  perform private.request_refund(o.id, o.total_paise, p_reason);
  return booked;
end $$;

-- For our server, after it has checked who the customer is.
create function public.cancel_my_order(p_user_id uuid, p_order_no text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare found_id bigint;
begin
  select o.id into found_id from public.orders o join public.customers c on c.id = o.customer_id where o.order_no = p_order_no and c.user_id = p_user_id;
  if found_id is null then raise exception 'This order was not found'; end if;
  return private.cancel_order(found_id, 'The customer cancelled the order');
end $$;
create function private.staff_cancel_order(p_order_id bigint, p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('packing') then raise exception 'Your role does not allow this' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Enter a reason'; end if;
  return private.cancel_order(p_order_id, trim(p_reason));
end $$;
create function public.staff_cancel_order(p_order_id bigint, p_reason text) returns jsonb
language sql set search_path = '' as $$ select private.staff_cancel_order(p_order_id, p_reason) $$;

create function private.block_cod(p_customer_id bigint, p_blocked boolean) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('packing') then raise exception 'Your role does not allow this' using errcode = '42501'; end if;
  update public.customers set cod_blocked = p_blocked where id = p_customer_id;
end $$;
create function public.block_cod(p_customer_id bigint, p_blocked boolean) returns void
language sql set search_path = '' as $$ select private.block_cod(p_customer_id, p_blocked) $$;

-- Problems with food ------------------------------------------------------------------------

create function private.check_complaint() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  delivered timestamptz;
  days int := (select complaint_days from public.shop_settings);
begin
  if new.batch_id is null then
    select min(batch_id) into new.batch_id from public.order_item_batches where order_item_id = new.order_item_id having count(*) = 1;
  end if;
  if private.has_role('quality') then return new; end if;
  select s.delivered_at into delivered from public.order_items i join public.orders o on o.id = i.order_id and o.customer_id = private.my_customer_id()
  join public.shipments s on s.id = i.shipment_id and s.status in ('dispatched', 'delivered') where i.id = new.order_item_id;
  if not found then raise exception 'You can report a problem after the food was sent'; end if;
  if new.problem <> 'illness' and delivered < now() - days * interval '1 day' then raise exception 'A problem must be reported within % days of delivery. Call us if you need help', days; end if;
  if new.problem not in ('missing', 'illness') and cardinality(new.photos) = 0 then raise exception 'Add a photo of the food and its batch label'; end if;
  if cardinality(new.photos) > 4 or exists (select 1 from unnest(new.photos) p where split_part(p, '/', 1) <> auth.uid()::text) then raise exception 'These photos cannot be used'; end if;
  return new;
end $$;
create trigger check_complaint before insert on public.complaints for each row execute function private.check_complaint();

create function private.settle_complaint() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  item public.order_items;
  o public.orders;
begin
  if old.status <> 'open' then raise exception 'This problem was already decided'; end if;
  if new.status = 'approved' then
    select * into strict item from public.order_items where id = new.order_item_id;
    select * into strict o from public.orders where id = item.order_id;
    perform private.request_refund(o.id, private.paid_for(o, item.line_paise), 'Problem with ' || item.product_name || ': ' || new.decision_reason, new.id);
  end if;
  return null;
end $$;
create trigger settle_complaint after update of status on public.complaints for each row
  when (new.status <> old.status) execute function private.settle_complaint();

-- Photos of problems: the customer adds and sees their own. Quality sees all.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('problems', 'problems', false, 1000000, array['image/webp', 'image/jpeg']);
create policy "customers add photos of a problem" on storage.objects for insert to authenticated
  with check (bucket_id = 'problems' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "customers see their own photos, quality all" on storage.objects for select to authenticated
  using (bucket_id = 'problems' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select private.has_role('quality'))));

-- Refunds --------------------------------------------------------------------------------------

-- The owner approves. The key makes sure that Razorpay sends the money once, even if our server asks twice.
create function private.begin_refund(p_refund_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  r public.refunds;
  pay public.payments;
begin
  if not private.has_role('owner') then raise exception 'Your role does not allow this' using errcode = '42501'; end if;
  select * into strict r from public.refunds where id = p_refund_id for update;
  select * into strict pay from public.payments where id = r.payment_id;
  if r.status in ('sent', 'declined') then raise exception 'This refund was already %', r.status; end if;
  if r.reference is not null and r.status = 'approved' then raise exception 'This refund is already on its way'; end if;
  if pay.razorpay_payment_id is null then raise exception 'This order was paid in cash. Send the money by UPI or bank, then record it here'; end if;
  if r.status in ('requested', 'failed') then
    update public.refunds set status = 'approved', attempt = attempt + 1, reference = null where id = r.id returning * into r;
  end if;
  return jsonb_build_object('id', r.id, 'razorpay_payment_id', pay.razorpay_payment_id, 'amount', r.amount_paise, 'key', 'honest-harvest-refund-' || r.id || '-' || r.attempt);
end $$;
create function public.begin_refund(p_refund_id bigint) returns jsonb
language sql set search_path = '' as $$ select private.begin_refund(p_refund_id) $$;

create function public.save_refund(p_refund_id bigint, p_reference text, p_result text) returns text
language plpgsql security definer set search_path = '' as $$
begin
  update public.refunds set reference = coalesce(p_reference, reference), status = case p_result when 'processed' then 'sent' when 'failed' then 'failed' else status end,
    paid_by_method = case p_result when 'processed' then 'original' else paid_by_method end
  where id = p_refund_id and status = 'approved';
  return (select status from public.refunds where id = p_refund_id);
end $$;

create function private.date_refund() returns trigger
language plpgsql set search_path = '' as $$ begin new.sent_at := now(); return new; end $$;
create trigger date_refund before update of status on public.refunds for each row
  when (new.status = 'sent' and old.status <> 'sent') execute function private.date_refund();

create or replace function public.razorpay_event(p_event_id text, p_event jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  kind text := p_event ->> 'event';
  pay jsonb := p_event #> '{payload,payment,entity}';
  back jsonb := p_event #> '{payload,refund,entity}';
  result text := 'ignored';
begin
  insert into public.webhook_events (source, event_id, payload) values ('razorpay', p_event_id, p_event) on conflict (source, event_id) do nothing;
  if not found then return jsonb_build_object('result', 'repeat'); end if;

  if kind in ('payment.captured', 'order.paid') and pay ->> 'currency' = 'INR' then
    if exists (select 1 from public.payments where razorpay_order_id = pay ->> 'order_id') then
      result := public.confirm_payment(pay ->> 'order_id', pay ->> 'id', (pay ->> 'amount')::bigint);
    else
      result := 'unknown order';
    end if;
  elsif kind in ('refund.processed', 'refund.failed') then -- our own number is in the notes, in case this message is faster than Razorpay's first answer
    result := coalesce(public.save_refund(coalesce(
      (select id from public.refunds where reference = back ->> 'id'),
      (select id from public.refunds where id::text = back #>> '{notes,refund_id}' and reference is null)
    ), back ->> 'id', split_part(kind, '.', 2)), 'unknown refund');
  end if;
  update public.webhook_events set processed_at = now() where source = 'razorpay' and event_id = p_event_id;
  return jsonb_build_object('result', result, 'order_id', (select order_id from public.payments where razorpay_order_id = pay ->> 'order_id'));
end $$;

-- Stopped batches ----------------------------------------------------------------------------------

create function private.batch_customers(p_batch_id bigint)
returns table (order_id bigint, order_no text, name text, phone text, email text, product text, packs int, order_status text, ordered_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select o.id, o.order_no, coalesce(o.ship_name, c.name), coalesce(o.ship_phone, c.phone), c.email, i.product_name || ', ' || i.pack_label, ib.packs, o.status, o.created_at
  from public.order_item_batches ib join public.order_items i on i.id = ib.order_item_id join public.orders o on o.id = i.order_id join public.customers c on c.id = o.customer_id
  where ib.batch_id = p_batch_id and o.status not in ('awaiting_payment', 'expired') and private.has_role('quality')
  order by o.status in ('shipped', 'delivered') desc, o.created_at desc
$$;
create function public.batch_customers(p_batch_id bigint)
returns table (order_id bigint, order_no text, name text, phone text, email text, product text, packs int, order_status text, ordered_at timestamptz)
language sql stable set search_path = '' as $$ select * from private.batch_customers(p_batch_id) $$;

-- Reports --------------------------------------------------------------------------------------------

-- Orders count on their invoice date. Income is without GST. Costs come from what we paid for the batch each pack came from.
create function private.report(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare answer jsonb;
begin
  if not private.has_role('owner') then raise exception 'Your role does not allow this' using errcode = '42501'; end if;
  with orders as (
    select * from public.orders where invoiced_on between p_from and p_to and status <> 'cancelled'
  ), items as (
    select i.id, i.quantity, z.product_id, private.paid_for(o, i.line_paise) as paid,
      case when t.gstin is null then private.paid_for(o, i.line_paise) else round(private.paid_for(o, i.line_paise) * 100 / (100 + i.gst_percent)) end as income,
      (select sum(ib.packs::numeric * z.net_weight_g * u.price_paise_per_kg / 1000) from public.order_item_batches ib join public.batches b on b.id = ib.batch_id
        join public.purchases u on u.id = b.purchase_id where ib.order_item_id = i.id) as cost,
      (select coalesce(sum(r.amount_paise), 0) from public.complaints c join public.refunds r on r.complaint_id = c.id and r.status in ('approved', 'sent') where c.order_item_id = i.id) as refunded
    from orders o join public.order_items i on i.order_id = o.id join public.pack_sizes z on z.id = i.pack_size_id cross join public.shop_settings t
  ), lost as (
    select b.product_id, b.wasted_g::numeric as grams, u.price_paise_per_kg from public.batches b join public.purchases u on u.id = b.purchase_id
    where b.wasted_g > 0 and b.received_on between p_from and p_to
    union all
    select b.product_id, m.packs::numeric * z.net_weight_g, u.price_paise_per_kg from public.stock_movements m join public.batches b on b.id = m.batch_id
      join public.purchases u on u.id = b.purchase_id join public.pack_sizes z on z.id = m.pack_size_id
    where m.kind in ('wasted', 'return_failed') and (m.created_at at time zone 'Asia/Kolkata')::date between p_from and p_to
  ), buyers as (
    select customer_id, (select count(*) from public.orders x where x.customer_id = o.customer_id and x.invoiced_on <= p_to and x.status <> 'cancelled') as orders from orders o group by customer_id
  )
  select jsonb_build_object(
    'orders', (select count(*) from orders), 'food_paise', (select coalesce(sum(items_paise - discount_paise), 0) from orders),
    'delivery_paise', (select coalesce(sum(delivery_paise), 0) from orders), 'total_paise', (select coalesce(sum(total_paise), 0) from orders),
    'cancelled', (select count(*) from public.orders where invoiced_on between p_from and p_to and status = 'cancelled'),
    'refunds_paise', (select coalesce(sum(amount_paise), 0) from public.refunds where status = 'sent' and (sent_at at time zone 'Asia/Kolkata')::date between p_from and p_to),
    'courier_paise', (select coalesce(sum(rate_paise), 0) from public.shipments where (dispatched_at at time zone 'Asia/Kolkata')::date between p_from and p_to),
    'customers', (select count(*) from buyers), 'repeat_customers', (select count(*) from buyers where orders > 1),
    'by_day', (select coalesce(jsonb_agg(x order by x.day), '[]') from (select invoiced_on as day, count(*) as orders, sum(total_paise) as total_paise from orders group by 1) x),
    'products', (select coalesce(jsonb_agg(x order by x.profit_paise desc nulls last), '[]') from (
      select p.name, sum(i.quantity) as packs, sum(i.income)::bigint as income_paise, sum(i.cost)::bigint as cost_paise, sum(i.refunded)::bigint as refunds_paise,
        case when bool_or(i.cost is null) then null else (sum(i.income) - sum(i.cost) - sum(i.refunded))::bigint end as profit_paise -- unknown until made-to-order food has its batch
      from items i join public.products p on p.id = i.product_id group by p.id) x),
    'waste', (select coalesce(jsonb_agg(x order by x.cost_paise desc), '[]') from (
      select p.name, sum(l.grams)::bigint as grams, round(sum(l.grams * l.price_paise_per_kg / 1000))::bigint as cost_paise from lost l join public.products p on p.id = l.product_id group by p.id) x)
  ) into answer;
  return answer;
end $$;
create function public.report(p_from date, p_to date) returns jsonb
language sql stable set search_path = '' as $$ select private.report(p_from, p_to) $$;

-- The customer's view of an order --------------------------------------------------------------------------

create or replace function private.order_details(p_order_id bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(o) - 'created_by' - 'customer_id' - 'email_sent_at' - 'request_id' || jsonb_build_object(
    'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'pack', i.pack_size_id, 'name', i.product_name, 'label', i.pack_label, 'quantity', i.quantity, 'hsn_code', i.hsn_code,
        'gst_percent', i.gst_percent, 'unit_price_paise', i.unit_price_paise, 'line_paise', i.line_paise, 'made_to_order', p.made_to_order, 'slug', p.slug, 'parcel', i.shipment_id,
        'batches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'batch_no', b.batch_no, 'expires_on', b.expires_on, 'packs', ib.packs) order by b.expires_on), '[]')
          from public.order_item_batches ib join public.batches b on b.id = ib.batch_id where ib.order_item_id = i.id and o.status not in ('awaiting_payment', 'expired')),
        'complaint', (select jsonb_build_object('status', c.status, 'reason', c.decision_reason) from public.complaints c where c.order_item_id = i.id order by c.id desc limit 1)
      ) order by i.id) from public.order_items i join public.pack_sizes z on z.id = i.pack_size_id join public.products p on p.id = z.product_id where i.order_id = o.id),
    'parcels', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'status', s.status, 'courier', s.courier, 'tracking_no', s.tracking_no, 'can_track', s.courier_order_id is not null, 'expected_on', s.expected_on,
        'last_update', s.last_update, 'last_update_at', s.last_update_at, 'delivered_at', s.delivered_at) order by s.id), '[]')
      from public.shipments s where s.order_id = o.id and s.status not in ('preparing', 'cancelled')),
    'refunds', (select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'amount_paise', r.amount_paise, 'status', r.status, 'sent_at', r.sent_at) order by r.id), '[]')
      from public.refunds r join public.payments y on y.id = r.payment_id where y.order_id = o.id and r.status <> 'declined'),
    'coupon', (select c.code from public.coupon_uses u join public.coupons c on c.id = u.coupon_id where u.order_id = o.id),
    'payment', (select jsonb_build_object('method', y.method, 'status', y.status, 'paid_at', y.paid_at) from public.payments y where y.order_id = o.id
      order by y.status = 'paid' desc, y.id desc limit 1))
  from public.orders o where o.id = p_order_id
$$;

-- Packing prints the invoice for the parcel.
create or replace function private.my_order(p_order_no text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.order_details(id) from public.orders where order_no = p_order_no and (customer_id = private.my_customer_id() or private.has_role('packing'))
$$;

-- Access -----------------------------------------------------------------------------------------------------

revoke all on function private.take_back, private.paid_for, private.request_refund, private.follow_parcel, private.choose_batches, private.start_parcel, private.parcel_to_book,
  private.cancel_order, private.staff_cancel_order, private.block_cod, private.check_complaint, private.settle_complaint, private.begin_refund, private.date_refund,
  private.batch_customers, private.report, public.choose_batches, public.start_parcel, public.parcel_to_book, public.courier_event, public.take_parcel_email,
  public.cancel_my_order, public.staff_cancel_order, public.block_cod, public.begin_refund, public.save_refund, public.batch_customers, public.report
  from public, anon, authenticated, service_role;
grant execute on function private.choose_batches, private.start_parcel, private.parcel_to_book, private.staff_cancel_order, private.block_cod, private.begin_refund,
  private.batch_customers, private.report, public.choose_batches, public.start_parcel, public.parcel_to_book, public.staff_cancel_order, public.block_cod,
  public.begin_refund, public.batch_customers, public.report to authenticated; -- each one checks the role itself
grant execute on function public.courier_event, public.take_parcel_email, public.cancel_my_order, public.save_refund to service_role;

-- Customers can see their parcels, but not what the courier costs us.
revoke select on public.shipments from authenticated;
grant select (id, order_id, status, courier, tracking_no, label_file, packed_weight_g, expected_on, return_reason, created_at, length_cm, breadth_cm, height_cm,
  courier_order_id, courier_shipment_id, last_update, last_update_at, dispatched_at, delivered_at) on public.shipments to authenticated;
