-- Who can see and change what. The table in docs/DATABASE.md explains this in simple words.
-- GRANT decides which tables and columns a kind of user can touch. A POLICY decides which rows.
-- anon = visitor, authenticated = signed-in customer or staff, service_role = our own server.

revoke all on all tables in schema public, private from anon, authenticated, service_role;
revoke all on all sequences in schema public, private from anon, authenticated, service_role;
revoke all on all functions in schema public, private from public, anon, authenticated, service_role;

do $$
declare t record;
begin
  for t in select schemaname, tablename from pg_tables where schemaname in ('public', 'private') loop
    execute format('alter table %I.%I enable row level security', t.schemaname, t.tablename);
  end loop;
end $$;

-- Functions ------------------------------------------------------------------

grant usage on schema private to anon, authenticated, service_role;
grant execute on function private.has_role, private.my_customer_id, private.product_sources, public.product_sources
  to anon, authenticated, service_role;
grant execute on function public.hold_stock, public.confirm_order, public.confirm_payment, public.allocate_made_to_order
  to service_role;

-- Our server -----------------------------------------------------------------
-- It handles orders and payments. Staff changes use the staff member's own login, so roles are always checked.

grant select on all tables in schema public to service_role;
grant insert, update on public.customers, public.orders, public.payments, public.webhook_events, public.shipments,
  public.refunds, public.complaints to service_role;
grant insert, update, delete on public.addresses, public.cart_items to service_role;
grant insert (order_id, pack_size_id, quantity), update (shipment_id) on public.order_items to service_role;
grant insert on public.coupon_uses to service_role;
grant usage on sequence public.order_no_seq to service_role;

-- Shop pages -----------------------------------------------------------------

grant select on public.categories, public.products, public.pack_sizes, public.shop_settings to anon, authenticated;
grant insert, update on public.categories, public.products, public.pack_sizes to authenticated;
grant update on public.shop_settings to authenticated;

create policy "everyone sees categories" on public.categories for select to anon, authenticated using (true);
create policy "owner adds categories" on public.categories for insert to authenticated
  with check ((select private.has_role('owner')));
create policy "owner changes categories" on public.categories for update to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));

create policy "everyone sees products on sale, staff see all" on public.products for select to anon, authenticated
  using (status = 'live' or is_sample or (select private.has_role('sourcing', 'quality', 'packing')));
create policy "owner adds products" on public.products for insert to authenticated
  with check ((select private.has_role('owner')));
create policy "owner changes products" on public.products for update to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));

create policy "packs follow their product" on public.pack_sizes for select to anon, authenticated
  using (
    (active or (select private.has_role('sourcing', 'quality', 'packing')))
    and exists (select 1 from public.products p where p.id = product_id)
  );
create policy "owner adds packs" on public.pack_sizes for insert to authenticated
  with check ((select private.has_role('owner')));
create policy "owner changes packs" on public.pack_sizes for update to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));

create policy "everyone sees shop settings" on public.shop_settings for select to anon, authenticated using (true);
create policy "owner changes shop settings" on public.shop_settings for update to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));

-- Customers ------------------------------------------------------------------

grant select, insert (user_id, name, phone, email), update (name, phone, email) on public.customers to authenticated;
grant select, insert, update, delete on public.addresses, public.cart_items to authenticated;

create policy "customers see themselves, staff see all" on public.customers for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_role('quality', 'packing')));
create policy "customers add themselves, staff add phone and counter customers" on public.customers for insert to authenticated
  with check (user_id = (select auth.uid()) or (user_id is null and (select private.has_role('packing'))));
create policy "customers change themselves, staff change phone and counter customers" on public.customers for update to authenticated
  using (user_id = (select auth.uid()) or (user_id is null and deleted_at is null and (select private.has_role('packing'))))
  with check (user_id = (select auth.uid()) or (user_id is null and deleted_at is null and (select private.has_role('packing'))));

create policy "own addresses" on public.addresses for all to authenticated
  using (customer_id = (select private.my_customer_id())) with check (customer_id = (select private.my_customer_id()));
create policy "own cart" on public.cart_items for all to authenticated
  using (customer_id = (select private.my_customer_id())) with check (customer_id = (select private.my_customer_id()));

-- Orders: read only. Our server writes them. ----------------------------------

grant select on public.orders, public.order_items, public.order_item_batches, public.payments, public.coupon_uses to authenticated;

create policy "own orders, or staff who handle orders" on public.orders for select to authenticated
  using (customer_id = (select private.my_customer_id()) or (select private.has_role('quality', 'packing')));
-- The policies below look up the order, so they follow the rule above.
create policy "items follow their order" on public.order_items for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));
create policy "batches follow their order item" on public.order_item_batches for select to authenticated
  using (exists (select 1 from public.order_items i where i.id = order_item_id));
create policy "own payments, or owner" on public.payments for select to authenticated
  using (
    (select private.has_role('owner'))
    or order_id in (select id from public.orders where customer_id = (select private.my_customer_id()))
  );
create policy "own coupon uses, or owner" on public.coupon_uses for select to authenticated
  using (customer_id = (select private.my_customer_id()) or (select private.has_role('owner')));

-- Packing and delivery ---------------------------------------------------------

grant select,
  insert (order_id, courier, tracking_no, label_file, packed_weight_g, expected_on),
  update (status, courier, tracking_no, label_file, packed_weight_g, expected_on, return_reason)
  on public.shipments to authenticated;
grant update (shipment_id) on public.order_items to authenticated;

create policy "shipments follow their order" on public.shipments for select to authenticated
  using (exists (select 1 from public.orders o where o.id = order_id));
create policy "packing adds shipments" on public.shipments for insert to authenticated
  with check ((select private.has_role('packing')));
create policy "packing changes shipments" on public.shipments for update to authenticated
  using ((select private.has_role('packing'))) with check ((select private.has_role('packing')));
create policy "packing puts items in a parcel until it is dispatched" on public.order_items for update to authenticated
  using ((select private.has_role('packing')) and (
    shipment_id is null or exists (select 1 from public.shipments s where s.id = shipment_id and s.status = 'preparing')))
  with check ((select private.has_role('packing')) and (
    shipment_id is null or exists (select 1 from public.shipments s where s.id = shipment_id and s.status = 'preparing')));

-- Complaints and refunds -------------------------------------------------------

grant select, insert (order_item_id, problem, message, photos), update (batch_id, status, decision_reason, fault)
  on public.complaints to authenticated;
grant select, insert, update on public.refunds to authenticated;

create policy "own complaints, or quality" on public.complaints for select to authenticated
  using ((select private.has_role('quality')) or order_item_id in (
    select i.id from public.order_items i join public.orders o on o.id = i.order_id
    where o.customer_id = (select private.my_customer_id())));
create policy "report a problem with your own order, or quality" on public.complaints for insert to authenticated
  with check ((select private.has_role('quality')) or order_item_id in (
    select i.id from public.order_items i join public.orders o on o.id = i.order_id
    where o.customer_id = (select private.my_customer_id())));
create policy "quality decides complaints" on public.complaints for update to authenticated
  using ((select private.has_role('quality'))) with check ((select private.has_role('quality')));

create policy "refunds follow their payment" on public.refunds for select to authenticated
  using (exists (select 1 from public.payments p where p.id = payment_id));
create policy "owner adds refunds" on public.refunds for insert to authenticated
  with check ((select private.has_role('owner')));
create policy "owner changes refunds" on public.refunds for update to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));

-- Buying and quality -----------------------------------------------------------

grant select, insert, update on public.suppliers, public.purchases to authenticated;
grant select,
  insert (purchase_id, product_id, received_on, made_on, expires_on, received_g, wasted_g, location),
  update (received_g, made_on, expires_on, wasted_g, location)
  on public.batches to authenticated;
grant usage on sequence public.batch_no_seq to authenticated;
-- decided_by and made_by cannot be sent, so nobody can act in another person's name.
grant select, insert (kind, product_id, supplier_id, batch_id, smell_ok, moisture_ok, dirt_ok, colour_ok, weight_ok,
  lab_name, lab_report, result, reason) on public.quality_checks to authenticated;
grant select, insert (batch_id, pack_size_id, kind, packs, reason) on public.stock_movements to authenticated;
grant select on public.pack_stock to authenticated;

create policy "sourcing and quality see suppliers" on public.suppliers for select to authenticated
  using ((select private.has_role('sourcing', 'quality')));
create policy "sourcing adds suppliers" on public.suppliers for insert to authenticated
  with check ((select private.has_role('sourcing')));
create policy "sourcing changes suppliers" on public.suppliers for update to authenticated
  using ((select private.has_role('sourcing'))) with check ((select private.has_role('sourcing')));

create policy "sourcing and quality see purchases" on public.purchases for select to authenticated
  using ((select private.has_role('sourcing', 'quality')));
create policy "sourcing adds own unpaid purchases, owner any" on public.purchases for insert to authenticated
  with check ((select private.has_role('owner'))
    or ((select private.has_role('sourcing')) and bought_by = (select auth.uid()) and paid_paise = 0));
create policy "sourcing changes own unpaid purchases, owner any" on public.purchases for update to authenticated
  using ((select private.has_role('owner'))
    or ((select private.has_role('sourcing')) and bought_by = (select auth.uid()) and paid_paise = 0))
  with check ((select private.has_role('owner'))
    or ((select private.has_role('sourcing')) and bought_by = (select auth.uid()) and paid_paise = 0));

create policy "staff see batches" on public.batches for select to authenticated
  using ((select private.has_role('sourcing', 'quality', 'packing')));
create policy "sourcing adds batches" on public.batches for insert to authenticated
  with check ((select private.has_role('sourcing')));
create policy "staff change batches, sourcing only before the check" on public.batches for update to authenticated
  using ((select private.has_role('quality', 'packing')) or (status = 'waiting' and (select private.has_role('sourcing'))))
  with check ((select private.has_role('quality', 'packing')) or (status = 'waiting' and (select private.has_role('sourcing'))));

create policy "sourcing and quality see checks" on public.quality_checks for select to authenticated
  using ((select private.has_role('sourcing', 'quality')));
create policy "quality records checks" on public.quality_checks for insert to authenticated
  with check ((select private.has_role('quality')));

create policy "staff see stock" on public.pack_stock for select to authenticated
  using ((select private.has_role('sourcing', 'quality', 'packing')));
create policy "packing and quality see stock movements" on public.stock_movements for select to authenticated
  using ((select private.has_role('quality', 'packing')));
create policy "packing records packs, quality checks returns" on public.stock_movements for insert to authenticated
  with check (
    (kind in ('packed', 'wasted', 'corrected') and (select private.has_role('packing')))
    or (kind in ('wasted', 'return_passed', 'return_failed') and (select private.has_role('quality')))
  );

-- Owner ------------------------------------------------------------------------

grant select, insert, update, delete on public.admin_roles to authenticated;
grant select, insert, update on public.coupons to authenticated;
grant select on public.activity_history to authenticated;

create policy "see own roles, owner sees all" on public.admin_roles for select to authenticated
  using (user_id = (select auth.uid()) or (select private.has_role('owner')));
create policy "owner adds roles" on public.admin_roles for insert to authenticated
  with check ((select private.has_role('owner')));
create policy "owner changes roles" on public.admin_roles for update to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));
create policy "owner removes roles" on public.admin_roles for delete to authenticated
  using ((select private.has_role('owner')));

create policy "owner manages coupons" on public.coupons for all to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));
create policy "owner reads the history" on public.activity_history for select to authenticated
  using ((select private.has_role('owner')));

-- webhook_events and private.invoice_counters have no policies on purpose: only our server uses them.
