-- TEST products that can be ordered, for the test site only. Nothing here is real: no farmer, no lab, no price.
-- Run it once in the SQL Editor of the test project, after supabase/seed.sql and after you made yourself the owner.
do $$
declare
  me uuid := (select user_id from public.admin_roles where role = 'owner' order by id limit 1);
  farmer bigint; product bigint; purchase bigint; batch bigint; t record;
begin
  if not exists (select 1 from public.products where is_sample) then raise exception 'Refused: this does not look like the test database'; end if;
  if me is null then raise exception 'Make yourself the owner first. See docs/SETUP.md'; end if;
  if exists (select 1 from public.products where slug like 'test-%') then raise exception 'The TEST products are already here'; end if;

  -- TEST amounts. The owner decides the real ones.
  update public.shop_settings set delivery_paise_per_kg = coalesce(delivery_paise_per_kg, 9000), cod_max_paise = coalesce(cod_max_paise, 100000),
    complaint_days = coalesce(complaint_days, 3), pickup_pincode = coalesce(pickup_pincode, '522001');
  insert into public.coupons (code, percent_off, max_discount_paise, max_uses_per_customer) values ('TEST10', 10, 10000, 50);

  insert into public.suppliers (name, kind, village, mandal, district, state, visited_on, notes, created_by)
  values ('TEST farmer', 'farmer', 'TEST village', 'TEST mandal', 'TEST district', 'Andhra Pradesh', current_date - 5, 'Not a real person', me) returning id into farmer;

  for t in select * from (values
    ('cooking-oil', 'Groundnut oil', '1508', 5, false, '1 litre', 45000, 48000, 910, 1000, 40),
    ('podis', 'Kandi podi', '2103', 5, false, '200 g', 12000, 12000, 200, 230, 30),
    ('rice', 'Unpolished rice', '1006', 5, false, '5 kg', 49000, 52000, 5000, 5100, 3),
    ('jaggery', 'Palm jaggery', '1701', 5, false, '500 g', 18000, 19900, 500, 560, 1),
    ('traditional-sweets', 'Ariselu', '1704', 5, true, '500 g', 32000, 35000, 500, 600, 0)
  ) v (category, name, hsn, gst, on_order, label, price, mrp, net, packed, packs) loop
    insert into public.products (category_id, name, slug, description, ingredients, hsn_code, gst_percent, made_to_order)
    select id, 'TEST: ' || t.name, 'test-' || replace(lower(t.name), ' ', '-'), 'A made-up product for testing orders. It is not real and will not be delivered.',
      'To be added', t.hsn, t.gst, t.on_order from public.categories where slug = t.category returning id into product;
    insert into public.pack_sizes (product_id, label, price_paise, mrp_paise, net_weight_g, packed_weight_g, low_stock_at)
    values (product, t.label, t.price, t.mrp, t.net, t.packed, 5);
    insert into public.quality_checks (kind, product_id, lab_name, lab_report, result, reason, decided_by)
    values ('lab', product, 'TEST ONLY, no real lab', 'none', 'passed', 'TEST ONLY', me);
    update public.products set status = 'live' where id = product;
    continue when t.on_order;

    insert into public.purchases (supplier_id, product_id, bought_by, bought_on, made_on, quantity_g, price_paise_per_kg)
    values (farmer, product, me, current_date - 2, current_date - 4, t.net * (t.packs + 5), 10000) returning id into purchase;
    insert into public.batches (purchase_id, product_id, received_on, made_on, expires_on, received_g, location, created_by)
    values (purchase, product, current_date - 1, current_date - 4, current_date + 90, t.net * (t.packs + 5), 'TEST shelf', me) returning id into batch;
    insert into public.quality_checks (kind, batch_id, product_id, smell_ok, moisture_ok, dirt_ok, colour_ok, weight_ok, result, reason, decided_by)
    values ('batch', batch, product, true, true, true, true, true, 'passed', 'TEST ONLY', me);
    insert into public.stock_movements (batch_id, pack_size_id, kind, packs, made_by)
    select batch, id, 'packed', t.packs, me from public.pack_sizes where product_id = product;
  end loop;
end $$;
