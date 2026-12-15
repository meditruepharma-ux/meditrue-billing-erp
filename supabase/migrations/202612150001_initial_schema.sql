-- Meditrue ERP — Supabase/PostgreSQL foundation
-- Apply ONLY to a new Supabase project. Never run against an existing production database.
begin;

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'admin' check (role in ('admin')),
  active boolean not null default false,
  created_at timestamptz not null default now()
);

create or replace function public.is_active_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.user_id = auth.uid() and p.role = 'admin' and p.active = true
  );
$$;

revoke all on function public.is_active_admin() from public;
grant execute on function public.is_active_admin() to authenticated;

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  pack text not null,
  hsn text,
  gst_rate numeric(5,2) not null default 5 check (gst_rate between 0 and 100),
  mrp numeric(14,2) not null default 0 check (mrp >= 0),
  pts numeric(14,2) not null default 0 check (pts >= 0),
  min_sell numeric(14,2) not null default 0 check (min_sell >= 0),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_costs (
  product_id uuid primary key references public.products(id),
  purchase_cost numeric(14,4) not null check (purchase_cost >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  firm text not null,
  category text not null check (category in ('Doctor','Medical shop','Hospital','Other')),
  phone text,
  gstin text,
  address text,
  state text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  gstin text,
  address text,
  created_at timestamptz not null default now()
);

create table if not exists public.stock_batches (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id),
  batch_no text not null,
  expiry_month date not null,
  billed_qty integer not null check (billed_qty >= 0),
  free_qty integer not null default 0 check (free_qty >= 0),
  available_qty integer not null check (available_qty >= 0),
  purchase_rate numeric(14,4) not null check (purchase_rate >= 0),
  supplier_id uuid references public.suppliers(id),
  supplier_invoice text,
  purchase_date date not null,
  created_at timestamptz not null default now(),
  unique(product_id, batch_no, expiry_month)
);

create table if not exists public.purchases (
  id uuid primary key default gen_random_uuid(),
  supplier_id uuid references public.suppliers(id),
  supplier_name text not null,
  supplier_invoice text not null,
  purchase_date date not null,
  total_value numeric(14,2) not null default 0 check (total_value >= 0),
  notes text,
  created_at timestamptz not null default now()
);

create table if not exists public.purchase_items (
  id uuid primary key default gen_random_uuid(),
  purchase_id uuid not null references public.purchases(id) on delete restrict,
  product_id uuid not null references public.products(id),
  batch_id uuid not null references public.stock_batches(id),
  billed_qty integer not null check (billed_qty > 0),
  free_qty integer not null default 0 check (free_qty >= 0),
  purchase_rate numeric(14,4) not null check (purchase_rate >= 0),
  line_value numeric(14,2) not null check (line_value >= 0)
);

create table if not exists public.invoice_sequences (
  financial_year text primary key,
  last_number bigint not null default 0 check (last_number >= 0)
);

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_no text not null unique,
  invoice_date date not null,
  customer_id uuid not null references public.customers(id),
  firm_snapshot text not null,
  place_of_supply text,
  taxable_total numeric(14,2) not null check (taxable_total >= 0),
  gst_total numeric(14,2) not null check (gst_total >= 0),
  grand_total numeric(14,2) not null check (grand_total >= 0),
  gross_profit numeric(14,2) not null default 0,
  status text not null default 'posted' check (status in ('draft','posted','cancelled')),
  created_at timestamptz not null default now()
);

create table if not exists public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  product_id uuid not null references public.products(id),
  product_name_snapshot text not null,
  batch_id uuid references public.stock_batches(id),
  batch_no_snapshot text,
  qty integer not null check (qty > 0),
  free_qty integer not null default 0 check (free_qty >= 0),
  rate numeric(14,2) not null check (rate >= 0),
  discount_pct numeric(5,2) not null default 0 check (discount_pct between 0 and 100),
  taxable numeric(14,2) not null check (taxable >= 0),
  gst_rate numeric(5,2) not null check (gst_rate between 0 and 100),
  gst_amount numeric(14,2) not null check (gst_amount >= 0),
  cost_value numeric(14,2) not null default 0 check (cost_value >= 0),
  gross_profit numeric(14,2) not null default 0
);

create table if not exists public.receipts (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  firm_snapshot text not null,
  receipt_date date not null,
  amount numeric(14,2) not null check (amount > 0),
  mode text not null,
  reference_note text,
  created_at timestamptz not null default now()
);

create table if not exists public.receipt_allocations (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references public.receipts(id) on delete restrict,
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  amount numeric(14,2) not null check (amount > 0),
  created_at timestamptz not null default now(),
  unique(receipt_id, invoice_id)
);

create table if not exists public.stock_ledger (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id),
  batch_id uuid references public.stock_batches(id),
  movement_type text not null check (movement_type in ('PURCHASE_IN','SALE_OUT','SALES_RETURN','PURCHASE_RETURN','ADJUSTMENT')),
  quantity_delta integer not null check (quantity_delta <> 0),
  reference_type text not null,
  reference_id uuid,
  note text,
  created_at timestamptz not null default now()
);

create table if not exists public.company_settings (
  setting_key text primary key,
  setting_value jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date date not null,
  category text not null,
  description text,
  amount numeric(14,2) not null check (amount >= 0),
  created_at timestamptz not null default now()
);

create index if not exists stock_batches_product_expiry_idx
  on public.stock_batches(product_id, expiry_month, available_qty);
create index if not exists invoices_customer_date_idx
  on public.invoices(customer_id, invoice_date);
create index if not exists invoices_date_idx on public.invoices(invoice_date);
create index if not exists receipts_customer_date_idx
  on public.receipts(customer_id, receipt_date);
create index if not exists stock_ledger_product_date_idx
  on public.stock_ledger(product_id, created_at);

-- All business records are private to an explicitly activated administrator.
alter table public.profiles enable row level security;
drop policy if exists "profile self read" on public.profiles;
create policy "profile self read" on public.profiles
  for select to authenticated using (user_id = auth.uid() or public.is_active_admin());
-- No client insert/update/delete policy for profiles. Bootstrap the first admin
-- using the SQL editor after creating the Auth user.

do $$
declare t text;
begin
  foreach t in array array[
    'products','product_costs','customers','suppliers','stock_batches',
    'purchases','purchase_items','invoice_sequences','invoices','invoice_items',
    'receipts','receipt_allocations','stock_ledger','company_settings','expenses'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_admin_all', t);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_active_admin()) with check (public.is_active_admin())',
      t || '_admin_all', t);
  end loop;
end $$;

revoke all on all tables in schema public from anon;
grant select, insert, update, delete on all tables in schema public to authenticated;

commit;
