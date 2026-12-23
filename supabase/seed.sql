-- SAMPLE products for the test database only. Never run this on the live database.
-- They have no tax details, batches or test results, so the database will not let anyone buy them.
with samples (category, slug, name, made_to_order, label, price, mrp, net_g, packed_g) as (values
  ('cooking-oil', 'sample-groundnut-oil', 'SAMPLE: Groundnut oil', false, '1 litre', 100, 100, 910, 1000),
  ('podis', 'sample-kandi-podi', 'SAMPLE: Kandi podi', false, '200 g', 100, 100, 200, 230),
  ('traditional-sweets', 'sample-ariselu', 'SAMPLE: Ariselu', true, '500 g', 100, 100, 500, 600)
), added as (
  insert into public.products (category_id, slug, name, description, made_to_order, is_sample)
  select c.id, s.slug, s.name, 'Placeholder for testing. Not a real product or price.', s.made_to_order, true
  from samples s join public.categories c on c.slug = s.category
  on conflict (slug) do nothing returning id, slug
)
insert into public.pack_sizes (product_id, label, price_paise, mrp_paise, net_weight_g, packed_weight_g)
select a.id, s.label, s.price * 100, s.mrp * 100, s.net_g, s.packed_g from added a join samples s using (slug);
