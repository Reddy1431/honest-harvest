-- Phase 2: what the login and the admin panel need. The first five migrations hold the tables and the rules.

-- Customer record ------------------------------------------------------------

-- Everyone who signs in gets a customer record. Staff get one too: they may also shop.
create function private.add_customer() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.customers (user_id, name, email)
  values (new.id, left(coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'), 100), new.email)
  on conflict (user_id) do nothing;
  return null;
end $$;
create trigger add_customer after insert on auth.users for each row execute function private.add_customer();

-- Staff ----------------------------------------------------------------------

-- Emails and two-step status are in the private "auth" tables, so the owner reads them through this function.
create function private.staff_list()
returns table (user_id uuid, email text, roles text[], two_step boolean, last_sign_in_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select u.id, u.email::text, array_agg(r.role order by r.role),
    exists (select 1 from auth.mfa_factors f where f.user_id = u.id and f.status::text = 'verified'), u.last_sign_in_at
  from public.admin_roles r join auth.users u on u.id = r.user_id
  where (select private.has_role('owner'))
  group by u.id order by u.email
$$;
create function public.staff_list()
returns table (user_id uuid, email text, roles text[], two_step boolean, last_sign_in_at timestamptz)
language sql stable set search_path = '' as $$ select * from private.staff_list() $$;

create function private.add_staff(p_email text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare person uuid;
begin
  if not private.has_role('owner') then
    raise insufficient_privilege using message = 'Only the owner can add staff';
  end if;
  select id into person from auth.users where lower(email) = lower(trim(p_email)) and email_confirmed_at is not null;
  if person is null then
    raise exception 'Nobody has signed in with this email yet. Ask them to sign in on the website once, then try again';
  end if;
  insert into public.admin_roles (user_id, role) values (person, p_role) on conflict do nothing;
end $$;
create function public.add_staff(p_email text, p_role text) returns void
language sql set search_path = '' as $$ select private.add_staff(p_email, p_role) $$;

-- Without an owner nobody could manage the shop.
create function private.keep_an_owner() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  lock table public.admin_roles in share row exclusive mode; -- two owners cannot remove each other at the same moment
  if not exists (select 1 from public.admin_roles where role = 'owner' and id <> old.id) then
    raise exception 'The shop needs at least one owner. Add another owner first';
  end if;
  return case tg_op when 'DELETE' then old else new end;
end $$;
create trigger keep_an_owner before delete or update on public.admin_roles
  for each row when (old.role = 'owner') execute function private.keep_an_owner();

-- Buying ---------------------------------------------------------------------

alter table public.purchases add column made_on date; -- harvest or making date, asked while buying
comment on column public.purchases.made_on is 'Copied to the batch when the goods arrive';
-- The product of a batch was only linked through its purchase. The screens need a direct link to show the name.
alter table public.batches add foreign key (product_id) references public.products;

-- The first batch marks its purchase as received.
create function private.receive_purchase() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select status from public.purchases where id = new.purchase_id for update) = 'cancelled' then
    raise exception 'This purchase was cancelled';
  end if;
  update public.purchases set status = 'received' where id = new.purchase_id and status = 'agreed';
  return new;
end $$;
create trigger receive_purchase before insert on public.batches for each row execute function private.receive_purchase();

create function private.keep_received() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'The goods have arrived, so this purchase cannot be cancelled or reopened';
end $$;
create trigger keep_received before update on public.purchases for each row
  when (old.status = 'received' and new.status <> 'received') execute function private.keep_received();

-- Each form sends its own number. If a slow connection or a double tap sends it twice, the second one is refused.
alter table public.suppliers add column request_id uuid unique;
alter table public.purchases add column request_id uuid unique;
alter table public.batches add column request_id uuid unique;
alter table public.quality_checks add column request_id uuid unique;
alter table public.stock_movements add column request_id uuid unique;
grant insert (request_id) on public.batches, public.quality_checks, public.stock_movements to authenticated;

-- Alerts ---------------------------------------------------------------------

alter table public.shop_settings add column expiry_alert_days int not null default 30 check (expiry_alert_days between 1 and 365);

-- "security_invoker" means these follow the access rules of the person who looks.
create view public.low_stock with (security_invoker = true) as
  select s.id as pack_size_id, p.id as product_id, p.name as product_name, s.label, s.low_stock_at, coalesce(k.packs, 0)::int as packs
  from public.pack_sizes s
  join public.products p on p.id = s.product_id
  left join lateral (
    select sum(ps.available) as packs from public.pack_stock ps join public.batches b on b.id = ps.batch_id
    where ps.pack_size_id = s.id and b.status = 'passed' and b.expires_on > (now() at time zone 'Asia/Kolkata')::date
  ) k on true
  where p.status = 'live' and s.active and not p.made_to_order and coalesce(k.packs, 0) <= s.low_stock_at;

create view public.near_expiry with (security_invoker = true) as
  select b.id as batch_id, b.batch_no, p.name as product_name, b.expires_on, coalesce(k.packs, 0)::int as packs,
    b.received_g - b.packed_g - b.wasted_g as loose_g
  from public.batches b
  join public.products p on p.id = b.product_id
  left join lateral (select sum(available + held) as packs from public.pack_stock where batch_id = b.id) k on true
  where b.status in ('waiting', 'passed')
    and b.expires_on <= (now() at time zone 'Asia/Kolkata')::date + (select expiry_alert_days from public.shop_settings)
    and (coalesce(k.packs, 0) > 0 or b.received_g > b.packed_g + b.wasted_g);

-- Files ----------------------------------------------------------------------

-- photos: product photos that anyone may see. documents: lab reports and supplier papers, for staff only.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('photos', 'photos', true, 1000000, array['image/webp', 'image/jpeg']),
  ('documents', 'documents', false, 5000000, array['image/webp', 'image/jpeg', 'application/pdf']);

create policy "owner sees product photos" on storage.objects for select to authenticated
  using (bucket_id = 'photos' and (select private.has_role('owner')));
create policy "owner adds product photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and (select private.has_role('owner')));
create policy "owner removes product photos" on storage.objects for delete to authenticated
  using (bucket_id = 'photos' and (select private.has_role('owner')));

-- Nobody can replace or delete a document: it is evidence.
create policy "sourcing and quality see documents" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and (select private.has_role('sourcing', 'quality')));
create policy "sourcing adds supplier papers" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = 'suppliers' and (select private.has_role('sourcing')));
create policy "quality adds lab reports" on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = 'lab' and (select private.has_role('quality')));

-- Access ---------------------------------------------------------------------

revoke all on public.low_stock, public.near_expiry from anon, authenticated, service_role;
grant select on public.low_stock, public.near_expiry to authenticated;
revoke all on function private.add_customer, private.staff_list, private.add_staff, private.keep_an_owner, private.receive_purchase,
  private.keep_received, public.staff_list, public.add_staff from public, anon, authenticated, service_role;
grant execute on function private.staff_list, private.add_staff, public.staff_list, public.add_staff to authenticated;
