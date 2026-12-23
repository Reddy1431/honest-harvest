-- All tables. The design is explained in docs/DATABASE.md.
-- Money is in paise and weight is in grams, always as whole numbers.
-- Row level security is switched on in the "access" migration.

create schema private; -- helper functions that the browser cannot call by name

-- People ---------------------------------------------------------------------

create table public.customers (
  id bigint generated always as identity primary key,
  user_id uuid unique references auth.users on delete set null, -- empty for phone, WhatsApp and counter customers
  name text,
  phone text,
  email text,
  cod_blocked boolean not null default false,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  constraint phone_needed_without_login check (user_id is not null or phone is not null or deleted_at is not null)
);

create table public.addresses (
  id bigint generated always as identity primary key,
  customer_id bigint not null references public.customers,
  name text not null,
  phone text not null,
  line1 text not null,
  line2 text,
  city text not null,
  state text not null,
  pincode text not null check (pincode ~ '^[1-9][0-9]{5}$'),
  created_at timestamptz not null default now()
);

create table public.admin_roles (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users on delete cascade,
  role text not null check (role in ('owner', 'sourcing', 'quality', 'packing')),
  created_at timestamptz not null default now(),
  unique (user_id, role)
);

-- Products -------------------------------------------------------------------

create table public.categories (
  id bigint generated always as identity primary key,
  name text not null unique,
  slug text not null unique,
  we_buy text not null,
  we_reject text not null,
  rule_settled boolean not null default false,
  sort_order int not null
);

create table public.products (
  id bigint generated always as identity primary key,
  category_id bigint not null references public.categories,
  name text not null,
  slug text not null unique,
  description text not null default '',
  ingredients text not null default '',
  photos text[] not null default '{}',
  hsn_code text check (hsn_code ~ '^([0-9]{4}|[0-9]{6}|[0-9]{8})$'),
  gst_percent numeric(4, 2) check (gst_percent between 0 and 40),
  made_to_order boolean not null default false,
  is_sample boolean not null default false,
  status text not null default 'draft' check (status in ('draft', 'live', 'hidden')),
  created_at timestamptz not null default now()
);

create table public.pack_sizes (
  id bigint generated always as identity primary key,
  product_id bigint not null references public.products,
  label text not null,
  price_paise bigint not null check (price_paise > 0),
  mrp_paise bigint not null,
  net_weight_g int not null check (net_weight_g > 0),
  packed_weight_g int not null,
  low_stock_at int not null default 0 check (low_stock_at >= 0),
  active boolean not null default true,
  unique (product_id, label),
  constraint price_not_above_mrp check (price_paise <= mrp_paise),
  constraint packed_not_below_net check (packed_weight_g >= net_weight_g)
);

-- Buying and quality ---------------------------------------------------------

create table public.suppliers (
  id bigint generated always as identity primary key,
  name text not null,
  kind text not null check (kind in ('farmer', 'fpo', 'maker')),
  phone text,
  village text,
  mandal text not null,
  district text not null,
  state text not null,
  fssai_number text check (fssai_number ~ '^[0-9]{14}$'),
  visited_on date,
  documents text[] not null default '{}',
  show_name boolean not null default false, -- true only if the supplier agrees
  active boolean not null default true,
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);

create table public.purchases (
  id bigint generated always as identity primary key,
  supplier_id bigint not null references public.suppliers,
  product_id bigint not null references public.products,
  bought_by uuid not null default auth.uid() references auth.users,
  bought_on date not null,
  place text,
  quantity_g bigint not null check (quantity_g > 0),
  price_paise_per_kg bigint not null check (price_paise_per_kg > 0),
  total_paise bigint generated always as (round(quantity_g::numeric * price_paise_per_kg / 1000)) stored,
  status text not null default 'agreed' check (status in ('agreed', 'received', 'cancelled')),
  paid_paise bigint not null default 0 check (paid_paise >= 0),
  paid_on date,
  paid_by_method text check (paid_by_method in ('bank', 'upi')),
  paid_reference text,
  created_at timestamptz not null default now(),
  unique (id, product_id),
  constraint payment_needs_details check (
    paid_paise = 0 or (paid_on is not null and paid_by_method is not null and paid_reference is not null)
  )
);

create sequence public.batch_no_seq;

create table public.batches (
  id bigint generated always as identity primary key,
  batch_no text not null unique default 'HH' || lpad(nextval('public.batch_no_seq')::text, 6, '0'),
  purchase_id bigint not null,
  product_id bigint not null,
  received_on date not null,
  made_on date, -- harvest or making date
  expires_on date,
  received_g bigint not null check (received_g > 0),
  packed_g bigint not null default 0 check (packed_g >= 0),
  wasted_g bigint not null default 0 check (wasted_g >= 0), -- loose food lost before packing
  location text,
  status text not null default 'waiting' check (status in ('waiting', 'passed', 'failed', 'stopped')),
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  foreign key (purchase_id, product_id) references public.purchases (id, product_id),
  constraint packed_and_wasted_within_received check (packed_g + wasted_g <= received_g),
  constraint expiry_after_making check (expires_on > made_on)
);

create table public.quality_checks (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('sample', 'batch', 'lab')),
  product_id bigint not null references public.products,
  supplier_id bigint references public.suppliers,
  batch_id bigint references public.batches,
  smell_ok boolean,
  moisture_ok boolean,
  dirt_ok boolean,
  colour_ok boolean,
  weight_ok boolean,
  lab_name text,
  lab_report text, -- file path
  result text not null check (result in ('passed', 'failed', 'stopped')),
  reason text,
  decided_by uuid not null default auth.uid() references auth.users,
  created_at timestamptz not null default now(),
  constraint batch_check_needs_batch check (batch_id is not null or (kind <> 'batch' and result <> 'stopped')),
  constraint lab_check_needs_report check (kind <> 'lab' or (lab_name is not null and lab_report is not null)),
  constraint bad_result_needs_reason check (result = 'passed' or coalesce(trim(reason), '') <> ''),
  constraint sample_has_no_batch check (kind <> 'sample' or batch_id is null),
  constraint batch_pass_needs_all_checks check (
    kind <> 'batch' or result <> 'passed'
    or (smell_ok and moisture_ok and dirt_ok and colour_ok and weight_ok) is true
  )
);

-- Selling --------------------------------------------------------------------

create table public.cart_items (
  customer_id bigint not null references public.customers,
  pack_size_id bigint not null references public.pack_sizes,
  quantity int not null check (quantity between 1 and 50),
  added_at timestamptz not null default now(),
  primary key (customer_id, pack_size_id)
);

create sequence public.order_no_seq start 1001;

create table public.orders (
  id bigint generated always as identity primary key,
  order_no text not null unique default 'HH-' || nextval('public.order_no_seq'),
  customer_id bigint not null references public.customers,
  channel text not null check (channel in ('web', 'app', 'phone', 'whatsapp', 'counter')),
  payment_method text not null check (payment_method in ('razorpay', 'cod', 'cash', 'upi')),
  status text not null default 'awaiting_payment'
    check (status in ('awaiting_payment', 'confirmed', 'shipped', 'delivered', 'expired', 'cancelled')),
  hold_expires_at timestamptz not null default now() + interval '15 minutes',
  ship_name text,
  ship_phone text,
  ship_line1 text,
  ship_line2 text,
  ship_city text,
  ship_state text,
  ship_pincode text check (ship_pincode ~ '^[1-9][0-9]{5}$'),
  items_paise bigint not null default 0 check (items_paise >= 0),
  discount_paise bigint not null default 0 check (discount_paise >= 0),
  delivery_paise bigint not null default 0 check (delivery_paise >= 0),
  total_paise bigint generated always as (items_paise - discount_paise + delivery_paise) stored,
  expected_on date,
  invoice_no text unique,
  invoiced_on date,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  unique (id, customer_id),
  constraint discount_within_items check (discount_paise <= items_paise),
  constraint address_needed_for_delivery check (
    channel = 'counter' or (ship_name is not null and ship_phone is not null and ship_line1 is not null
      and ship_city is not null and ship_state is not null and ship_pincode is not null)
  )
);

create table public.shipments (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders,
  status text not null default 'preparing'
    check (status in ('preparing', 'dispatched', 'delivered', 'refused', 'returned', 'lost')),
  courier text,
  tracking_no text unique,
  label_file text,
  packed_weight_g int check (packed_weight_g > 0),
  expected_on date,
  return_reason text,
  created_at timestamptz not null default now(),
  unique (id, order_id)
);

create table public.order_items (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders,
  pack_size_id bigint not null references public.pack_sizes,
  shipment_id bigint,
  quantity int not null check (quantity between 1 and 50),
  -- Copied from the product by the database, so later changes do not affect old orders.
  product_name text not null,
  pack_label text not null,
  hsn_code text not null,
  gst_percent numeric(4, 2) not null,
  unit_price_paise bigint not null,
  line_paise bigint generated always as (unit_price_paise * quantity) stored,
  unique (order_id, pack_size_id),
  foreign key (shipment_id, order_id) references public.shipments (id, order_id)
);

create table public.order_item_batches (
  order_item_id bigint not null references public.order_items,
  batch_id bigint not null references public.batches,
  packs int not null check (packs > 0),
  primary key (order_item_id, batch_id)
);

create table public.payments (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.orders,
  method text not null check (method in ('razorpay', 'cod', 'cash', 'upi')),
  amount_paise bigint not null check (amount_paise > 0),
  status text not null default 'created' check (status in ('created', 'paid', 'failed', 'refund_due')),
  razorpay_order_id text unique,
  razorpay_payment_id text unique,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  constraint razorpay_needs_order_id check (method <> 'razorpay' or razorpay_order_id is not null)
);
create unique index one_paid_payment_per_order on public.payments (order_id) where status = 'paid';

create table public.webhook_events (
  id bigint generated always as identity primary key,
  source text not null check (source in ('razorpay', 'shiprocket')),
  event_id text not null,
  payload jsonb not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (source, event_id)
);

create table public.complaints (
  id bigint generated always as identity primary key,
  order_item_id bigint not null references public.order_items,
  batch_id bigint references public.batches,
  problem text not null check (problem in ('spoiled', 'damaged', 'leaking', 'wrong', 'missing', 'illness')),
  message text not null default '',
  photos text[] not null default '{}',
  status text not null default 'open' check (status in ('open', 'approved', 'declined')),
  decision_reason text,
  fault text check (fault in ('us', 'courier', 'supplier')),
  created_at timestamptz not null default now(),
  constraint decision_needs_reason check (status = 'open' or coalesce(trim(decision_reason), '') <> '')
);

create table public.refunds (
  id bigint generated always as identity primary key,
  payment_id bigint not null references public.payments,
  complaint_id bigint references public.complaints,
  amount_paise bigint not null check (amount_paise > 0),
  reason text not null check (trim(reason) <> ''),
  status text not null default 'requested' check (status in ('requested', 'approved', 'sent', 'failed', 'declined')),
  paid_by_method text check (paid_by_method in ('original', 'upi', 'bank')),
  reference text unique,
  created_at timestamptz not null default now(),
  constraint sent_needs_details check (status <> 'sent' or (paid_by_method is not null and reference is not null))
);

create table public.coupons (
  id bigint generated always as identity primary key,
  code text not null unique check (code = upper(code) and code ~ '^[A-Z0-9]{3,20}$'),
  percent_off int check (percent_off between 1 and 100),
  amount_off_paise bigint check (amount_off_paise > 0),
  max_discount_paise bigint check (max_discount_paise > 0),
  min_order_paise bigint not null default 0 check (min_order_paise >= 0),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  max_uses int check (max_uses > 0),
  max_uses_per_customer int not null default 1 check (max_uses_per_customer > 0),
  active boolean not null default true,
  constraint one_kind_of_discount check (num_nonnulls(percent_off, amount_off_paise) = 1)
);

create table public.coupon_uses (
  order_id bigint primary key,
  coupon_id bigint not null references public.coupons,
  customer_id bigint not null references public.customers,
  discount_paise bigint not null check (discount_paise > 0),
  used_at timestamptz not null default now(),
  foreign key (order_id, customer_id) references public.orders (id, customer_id)
);

-- Stock ----------------------------------------------------------------------

create table public.pack_stock (
  batch_id bigint not null references public.batches,
  pack_size_id bigint not null references public.pack_sizes,
  available int not null default 0 check (available >= 0),
  held int not null default 0 check (held >= 0),
  awaiting_check int not null default 0 check (awaiting_check >= 0), -- returned, not yet checked
  primary key (batch_id, pack_size_id)
);

create table public.stock_movements (
  id bigint generated always as identity primary key,
  batch_id bigint not null references public.batches,
  pack_size_id bigint not null references public.pack_sizes,
  kind text not null check (kind in (
    'packed', 'held', 'released', 'sold', 'wasted', 'corrected', 'returned', 'return_passed', 'return_failed'
  )),
  packs int not null,
  order_id bigint references public.orders,
  reason text,
  made_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  constraint packs_not_zero check (packs > 0 or (kind = 'corrected' and packs < 0)),
  constraint movement_needs_reason check (
    kind in ('packed', 'held', 'released', 'sold', 'returned') or coalesce(trim(reason), '') <> ''
  )
);

-- Control --------------------------------------------------------------------

create table public.activity_history (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid,
  table_name text not null,
  row_id bigint not null,
  action text not null,
  changes jsonb not null
);

create table public.shop_settings (
  id int primary key default 1 check (id = 1), -- only one row
  delivery_paise_per_kg bigint check (delivery_paise_per_kg >= 0),
  cod_max_paise bigint check (cod_max_paise >= 0),
  complaint_days int check (complaint_days > 0)
);
insert into public.shop_settings default values;

-- Counter for invoice numbers. A normal sequence would leave gaps.
create table private.invoice_counters (
  year text primary key,
  last_no int not null
);

-- Indexes for links between tables and for common searches -------------------

create index on public.addresses (customer_id);
create index on public.products (category_id);
create index on public.purchases (supplier_id);
create index on public.purchases (product_id);
create index on public.batches (purchase_id, product_id);
create index on public.batches (product_id, expires_on);
create index on public.quality_checks (product_id);
create index on public.quality_checks (batch_id);
create index on public.quality_checks (supplier_id);
create index on public.cart_items (pack_size_id);
create index on public.orders (customer_id, created_at desc);
create index orders_waiting on public.orders (hold_expires_at) where status = 'awaiting_payment';
create index on public.shipments (order_id);
create index on public.order_items (pack_size_id);
create index on public.order_items (shipment_id);
create index on public.order_item_batches (batch_id);
create index on public.payments (order_id);
create index on public.complaints (order_item_id);
create index on public.complaints (batch_id);
create index on public.refunds (payment_id);
create index on public.refunds (complaint_id);
create index on public.coupon_uses (coupon_id, customer_id);
create index on public.coupon_uses (customer_id);
create index on public.pack_stock (pack_size_id);
create index on public.stock_movements (batch_id, pack_size_id);
create index on public.stock_movements (order_id);
create index on public.activity_history (table_name, row_id);
