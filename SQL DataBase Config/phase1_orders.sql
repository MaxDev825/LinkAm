-- LINKAM PHASE 1: ORDER MANAGEMENT
-- Run this entire script in Supabase Dashboard > SQL Editor.
-- Keeps the existing stores.whatsapp column for backwards compatibility,
-- but makes it optional because LinkAm no longer uses WhatsApp for orders.

alter table public.stores alter column whatsapp drop not null;

create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  order_number text not null unique default ('LA-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))),
  store_id uuid not null references public.stores(id) on delete cascade,
  customer_name text not null,
  customer_phone text not null,
  delivery_address text not null,
  subtotal numeric(12,2) not null check (subtotal >= 0),
  delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0),
  total numeric(12,2) not null check (total >= 0),
  status text not null default 'Pending'
    check (status in ('Pending','Confirmed','Processing','Shipped','Delivered','Cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.order_items (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  unit_price numeric(12,2) not null check (unit_price >= 0),
  quantity integer not null check (quantity > 0),
  line_total numeric(12,2) not null check (line_total >= 0),
  created_at timestamptz not null default now()
);

create index if not exists orders_store_created_idx
  on public.orders(store_id, created_at desc);
create index if not exists order_items_order_idx
  on public.order_items(order_id);

alter table public.orders enable row level security;
alter table public.order_items enable row level security;

-- Only the owner of a store can read its orders and order-item snapshots.
drop policy if exists "Store owners can read their orders" on public.orders;
create policy "Store owners can read their orders"
  on public.orders for select to authenticated
  using (exists (
    select 1 from public.stores s
    where s.id = orders.store_id and s.owner_id = auth.uid()
  ));

drop policy if exists "Store owners can update their orders" on public.orders;
create policy "Store owners can update their orders"
  on public.orders for update to authenticated
  using (exists (
    select 1 from public.stores s
    where s.id = orders.store_id and s.owner_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.stores s
    where s.id = orders.store_id and s.owner_id = auth.uid()
  ));

drop policy if exists "Store owners can read their order items" on public.order_items;
create policy "Store owners can read their order items"
  on public.order_items for select to authenticated
  using (exists (
    select 1
    from public.orders o
    join public.stores s on s.id = o.store_id
    where o.id = order_items.order_id and s.owner_id = auth.uid()
  ));

-- No direct anonymous INSERT/SELECT policies are created. Customers submit
-- orders through this validated function; customer personal data stays private.
create or replace function public.create_store_order(
  p_store_slug text,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_items jsonb
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_store_id uuid;
  v_order_id uuid;
  v_order_number text;
  v_item jsonb;
  v_product_id uuid;
  v_quantity integer;
  v_product_name text;
  v_price numeric(12,2);
  v_subtotal numeric(12,2) := 0;
  v_line_total numeric(12,2);
  v_item_count integer := 0;
begin
  if coalesce(length(trim(p_customer_name)), 0) < 2 or length(trim(p_customer_name)) > 120 then
    raise exception 'Please enter a valid customer name.';
  end if;
  if coalesce(length(trim(p_customer_phone)), 0) < 7 or length(trim(p_customer_phone)) > 30 then
    raise exception 'Please enter a valid phone number.';
  end if;
  if coalesce(length(trim(p_delivery_address)), 0) < 5 or length(trim(p_delivery_address)) > 1000 then
    raise exception 'Please enter a valid delivery address.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 50 then
    raise exception 'Your cart is empty or contains too many items.';
  end if;

  select id into v_store_id
  from public.stores
  where slug = trim(p_store_slug) and is_published = true
  limit 1;
  if v_store_id is null then
    raise exception 'This store is unavailable.';
  end if;

  -- Validate every product and calculate prices from Supabase, never from the browser.
  for v_item in select value from jsonb_array_elements(p_items)
  loop
    begin
      v_product_id := (v_item->>'product_id')::uuid;
      v_quantity := (v_item->>'quantity')::integer;
    exception when others then
      raise exception 'One of the cart items is invalid.';
    end;
    if v_quantity is null or v_quantity < 1 or v_quantity > 100 then
      raise exception 'Product quantities must be between 1 and 100.';
    end if;

    select name, price into v_product_name, v_price
    from public.products
    where id = v_product_id and store_id = v_store_id;
    if not found then
      raise exception 'A product in your cart is no longer available in this store.';
    end if;
    v_subtotal := v_subtotal + (v_price * v_quantity);
    v_item_count := v_item_count + 1;
  end loop;

  insert into public.orders (
    store_id, customer_name, customer_phone, delivery_address,
    subtotal, delivery_fee, total, status
  ) values (
    v_store_id, trim(p_customer_name), trim(p_customer_phone), trim(p_delivery_address),
    v_subtotal, 0, v_subtotal, 'Pending'
  ) returning id, order_number into v_order_id, v_order_number;

  for v_item in select value from jsonb_array_elements(p_items)
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_quantity := (v_item->>'quantity')::integer;
    select name, price into v_product_name, v_price
    from public.products
    where id = v_product_id and store_id = v_store_id;
    v_line_total := v_price * v_quantity;
    insert into public.order_items (
      order_id, product_id, product_name, unit_price, quantity, line_total
    ) values (
      v_order_id, v_product_id, v_product_name, v_price, v_quantity, v_line_total
    );
  end loop;

  return v_order_number;
end;
$$;

revoke all on function public.create_store_order(text,text,text,text,jsonb) from public;
grant execute on function public.create_store_order(text,text,text,text,jsonb) to anon, authenticated;

-- Keep updated_at current when a vendor changes order status.
create or replace function public.set_order_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists set_orders_updated_at on public.orders;
create trigger set_orders_updated_at
before update on public.orders
for each row execute function public.set_order_updated_at();
