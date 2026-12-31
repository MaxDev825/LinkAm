-- LinkAm Coordinated Delivery Upgrade
-- Additive migration for partner profile settings, vendor service selection,
-- and customer checkout delivery snapshots. Does not replace or modify the
-- existing public.create_store_order(text,text,text,text,jsonb) function.
-- Run after phase2_delivery_foundation.sql and phase2_partner_upgrade_step1.sql.

-- Preserve delivery details on each order even if a provider is later edited.
alter table public.orders
  add column if not exists delivery_service_id uuid references public.store_delivery_services(id) on delete set null,
  add column if not exists delivery_provider_name text,
  add column if not exists delivery_provider_phone text;

create index if not exists orders_delivery_service_idx
  on public.orders(delivery_service_id)
  where delivery_service_id is not null;

alter table public.store_delivery_services
  add column if not exists delivery_contact_phone text;

-- Hide store configurations whose central provider has been deactivated or suspended.
drop policy if exists "Customers can view active services for published stores" on public.store_delivery_services;
create policy "Customers can view active services for published stores"
on public.store_delivery_services
for select
to anon, authenticated
using (
  is_active = true
  and exists (
    select 1 from public.stores s
    where s.id = store_delivery_services.store_id
      and s.is_published = true
  )
  and (
    delivery_company_id is null
    or exists (
      select 1 from public.delivery_companies dc
      where dc.id = store_delivery_services.delivery_company_id
        and dc.is_active = true
    )
  )
);

-- Partners can edit only the profile fields passed to this RPC. They cannot
-- change approval status, admin notes, ownership, or review metadata.
create or replace function public.update_delivery_partner_profile(
  p_contact_name text,
  p_phone text,
  p_website text,
  p_description text,
  p_service_types text[],
  p_vehicle_types text[],
  p_coverage_areas text[],
  p_logo_url text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Please sign in to update your delivery partner profile.';
  end if;
  if coalesce(length(trim(p_contact_name)), 0) < 2 or length(trim(p_contact_name)) > 120 then
    raise exception 'Enter a valid contact person name.';
  end if;
  if coalesce(length(trim(p_phone)), 0) < 7 or length(trim(p_phone)) > 40 then
    raise exception 'Enter a valid business phone number.';
  end if;
  if coalesce(length(trim(p_website)), 0) < 8 or length(trim(p_website)) > 300 then
    raise exception 'A valid business website is required.';
  end if;
  if p_service_types is null or cardinality(p_service_types) = 0 then
    raise exception 'Add at least one delivery service.';
  end if;
  if p_coverage_areas is null or cardinality(p_coverage_areas) = 0 then
    raise exception 'Add at least one coverage area.';
  end if;

  update public.delivery_partner_applications
     set contact_name = trim(p_contact_name),
         phone = trim(p_phone),
         website = trim(p_website),
         description = nullif(trim(coalesce(p_description, '')), ''),
         service_types = p_service_types,
         vehicle_types = coalesce(p_vehicle_types, '{}'),
         coverage_areas = p_coverage_areas,
         logo_url = nullif(trim(coalesce(p_logo_url, '')), ''),
         updated_at = now()
   where user_id = v_user_id
     and status = 'approved';

  if not found then
    raise exception 'An approved delivery partner application was not found for this account.';
  end if;
end;
$$;

revoke all on function public.update_delivery_partner_profile(text,text,text,text,text[],text[],text[],text) from public;
grant execute on function public.update_delivery_partner_profile(text,text,text,text,text[],text[],text[],text) to authenticated;

-- A separate checkout RPC keeps the original Phase 1 RPC intact. The delivery
-- fee and provider identity are read from Supabase, never trusted from browser input.
create or replace function public.create_store_order_with_delivery(
  p_store_slug text,
  p_customer_name text,
  p_customer_phone text,
  p_delivery_address text,
  p_items jsonb,
  p_delivery_service_id uuid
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
  v_delivery_fee numeric(12,2);
  v_provider_name text;
  v_provider_phone text;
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

  select s.delivery_fee,
         coalesce(dc.name, s.custom_company_name, 'Delivery provider'),
         coalesce(s.delivery_contact_phone, dc.phone)
    into v_delivery_fee, v_provider_name, v_provider_phone
    from public.store_delivery_services s
    left join public.delivery_companies dc on dc.id = s.delivery_company_id
   where s.id = p_delivery_service_id
     and s.store_id = v_store_id
     and s.is_active = true
     and (s.delivery_company_id is null or dc.is_active = true)
   limit 1;
  if not found then
    raise exception 'The selected delivery provider is no longer available for this store. Please refresh checkout.';
  end if;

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
  end loop;

  insert into public.orders (
    store_id, customer_name, customer_phone, delivery_address,
    subtotal, delivery_fee, total, status,
    delivery_service_id, delivery_provider_name, delivery_provider_phone
  ) values (
    v_store_id, trim(p_customer_name), trim(p_customer_phone), trim(p_delivery_address),
    v_subtotal, v_delivery_fee, v_subtotal + v_delivery_fee, 'Pending',
    p_delivery_service_id, v_provider_name, v_provider_phone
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

revoke all on function public.create_store_order_with_delivery(text,text,text,text,jsonb,uuid) from public;
grant execute on function public.create_store_order_with_delivery(text,text,text,text,jsonb,uuid) to anon, authenticated;
