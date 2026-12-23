-- Rules that the database enforces, whichever screen or person makes the change.

-- Small helpers --------------------------------------------------------------

create function private.today() returns date
language sql stable set search_path = '' as $$
  select (now() at time zone 'Asia/Kolkata')::date
$$;

create function private.sellable(b public.batches) returns boolean
language sql stable set search_path = '' as $$
  select b.status = 'passed' and b.expires_on > private.today()
$$;

-- True if the signed-in person has one of these roles. The owner always passes.
-- 'aal2' means they completed two-step login.
create function private.has_role(variadic roles text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt() ->> 'aal' = 'aal2', false) and exists (
    select 1 from public.admin_roles
    where user_id = (select auth.uid()) and role = any (roles || 'owner'::text)
  )
$$;

create function private.my_customer_id() returns bigint
language sql stable security definer set search_path = '' as $$
  select id from public.customers where user_id = (select auth.uid())
$$;

-- Activity history -----------------------------------------------------------

create function private.log_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  old_row jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  new_row jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  changes jsonb;
begin
  if tg_op = 'UPDATE' then -- keep only what changed, as [before, after]
    select jsonb_object_agg(n.key, jsonb_build_array(old_row -> n.key, n.value)) into changes
    from jsonb_each(new_row) n where old_row -> n.key is distinct from n.value;
    if changes is null then return null; end if;
  else
    changes := jsonb_strip_nulls(coalesce(new_row, old_row));
  end if;
  insert into public.activity_history (user_id, table_name, row_id, action, changes)
  values (auth.uid(), tg_table_name, (coalesce(new_row, old_row) ->> 'id')::bigint, lower(tg_op), changes);
  return null;
end $$;

create function private.refuse_change() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Records in % are permanent (% refused)', tg_table_name, lower(tg_op);
end $$;

do $$
declare t text;
begin
  foreach t in array array['admin_roles', 'categories', 'products', 'pack_sizes', 'suppliers', 'purchases', 'batches',
    'quality_checks', 'shipments', 'complaints', 'refunds', 'coupons', 'shop_settings'] loop
    execute format('create trigger log_change after insert or update or delete on public.%I
      for each row execute function private.log_change()', t);
  end loop;
  create trigger log_change after update on public.payments for each row execute function private.log_change();
  create trigger log_change after update on public.orders for each row
    when (old.status <> 'awaiting_payment' or new.status <> 'awaiting_payment') execute function private.log_change();

  foreach t in array array['customers', 'purchases', 'batches', 'orders', 'order_items', 'shipments', 'payments',
    'webhook_events', 'complaints', 'refunds', 'coupon_uses', 'pack_stock'] loop
    execute format('create trigger keep_records before delete or truncate on public.%I
      for each statement execute function private.refuse_change()', t);
  end loop;
  foreach t in array array['quality_checks', 'stock_movements', 'activity_history'] loop
    execute format('create trigger keep_records before update or delete or truncate on public.%I
      for each statement execute function private.refuse_change()', t);
  end loop;
end $$;

-- People ---------------------------------------------------------------------

-- Deleting a login erases the personal details. Past orders stay for tax and food tracing.
create function private.erase_customer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.name := null;
  new.phone := null;
  new.email := null;
  new.deleted_at := now();
  delete from public.addresses where customer_id = old.id;
  delete from public.cart_items where customer_id = old.id;
  return new;
end $$;
create trigger erase_customer before update on public.customers for each row
  when (old.user_id is not null and new.user_id is null) execute function private.erase_customer();

-- Buying and quality ---------------------------------------------------------

create function private.check_purchase() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (
    select 1 from public.suppliers where id = new.supplier_id and active and visited_on <= private.today()
  ) then
    raise exception 'Record a visit to this supplier before buying from them';
  end if;
  return new;
end $$;
create trigger check_purchase before insert or update of supplier_id on public.purchases
  for each row execute function private.check_purchase();

create function private.check_product_live() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.is_sample then
    raise exception 'A sample product cannot go on sale';
  elsif new.hsn_code is null or new.gst_percent is null then
    raise exception 'Add the HSN code and GST rate before putting this product on sale';
  elsif not exists (
    select 1 from public.quality_checks where product_id = new.id and kind = 'lab' and result = 'passed'
  ) then
    raise exception 'This product needs a passed lab test before it goes on sale';
  end if;
  return new;
end $$;
create trigger check_product_live before insert or update on public.products for each row
  when (new.status = 'live') execute function private.check_product_live();

create function private.check_batch() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'waiting';
    new.packed_g := 0;
  elsif (new.batch_no, new.purchase_id, new.product_id) is distinct from (old.batch_no, old.purchase_id, old.product_id) then
    raise exception 'The batch number, purchase and product cannot change';
  elsif old.status <> 'waiting' and (
    (new.received_g, new.made_on) is distinct from (old.received_g, old.made_on)
    or (new.expires_on is null and old.expires_on is not null) or new.expires_on > old.expires_on
  ) then
    raise exception 'After a quality check, the weight and making date cannot change and the expiry date cannot be later';
  end if;
  return new;
end $$;
create trigger check_batch before insert or update on public.batches
  for each row execute function private.check_batch();

-- A quality check is the only way to change the status of a batch.
create function private.apply_quality_check() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  b record;
  has_reason boolean := coalesce(trim(new.reason), '') <> '';
begin
  if new.batch_id is null then return new; end if;

  select ba.product_id, ba.status, ba.expires_on, p.supplier_id, p.bought_by into strict b
  from public.batches ba join public.purchases p on p.id = ba.purchase_id
  where ba.id = new.batch_id for update of ba;
  new.product_id := b.product_id;
  new.supplier_id := b.supplier_id;

  if new.result = 'passed' then
    if b.expires_on is null or b.expires_on <= private.today() then
      raise exception 'Enter an expiry date in the future before passing this batch';
    end if;
    if b.status in ('failed', 'stopped') and (new.kind <> 'lab' or not has_reason) then
      raise exception 'A % batch needs a passed lab test and a reason before it can be sold again', b.status;
    end if;
    if b.bought_by = new.decided_by then
      if not exists (select 1 from public.admin_roles where user_id = new.decided_by and role = 'owner') then
        raise exception 'You cannot pass a batch that you bought';
      elsif not has_reason then
        raise exception 'Enter a reason for passing a batch that you bought';
      end if;
    end if;
  end if;

  update public.batches set status = new.result where id = new.batch_id;
  return new;
end $$;
create trigger apply_quality_check before insert on public.quality_checks
  for each row execute function private.apply_quality_check();

-- Stock ----------------------------------------------------------------------

-- A stock movement is the only way to change stock. The checks on pack_stock stop it going below zero,
-- and the row lock taken by the update makes simultaneous buyers wait for each other.
create function private.apply_stock_movement() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  b public.batches;
  size public.pack_sizes;
  available_change int := case
    when new.kind in ('packed', 'released', 'corrected', 'return_passed') then new.packs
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
create trigger apply_stock_movement before insert on public.stock_movements
  for each row execute function private.apply_stock_movement();

-- Orders ---------------------------------------------------------------------

-- Copies the name, tax details and price from the product. Anything sent by the browser is ignored.
create function private.fill_order_item() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  select p.name, s.label, p.hsn_code, p.gst_percent, s.price_paise
  into new.product_name, new.pack_label, new.hsn_code, new.gst_percent, new.unit_price_paise
  from public.pack_sizes s join public.products p on p.id = s.product_id
  where s.id = new.pack_size_id and s.active and p.status = 'live';
  if not found then
    raise exception 'This product is not on sale';
  end if;
  update public.orders set items_paise = items_paise + new.unit_price_paise * new.quantity
  where id = new.order_id and status = 'awaiting_payment';
  if not found then
    raise exception 'Items can be added only while an order is waiting for payment';
  end if;
  return new;
end $$;
create trigger fill_order_item before insert on public.order_items
  for each row execute function private.fill_order_item();

create function private.keep_invoice() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.invoice_no, new.invoiced_on, new.customer_id, new.items_paise, new.discount_paise, new.delivery_paise)
    is distinct from (old.invoice_no, old.invoiced_on, old.customer_id, old.items_paise, old.discount_paise, old.delivery_paise) then
    raise exception 'An invoiced order cannot change';
  end if;
  return new;
end $$;
create trigger keep_invoice before update on public.orders for each row
  when (old.invoice_no is not null) execute function private.keep_invoice();

-- Locking the coupon makes two orders using it at the same moment wait for each other.
create function private.use_coupon() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  c public.coupons;
  uses int;
  customer_uses int;
begin
  select * into strict c from public.coupons where id = new.coupon_id for update;
  if not c.active or now() < c.starts_at or now() >= c.ends_at then
    raise exception 'This coupon is not active';
  end if;
  select count(*), count(*) filter (where u.customer_id = new.customer_id) into uses, customer_uses
  from public.coupon_uses u join public.orders o on o.id = u.order_id
  where u.coupon_id = c.id and o.status not in ('expired', 'cancelled');
  if uses >= c.max_uses or customer_uses >= c.max_uses_per_customer then
    raise exception 'This coupon has already been used';
  end if;
  update public.orders set discount_paise = new.discount_paise where id = new.order_id and status = 'awaiting_payment';
  if not found then
    raise exception 'A coupon can be used only while an order is waiting for payment';
  end if;
  return new;
end $$;
create trigger use_coupon before insert on public.coupon_uses
  for each row execute function private.use_coupon();

-- Delivery and refunds -------------------------------------------------------

create function private.check_shipment() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'preparing' then raise exception 'A new parcel starts as preparing'; end if;
    return new;
  end if;
  if new.status = old.status then return new; end if;
  if old.status || ' > ' || new.status not in (
    'preparing > dispatched', 'dispatched > delivered', 'dispatched > refused', 'dispatched > returned',
    'dispatched > lost', 'refused > returned', 'refused > lost'
  ) then
    raise exception 'A parcel cannot go from % to %', old.status, new.status;
  end if;

  if new.status = 'dispatched' then
    if not exists (select 1 from public.orders where id = new.order_id and status in ('confirmed', 'shipped')) then
      raise exception 'This order is not confirmed';
    end if;
    if not exists (select 1 from public.order_items where shipment_id = new.id) or exists (
      select 1 from public.order_items i where i.shipment_id = new.id and i.quantity <> (
        select coalesce(sum(ib.packs), 0) from public.order_item_batches ib
        join public.batches b on b.id = ib.batch_id
        where ib.order_item_id = i.id and private.sellable(b)
      )
    ) then
      raise exception 'Every pack in this parcel must come from a passed, unexpired batch';
    end if;
  elsif new.status = 'returned' then -- kept apart until someone checks the packs
    insert into public.stock_movements (batch_id, pack_size_id, kind, packs, order_id, reason)
    select ib.batch_id, i.pack_size_id, 'returned', ib.packs, i.order_id, new.return_reason
    from public.order_items i join public.order_item_batches ib on ib.order_item_id = i.id
    where i.shipment_id = new.id;
  end if;
  return new;
end $$;
create trigger check_shipment before insert or update on public.shipments
  for each row execute function private.check_shipment();

create function private.check_refund() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  pay public.payments;
  other_refunds bigint;
begin
  if tg_op = 'UPDATE' and old.status = 'sent' then
    raise exception 'A refund that was sent cannot change';
  end if;
  select * into strict pay from public.payments where id = new.payment_id for update;
  if pay.status not in ('paid', 'refund_due') then
    raise exception 'This payment was never received, so it cannot be refunded';
  end if;
  select coalesce(sum(amount_paise), 0) into other_refunds from public.refunds
  where payment_id = new.payment_id and id <> new.id and status not in ('failed', 'declined');
  if new.status not in ('failed', 'declined') and other_refunds + new.amount_paise > pay.amount_paise then
    raise exception 'Refunds cannot be more than the payment';
  end if;
  return new;
end $$;
create trigger check_refund before insert or update on public.refunds
  for each row execute function private.check_refund();
