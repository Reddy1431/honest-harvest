-- Phase 3: what the shop pages need.

-- Shop details -----------------------------------------------------------------
-- Shown on the contact page, emails and invoices. The owner fills them in on the admin panel.

alter table public.shop_settings
  add column legal_name text,
  add column address text,
  add column state text not null default 'Andhra Pradesh',
  add column phone text,
  add column whatsapp text,
  add column support_email text,
  add column support_hours text,
  add column contact_person text, -- the named person for unresolved complaints
  add column gstin text check (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$'),
  add column fssai_number text check (fssai_number ~ '^[0-9]{14}$');

-- Wishlist, cart and addresses ---------------------------------------------------

create table public.wishlist_items (
  customer_id bigint not null default private.my_customer_id() references public.customers,
  product_id bigint not null references public.products,
  added_at timestamptz not null default now(),
  primary key (customer_id, product_id)
);
create index on public.wishlist_items (product_id);
alter table public.wishlist_items enable row level security;
revoke all on public.wishlist_items from anon, authenticated, service_role;
grant select, insert, delete on public.wishlist_items to authenticated;
grant select on public.wishlist_items to service_role;
create policy "own wishlist" on public.wishlist_items for all to authenticated
  using (customer_id = (select private.my_customer_id())) with check (customer_id = (select private.my_customer_id()));

-- The screens do not need to know the customer's number.
alter table public.cart_items alter column customer_id set default private.my_customer_id();
alter table public.addresses alter column customer_id set default private.my_customer_id();

create or replace function private.erase_customer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.name := null;
  new.phone := null;
  new.email := null;
  new.deleted_at := now();
  delete from public.addresses where customer_id = old.id;
  delete from public.cart_items where customer_id = old.id;
  delete from public.wishlist_items where customer_id = old.id;
  return new;
end $$;

-- Reading the shop ---------------------------------------------------------------

-- How many packs can be sold now. Never more than 50 is shown, so competitors cannot read our stock.
create function private.packs_left(p_pack_ids bigint[]) returns table (pack_size_id bigint, packs_left int)
language sql stable security definer set search_path = '' as $$
  select s.id, case when p.made_to_order then 50 else least(50, coalesce((
    select sum(ps.available) from public.pack_stock ps join public.batches b on b.id = ps.batch_id
    where ps.pack_size_id = s.id and private.sellable(b)), 0))::int end
  from public.pack_sizes s join public.products p on p.id = s.product_id
  where s.id = any (p_pack_ids) and s.active and p.status = 'live'
$$;

-- The last passed lab test. The report itself stays private.
create function private.product_lab_test(p_product_id bigint) returns table (lab_name text, tested_on date)
language sql stable security definer set search_path = '' as $$
  select q.lab_name, (q.created_at at time zone 'Asia/Kolkata')::date
  from public.quality_checks q join public.products p on p.id = q.product_id and p.status = 'live'
  where q.product_id = p_product_id and q.kind = 'lab' and q.result = 'passed' order by q.id desc limit 1
$$;

-- Product cards for the home, category, search and wishlist pages. Every word of a search must be found.
create function public.shop_products(p_category text default null, p_search text default null, p_ids bigint[] default null)
returns table (id bigint, slug text, name text, category text, photo text, made_to_order boolean, is_sample boolean,
  from_paise bigint, from_label text, sizes int, in_stock boolean)
language sql stable set search_path = '' as $$
  select p.id, p.slug, p.name, c.name, p.photos[1], p.made_to_order, p.is_sample, s.price_paise, s.label, s.sizes, s.in_stock
  from public.products p
  join public.categories c on c.id = p.category_id
  join lateral (
    select (array_agg(ps.price_paise order by ps.price_paise))[1] as price_paise, (array_agg(ps.label order by ps.price_paise))[1] as label,
      count(*)::int as sizes,
      exists (select 1 from private.packs_left(array_agg(ps.id)) l where l.packs_left > 0) as in_stock
    from public.pack_sizes ps where ps.product_id = p.id and ps.active
  ) s on s.sizes > 0
  where (p.status = 'live' or p.is_sample)
    and (p_category is null or c.slug = p_category)
    and (p_ids is null or p.id = any (p_ids))
    and not exists (
      select 1 from regexp_split_to_table(lower(trim(coalesce(p_search, ''))), '\s+') w
      where strpos(lower(concat_ws(' ', p.name, c.name, p.ingredients, p.description)), regexp_replace(w, '(?<=...)s$', '')) = 0
    )
  order by s.in_stock desc, p.is_sample, p.name
  limit 100
$$;

create function public.shop_product(p_slug text) returns json
language sql stable set search_path = '' as $$
  select json_build_object(
    'id', p.id, 'slug', p.slug, 'name', p.name, 'description', p.description, 'ingredients', p.ingredients, 'photos', p.photos,
    'made_to_order', p.made_to_order, 'is_sample', p.is_sample,
    'category', json_build_object('name', c.name, 'slug', c.slug, 'we_buy', c.we_buy, 'we_reject', c.we_reject, 'rule_settled', c.rule_settled),
    'packs', (select coalesce(json_agg(json_build_object('id', s.id, 'label', s.label, 'price_paise', s.price_paise, 'mrp_paise', s.mrp_paise,
        'net_weight_g', s.net_weight_g, 'packs_left', coalesce(l.packs_left, 0)) order by s.net_weight_g), '[]')
      from public.pack_sizes s left join private.packs_left(array[s.id]) l on true where s.product_id = p.id and s.active),
    'sources', (select coalesce(json_agg(x), '[]') from private.product_sources(p.id) x),
    'lab', (select row_to_json(x) from private.product_lab_test(p.id) x))
  from public.products p join public.categories c on c.id = p.category_id
  where p.slug = p_slug and (p.status = 'live' or p.is_sample)
$$;

-- Today's names, prices and stock for the packs in a cart.
create function public.shop_packs(p_pack_ids bigint[])
returns table (id bigint, label text, price_paise bigint, packed_weight_g int, packs_left int, name text, slug text, photo text, made_to_order boolean)
language sql stable set search_path = '' as $$
  select s.id, s.label, s.price_paise, s.packed_weight_g, l.packs_left, p.name, p.slug, p.photos[1], p.made_to_order
  from private.packs_left(p_pack_ids) l
  join public.pack_sizes s on s.id = l.pack_size_id join public.products p on p.id = s.product_id
$$;

revoke all on function private.packs_left, private.product_lab_test, public.shop_products, public.shop_product, public.shop_packs
  from public, anon, authenticated, service_role;
grant execute on function private.packs_left, private.product_lab_test, public.shop_products, public.shop_product, public.shop_packs
  to anon, authenticated, service_role;
