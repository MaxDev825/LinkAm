-- LinkAm Delivery Partner Upgrade - Step 1
-- Additive migration. Does NOT modify Phase 1 orders, order_items,
-- or public.create_store_order(...).
-- Run after phase2_delivery_foundation.sql.

create extension if not exists pgcrypto;

-- Business-name login accounts. The internal alias email is never shown to partners.
create table if not exists public.delivery_partner_accounts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  business_name text not null check (length(trim(business_name)) between 2 and 120),
  normalized_business_name text not null unique,
  auth_email text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.delivery_partner_accounts enable row level security;

drop policy if exists "Partners can read their own account" on public.delivery_partner_accounts;
create policy "Partners can read their own account"
on public.delivery_partner_accounts
for select to authenticated
using (user_id = auth.uid());

-- The Edge Function uses the service role for account creation and lookup.
-- No browser insert/update policy is intentionally provided.

alter table public.delivery_partner_applications
  alter column email drop not null;

alter table public.delivery_partner_applications
  add column if not exists logo_url text,
  add column if not exists approval_popup_seen_at timestamptz;

-- Enforce a website on new submissions and website edits. This trigger is
-- deliberately not fired by an admin status-only update, so older applications
-- with a blank website can still be reviewed after this migration.
create or replace function public.require_delivery_partner_website()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.website is null or length(trim(new.website)) = 0 then
    raise exception 'A business website is required.';
  end if;
  return new;
end;
$$;

drop trigger if exists delivery_partner_website_required
  on public.delivery_partner_applications;

create trigger delivery_partner_website_required
before insert or update of website
on public.delivery_partner_applications
for each row
execute function public.require_delivery_partner_website();

alter table public.delivery_companies
  add column if not exists phone text;

-- Replace the existing directory sync function so approved partner details,
-- including logo and phone, remain current when a partner updates their profile.
create or replace function public.sync_delivery_partner_directory()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'approved' then
    insert into public.delivery_companies (
      name, source_type, partner_application_id, website, description,
      logo_url, phone, is_active
    )
    values (
      new.business_name,
      'registered_partner',
      new.id,
      nullif(trim(coalesce(new.website, '')), ''),
      nullif(trim(coalesce(new.description, '')), ''),
      new.logo_url,
      new.phone,
      true
    )
    on conflict (partner_application_id)
    do update set
      name = excluded.name,
      website = excluded.website,
      description = excluded.description,
      logo_url = excluded.logo_url,
      phone = excluded.phone,
      is_active = true,
      updated_at = now();
  elsif new.status in ('rejected', 'suspended') then
    update public.delivery_companies
       set is_active = false,
           updated_at = now()
     where partner_application_id = new.id;
  end if;

  new.updated_at := now();
  if new.status is distinct from old.status then
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;

drop trigger if exists delivery_partner_directory_sync
  on public.delivery_partner_applications;

create trigger delivery_partner_directory_sync
before update of status, business_name, website, description, phone, logo_url
on public.delivery_partner_applications
for each row
execute function public.sync_delivery_partner_directory();

-- A partner can acknowledge their own approval notification. The client cannot
-- directly update this column through a broad table policy.
create or replace function public.acknowledge_delivery_partner_approval()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.delivery_partner_applications
     set approval_popup_seen_at = now(),
         updated_at = now()
   where user_id = auth.uid()
     and status = 'approved'
     and approval_popup_seen_at is null;
end;
$$;

revoke all on function public.acknowledge_delivery_partner_approval() from public;
grant execute on function public.acknowledge_delivery_partner_approval() to authenticated;

-- Public logo delivery; uploads are restricted to a folder named with the
-- authenticated user's UUID.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'delivery-partner-logos',
  'delivery-partner-logos',
  true,
  2097152,
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Public can view delivery partner logos" on storage.objects;
create policy "Public can view delivery partner logos"
on storage.objects for select
to public
using (bucket_id = 'delivery-partner-logos');

drop policy if exists "Partners can upload their own logo" on storage.objects;
create policy "Partners can upload their own logo"
on storage.objects for insert
to authenticated
with check (
  bucket_id = 'delivery-partner-logos'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Partners can update their own logo" on storage.objects;
create policy "Partners can update their own logo"
on storage.objects for update
to authenticated
using (
  bucket_id = 'delivery-partner-logos'
  and (storage.foldername(name))[1] = auth.uid()::text
)
with check (
  bucket_id = 'delivery-partner-logos'
  and (storage.foldername(name))[1] = auth.uid()::text
);

drop policy if exists "Partners can delete their own logo" on storage.objects;
create policy "Partners can delete their own logo"
on storage.objects for delete
to authenticated
using (
  bucket_id = 'delivery-partner-logos'
  and (storage.foldername(name))[1] = auth.uid()::text
);
