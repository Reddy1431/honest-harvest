-- Phase 4: price, delivery fee, coupons, placing an order and Razorpay messages.
-- The browser sends only pack numbers and quantities. Every amount is worked out here.

-- Settings ---------------------------------------------------------------------

alter table public.shop_settings
  add column deliver_to text[] not null default '{50,51,52,53}', -- first digits of the pincodes we deliver to: Telangana and Andhra Pradesh
  add column delivery_days int not null default 7 check (delivery_days between 1 and 60),
  add column extra_days_made_to_order int not null default 3 check (extra_days_made_to_order between 0 and 60),
  add constraint pincode_starts check (array_to_string(deliver_to, ',') ~ '^([1-9][0-9]{0,5})(,[1-9][0-9]{0,5})*$');

alter table public.orders
  add column request_id uuid unique, -- one tap on "Pay" makes one order, even if it is sent twice
  add column email_sent_at timestamptz;
alter table public.payments add constraint cod_has_no_razorpay check (method = 'razorpay' or razorpay_order_id is null);
create unique index one_open_payment_per_order on public.payments (order_id) where status = 'created';

-- Price ------------------------------------------------------------------------

-- Delivery is charged for every started half kilo of packed weight.
create function private.delivery_fee(p_weight_g bigint, p_paise_per_kg bigint) returns bigint
language sql immutable set search_path = '' as $$
  select ceil(ceil(p_weight_g / 500.0) * p_paise_per_kg / 2)::bigint
$$;

-- The discount in paise, or the reason why the coupon cannot be used.
create function private.check_coupon(p_code text, p_customer_id bigint, p_items_paise bigint, out coupon_id bigint, out discount_paise bigint, out problem text)
language plpgsql stable security definer set search_path = '' as $$
declare
  c public.coupons;
  uses int;
  customer_uses int;
begin
  discount_paise := 0;
  if coalesce(trim(p_code), '') = '' then return; end if;
  select * into c from public.coupons where code = upper(trim(p_code));
  if c.id is null or not c.active or now() < c.starts_at or now() >= c.ends_at then
    problem := 'This coupon is not active';
    return;
  end if;
  select count(*), count(*) filter (where u.customer_id = p_customer_id) into uses, customer_uses
  from public.coupon_uses u join public.orders o on o.id = u.order_id
  where u.coupon_id = c.id and o.status not in ('expired', 'cancelled');
  if uses >= c.max_uses or customer_uses >= c.max_uses_per_customer then
    problem := 'This coupon has already been used';
  elsif p_items_paise < c.min_order_paise then
    problem := 'This coupon needs food worth ₹' || trim(to_char(c.min_order_paise / 100.0, 'FM999999990.99'), '.') || ' or more';
  else
    coupon_id := c.id;
    discount_paise := least(coalesce(c.amount_off_paise, p_items_paise * c.percent_off / 100), c.max_discount_paise, p_items_paise);
    if discount_paise = 0 then coupon_id := null; end if;
  end if;
end $$;

-- What an order costs now. "problem" says why it cannot be placed. Used to show the total and again to place the order.
create function private.price_order(p_customer_id bigint, p_items jsonb, p_pincode text, p_coupon text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.shop_settings;
  coupon record;
  problem text;
  lines jsonb;
  items_paise bigint;
  weight_g bigint;
  on_order boolean;
  all_on_order boolean;
  delivery bigint;
  total bigint;
begin
  select * into strict s from public.shop_settings;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 50 or exists (
    select 1 from jsonb_to_recordset(p_items) i (pack bigint, quantity int) where pack is null or quantity is null or quantity not between 1 and 50
  ) or (select count(*) <> count(distinct i.pack) from jsonb_to_recordset(p_items) i (pack bigint)) then
    raise exception 'Your cart has a mistake in it. Open the cart and check it';
  end if;

  select jsonb_agg(jsonb_build_object('pack', i.pack, 'quantity', i.quantity, 'name', p.name, 'label', z.label, 'price_paise', z.price_paise,
      'line_paise', z.price_paise * i.quantity, 'made_to_order', p.made_to_order) order by p.name, z.net_weight_g),
    sum(z.price_paise * i.quantity), sum(z.packed_weight_g::bigint * i.quantity), bool_or(p.made_to_order), bool_and(p.made_to_order),
    min(case when l.packs_left is null then 'Something in your cart is no longer sold. Open the cart to remove it'
      when l.packs_left = 0 then p.name || ' is sold out. Open the cart to remove it'
      when l.packs_left < i.quantity then 'Only ' || l.packs_left || ' packs of ' || p.name || ' are left. Open the cart to change it' end)
  into lines, items_paise, weight_g, on_order, all_on_order, problem
  from jsonb_to_recordset(p_items) i (pack bigint, quantity int)
  left join public.pack_sizes z on z.id = i.pack
  left join public.products p on p.id = z.product_id
  left join private.packs_left((select array_agg(x.pack) from jsonb_to_recordset(p_items) x (pack bigint))) l on l.pack_size_id = i.pack;

  select * into coupon from private.check_coupon(p_coupon, p_customer_id, items_paise);
  delivery := private.delivery_fee(weight_g, s.delivery_paise_per_kg);
  total := items_paise - coupon.discount_paise + delivery;
  if problem is null then
    if delivery is null then problem := 'We are not taking orders yet. The delivery price is not set';
    elsif p_pincode is null then problem := 'Choose an address';
    elsif not exists (select 1 from unnest(s.deliver_to) start where starts_with(p_pincode, start)) then
      problem := 'We do not deliver to pincode ' || p_pincode || ' yet';
    elsif total < 100 then problem := 'The total must be at least ₹1';
    end if;
  end if;

  return jsonb_build_object('lines', lines, 'items_paise', items_paise, 'weight_g', weight_g, 'discount_paise', coupon.discount_paise,
    'coupon_id', coupon.coupon_id, 'coupon_problem', coupon.problem, 'delivery_paise', delivery, 'total_paise', total, 'problem', problem,
    'expected_on', case when not all_on_order then private.today() + s.delivery_days end,
    'made_to_order_expected_on', case when on_order then private.today() + s.delivery_days + s.extra_days_made_to_order end,
    'cod', coalesce(total <= s.cod_max_paise, false) and not exists (select 1 from public.customers where id = p_customer_id and cod_blocked),
    'cod_max_paise', s.cod_max_paise);
end $$;

-- The checkout page asks this with the customer's own login.
create function private.quote_order(p_items jsonb, p_address_id bigint, p_coupon text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.price_order(private.my_customer_id(), p_items,
    (select pincode from public.addresses where id = p_address_id and customer_id = private.my_customer_id()), p_coupon)
$$;
create function public.quote_order(p_items jsonb, p_address_id bigint default null, p_coupon text default null) returns jsonb
language sql stable set search_path = '' as $$ select private.quote_order(p_items, p_address_id, p_coupon) $$;

-- Placing an order ---------------------------------------------------------------

create function private.order_reply(o public.orders) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id', o.id, 'order_no', o.order_no, 'status', o.status, 'payment_method', o.payment_method, 'total_paise', o.total_paise,
    'razorpay_order_id', (select razorpay_order_id from public.payments where order_id = o.id and status = 'created'),
    'name', o.ship_name, 'phone', o.ship_phone, 'email', (select email from public.customers where id = o.customer_id))
$$;

-- Makes the order and holds the stock in one step: either everything is saved or nothing is.
-- Sent twice with the same request number, it returns the first order. p_total_paise is only compared, never used as the price.
create function public.place_order(p_user_id uuid, p_request_id uuid, p_items jsonb default null, p_address_id bigint default null,
  p_coupon text default null, p_method text default 'razorpay', p_total_paise bigint default null, p_channel text default 'web')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c public.customers;
  a public.addresses;
  o public.orders;
  quote jsonb;
  old_id bigint;
begin
  select * into c from public.customers where user_id = p_user_id for update; -- two taps by one person wait for each other
  if c.id is null then raise exception 'Sign in again to place the order'; end if;
  select * into o from public.orders where request_id = p_request_id;
  if o.id is not null then
    if o.customer_id <> c.id then raise exception 'This order belongs to someone else'; end if;
    return private.order_reply(o);
  end if;

  select * into a from public.addresses where id = p_address_id and customer_id = c.id;
  if a.id is null then raise exception 'Choose an address'; end if;

  -- A new order replaces an older unpaid one, so that one person cannot hold stock again and again.
  for old_id in select id from public.orders where customer_id = c.id and status = 'awaiting_payment' order by id for update loop
    perform private.release_order(old_id);
    update public.orders set status = 'expired' where id = old_id;
  end loop;

  quote := private.price_order(c.id, p_items, a.pincode, p_coupon);
  if quote ->> 'problem' is not null then raise exception '%', quote ->> 'problem';
  elsif quote ->> 'coupon_problem' is not null then raise exception '%', quote ->> 'coupon_problem';
  elsif p_total_paise is distinct from (quote ->> 'total_paise')::bigint then raise exception 'The price has changed. Check the new total and try again';
  elsif p_method = 'cod' and not (quote ->> 'cod')::boolean then raise exception 'Cash on delivery is not possible for this order';
  elsif p_method not in ('razorpay', 'cod') then raise exception 'Choose how to pay';
  end if;

  insert into public.orders (request_id, customer_id, channel, payment_method, ship_name, ship_phone, ship_line1, ship_line2, ship_city, ship_state,
    ship_pincode, delivery_paise, expected_on, created_by)
  values (p_request_id, c.id, p_channel, p_method, a.name, a.phone, a.line1, a.line2, a.city, a.state, a.pincode, (quote ->> 'delivery_paise')::bigint,
    greatest((quote ->> 'expected_on')::date, (quote ->> 'made_to_order_expected_on')::date), p_user_id)
  returning * into o;
  insert into public.order_items (order_id, pack_size_id, quantity)
  select o.id, i.pack, i.quantity from jsonb_to_recordset(p_items) i (pack bigint, quantity int) order by i.pack;
  if quote ->> 'coupon_id' is not null then
    insert into public.coupon_uses (order_id, coupon_id, customer_id, discount_paise)
    values (o.id, (quote ->> 'coupon_id')::bigint, c.id, (quote ->> 'discount_paise')::bigint);
  end if;
  perform public.hold_stock(o.id);

  if p_method = 'cod' then
    insert into public.payments (order_id, method, amount_paise) values (o.id, 'cod', p_total_paise);
    perform public.confirm_order(o.id);
  end if;
  select * into strict o from public.orders where id = o.id;
  if o.total_paise <> p_total_paise then raise exception 'The price has changed. Check the new total and try again'; end if;
  return private.order_reply(o);
end $$;

-- What was ordered leaves the saved cart, even if the customer closed the page.
create function private.empty_cart() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.cart_items where customer_id = new.customer_id and pack_size_id in (select pack_size_id from public.order_items where order_id = new.id);
  return null;
end $$;
create trigger empty_cart after update of status on public.orders for each row
  when (new.status = 'confirmed' and old.status = 'awaiting_payment') execute function private.empty_cart();

-- Saves the Razorpay order number. If two taps made two, the first one is kept and returned.
create function public.save_razorpay_order(p_order_id bigint, p_razorpay_order_id text) returns text
language plpgsql security definer set search_path = '' as $$
declare kept text;
begin
  insert into public.payments (order_id, method, amount_paise, razorpay_order_id)
  select id, 'razorpay', total_paise, p_razorpay_order_id from public.orders where id = p_order_id and status = 'awaiting_payment'
  on conflict (order_id) where status = 'created' do nothing;
  select razorpay_order_id into kept from public.payments where order_id = p_order_id and status = 'created';
  if kept is null then raise exception 'This order is not waiting for payment'; end if;
  return kept;
end $$;

-- Our server uses this to ask Razorpay about one customer's own order.
create function public.order_to_pay(p_user_id uuid, p_order_no text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.order_reply(o) from public.orders o join public.customers c on c.id = o.customer_id
  where o.order_no = p_order_no and c.user_id = p_user_id
$$;

-- The customer gives up an unpaid order, so its stock is free at once.
create function private.drop_unpaid_order(p_order_no text) returns void
language plpgsql security definer set search_path = '' as $$
declare found_id bigint;
begin
  select id into found_id from public.orders
  where order_no = p_order_no and customer_id = private.my_customer_id() and status = 'awaiting_payment' for update;
  if found_id is null then raise exception 'This order is not waiting for payment'; end if;
  perform private.release_order(found_id);
  update public.orders set status = 'expired' where id = found_id;
end $$;
create function public.drop_unpaid_order(p_order_no text) returns void
language sql set search_path = '' as $$ select private.drop_unpaid_order(p_order_no) $$;

-- Razorpay messages --------------------------------------------------------------

-- Our server calls this after checking the signature. A message that was handled before changes nothing.
-- If anything fails, nothing is saved and Razorpay sends the message again.
create function public.razorpay_event(p_event_id text, p_event jsonb) returns jsonb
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
  elsif kind in ('refund.processed', 'refund.failed') then
    update public.refunds set status = case kind when 'refund.processed' then 'sent' else 'failed' end
    where reference = back ->> 'id' and status = 'approved';
    result := kind;
  end if;
  update public.webhook_events set processed_at = now() where source = 'razorpay' and event_id = p_event_id;
  return jsonb_build_object('result', result, 'order_id', (select order_id from public.payments where razorpay_order_id = pay ->> 'order_id'));
end $$;

-- Reading an order -----------------------------------------------------------------

create function private.order_details(p_order_id bigint) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(o) - 'created_by' - 'customer_id' - 'email_sent_at' - 'request_id' || jsonb_build_object(
    'items', (select jsonb_agg(jsonb_build_object('id', i.id, 'pack', i.pack_size_id, 'name', i.product_name, 'label', i.pack_label, 'quantity', i.quantity, 'hsn_code', i.hsn_code,
        'gst_percent', i.gst_percent, 'unit_price_paise', i.unit_price_paise, 'line_paise', i.line_paise, 'made_to_order', p.made_to_order, 'slug', p.slug,
        'batches', (select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'batch_no', b.batch_no, 'expires_on', b.expires_on, 'packs', ib.packs) order by b.expires_on), '[]')
          from public.order_item_batches ib join public.batches b on b.id = ib.batch_id where ib.order_item_id = i.id and o.status not in ('awaiting_payment', 'expired'))
      ) order by i.id) from public.order_items i join public.pack_sizes z on z.id = i.pack_size_id join public.products p on p.id = z.product_id where i.order_id = o.id),
    'coupon', (select c.code from public.coupon_uses u join public.coupons c on c.id = u.coupon_id where u.order_id = o.id),
    'payment', (select jsonb_build_object('method', y.method, 'status', y.status, 'paid_at', y.paid_at) from public.payments y where y.order_id = o.id
      order by y.status = 'paid' desc, y.id desc limit 1))
  from public.orders o where o.id = p_order_id
$$;

create function private.my_order(p_order_no text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select private.order_details(id) from public.orders where order_no = p_order_no and customer_id = private.my_customer_id()
$$;
create function public.my_order(p_order_no text) returns jsonb
language sql stable set search_path = '' as $$ select private.my_order(p_order_no) $$;

-- Gives the details for the confirmation email once. If sending fails, our server gives the turn back.
create function public.take_order_email(p_order_id bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare o public.orders;
begin
  update public.orders set email_sent_at = now() where id = p_order_id and email_sent_at is null and invoice_no is not null returning * into o;
  if o.id is null then return null; end if;
  return private.order_details(o.id) || jsonb_build_object('email', (select email from public.customers where id = o.customer_id),
    'support_email', (select support_email from public.shop_settings), 'support_phone', (select phone from public.shop_settings));
end $$;

-- Access ---------------------------------------------------------------------------

revoke all on function private.empty_cart, private.delivery_fee, private.check_coupon, private.price_order, private.quote_order, private.order_reply, private.drop_unpaid_order,
  private.order_details, private.my_order, public.quote_order, public.place_order, public.save_razorpay_order, public.order_to_pay, public.drop_unpaid_order,
  public.razorpay_event, public.my_order, public.take_order_email from public, anon, authenticated, service_role;
grant execute on function private.quote_order, private.drop_unpaid_order, private.my_order, public.quote_order, public.drop_unpaid_order, public.my_order
  to authenticated;
grant execute on function public.place_order, public.save_razorpay_order, public.order_to_pay, public.razorpay_event, public.take_order_email to service_role;
