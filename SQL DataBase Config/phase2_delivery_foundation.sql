-- LinkAm Phase 2 - Delivery Management Foundation
-- Additive migration: does not alter Phase 1 orders or create_store_order.
-- Run this in Supabase SQL Editor only after reviewing the README.

create extension if not exists pgcrypto;

-- Admin membership is managed only through the Supabase SQL Editor.
-- Do not add a client-side "make me admin" feature.
create table if not exists public.linkam_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.linkam_admins enable row level security;

drop policy if exists "Admins can read their own membership" on public.linkam_admins;
create policy "Admins can read their own membership"
on public.linkam_admins
for select
to authenticated
using (user_id = auth.uid());


create table if not exists public.delivery_partner_applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  business_name text not null check (length(trim(business_name)) >= 2),
  contact_name text not null check (length(trim(contact_name)) >= 2),
  email text not null,
  phone text not null,
  website text,
  description text,
  service_types text[] not null default '{}',
  vehicle_types text[] not null default '{}',
  coverage_areas text[] not null default '{}',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'suspended')),
  admin_note text,
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint delivery_partner_one_application_per_user unique (user_id)
);

create index if not exists delivery_partner_applications_status_idx
  on public.delivery_partner_applications(status, created_at desc);

alter table public.delivery_partner_applications enable row level security;

drop policy if exists "Partners can submit their own application" on public.delivery_partner_applications;
create policy "Partners can submit their own application"
on public.delivery_partner_applications
for insert
to authenticated
with check (user_id = auth.uid() and status = 'pending');

drop policy if exists "Partners and admins can view applications" on public.delivery_partner_applications;
create policy "Partners and admins can view applications"
on public.delivery_partner_applications
for select
to authenticated
using (
  user_id = auth.uid()
  or exists (
    select 1 from public.linkam_admins a
    where a.user_id = auth.uid()
  )
);

drop policy if exists "Admins can review applications" on public.delivery_partner_applications;
create policy "Admins can review applications"
on public.delivery_partner_applications
for update
to authenticated
using (
  exists (select 1 from public.linkam_admins a where a.user_id = auth.uid())
)
with check (
  exists (select 1 from public.linkam_admins a where a.user_id = auth.uid())
);


-- Unified directory: admin-added companies and approved registered partners.
create table if not exists public.delivery_companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) >= 2),
  source_type text not null default 'admin_added'
    check (source_type in ('admin_added', 'registered_partner')),
  partner_application_id uuid unique
    references public.delivery_partner_applications(id) on delete set null,
  website text,
  description text,
  logo_url text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists delivery_companies_active_name_idx
  on public.delivery_companies(is_active, name);

alter table public.delivery_companies enable row level security;

drop policy if exists "Public can view active delivery companies" on public.delivery_companies;
create policy "Public can view active delivery companies"
on public.delivery_companies
for select
to anon, authenticated
using (
  is_active = true
  or exists (select 1 from public.linkam_admins a where a.user_id = auth.uid())
);

drop policy if exists "Admins can add delivery companies" on public.delivery_companies;
create policy "Admins can add delivery companies"
on public.delivery_companies
for insert
to authenticated
with check (
  exists (select 1 from public.linkam_admins a where a.user_id = auth.uid())
);

drop policy if exists "Admins can update delivery companies" on public.delivery_companies;
create policy "Admins can update delivery companies"
on public.delivery_companies
for update
to authenticated
using (
  exists (select 1 from public.linkam_admins a where a.user_id = auth.uid())
)
with check (
  exists (select 1 from public.linkam_admins a where a.user_id = auth.uid())
);

drop policy if exists "Admins can delete delivery companies" on public.delivery_companies;
create policy "Admins can delete delivery companies"
on public.delivery_companies
for delete
to authenticated
using (
  exists (select 1 from public.linkam_admins a where a.user_id = auth.uid())
);


-- When an application is approved, it enters the same central directory.
-- Suspension/rejection makes it unavailable for new vendor selections.
create or replace function public.sync_delivery_partner_directory()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'approved' then
    insert into public.delivery_companies (
      name, source_type, partner_application_id, website, description, is_active
    )
    values (
      new.business_name,
      'registered_partner',
      new.id,
      nullif(trim(coalesce(new.website, '')), ''),
      nullif(trim(coalesce(new.description, '')), ''),
      true
    )
    on conflict (partner_application_id)
    do update set
      name = excluded.name,
      website = excluded.website,
      description = excluded.description,
      is_active = true,
      updated_at = now();

  elsif new.status in ('rejected', 'suspended') then
    update public.delivery_companies
       set is_active = false,
           updated_at = now()
     where partner_application_id = new.id;
  end if;

  new.updated_at := now();
  if new.status <> old.status then
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists delivery_partner_directory_sync
  on public.delivery_partner_applications;

create trigger delivery_partner_directory_sync
before update of status on public.delivery_partner_applications
for each row
execute function public.sync_delivery_partner_directory();


-- Vendor-configured delivery options. "Other" is store-specific and is
-- deliberately not inserted into the central delivery_companies directory.
create table if not exists public.store_delivery_services (
  id uuid primary key default gen_random_uuid(),
  store_id uuid not null references public.stores(id) on delete cascade,
  delivery_company_id uuid references public.delivery_companies(id) on delete restrict,
  custom_company_name text,
  delivery_fee numeric(12,2) not null default 0 check (delivery_fee >= 0),
  delivery_description text,
  coverage_areas text[] not null default '{}',
  estimated_delivery text,
  tracking_url text,
  instructions text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint store_delivery_service_company_choice check (
    (delivery_company_id is not null and nullif(trim(coalesce(custom_company_name, '')), '') is null)
    or
    (delivery_company_id is null and nullif(trim(coalesce(custom_company_name, '')), '') is not null)
  )
);

create index if not exists store_delivery_services_store_idx
  on public.store_delivery_services(store_id, is_active);

alter table public.store_delivery_services enable row level security;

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
);

drop policy if exists "Vendors can view their delivery services" on public.store_delivery_services;
create policy "Vendors can view their delivery services"
on public.store_delivery_services
for select
to authenticated
using (
  exists (
    select 1 from public.stores s
    where s.id = store_delivery_services.store_id
      and s.owner_id = auth.uid()
  )
);

drop policy if exists "Vendors can add delivery services to their stores" on public.store_delivery_services;
create policy "Vendors can add delivery services to their stores"
on public.store_delivery_services
for insert
to authenticated
with check (
  exists (
    select 1 from public.stores s
    where s.id = store_delivery_services.store_id
      and s.owner_id = auth.uid()
  )
);

drop policy if exists "Vendors can update their delivery services" on public.store_delivery_services;
create policy "Vendors can update their delivery services"
on public.store_delivery_services
for update
to authenticated
using (
  exists (
    select 1 from public.stores s
    where s.id = store_delivery_services.store_id
      and s.owner_id = auth.uid()
  )
)
with check (
  exists (
    select 1 from public.stores s
    where s.id = store_delivery_services.store_id
      and s.owner_id = auth.uid()
  )
);

drop policy if exists "Vendors can delete their delivery services" on public.store_delivery_services;
create policy "Vendors can delete their delivery services"
on public.store_delivery_services
for delete
to authenticated
using (
  exists (
    select 1 from public.stores s
    where s.id = store_delivery_services.store_id
      and s.owner_id = auth.uid()
  )
);

-- Intentionally not changing orders, order_items, or create_store_order here.
-- Checkout integration needs the exact existing Phase 1 function definition.
