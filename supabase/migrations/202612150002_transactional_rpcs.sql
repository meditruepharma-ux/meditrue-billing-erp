-- Meditrue ERP — transactional RPC layer
-- Apply only after 202612150001_initial_schema.sql in the NEW staging project.
-- All posting functions run atomically and require an active admin session.
begin;

-- A physical batch may arrive on multiple purchase invoices at different costs.
-- Keep each inward as a distinct stock batch row; FEFO still orders by expiry.
alter table public.stock_batches
  drop constraint if exists stock_batches_product_id_batch_no_expiry_month_key;
create index if not exists stock_batches_product_batch_expiry_idx
  on public.stock_batches(product_id, batch_no, expiry_month);

-- Effective per-strip cost includes free scheme quantity.
alter table public.stock_batches
  add column if not exists unit_cost numeric(14,4) not null default 0
  check (unit_cost >= 0);

-- A billed invoice line can have zero billed units when a batch supplied only free units.
alter table public.invoice_items
  drop constraint if exists invoice_items_qty_check;
alter table public.invoice_items
  add constraint invoice_items_qty_nonnegative_check check (qty >= 0);
alter table public.invoice_items
  drop constraint if exists invoice_items_billed_or_free_check;
alter table public.invoice_items
  add constraint invoice_items_billed_or_free_check check (qty + free_qty > 0);

create or replace function public.assert_active_admin()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.is_active_admin() then
    raise exception 'Active administrator access required' using errcode = '42501';
  end if;
end;
$$;

-- Purchase inward: purchase header, batch rows, purchase items and stock ledger
-- are committed together or not at all.
create or replace function public.post_purchase(p_payload jsonb)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_purchase_id uuid;
  v_supplier_id uuid;
  v_item jsonb;
  v_product_id uuid;
  v_batch_id uuid;
  v_billed integer;
  v_free integer;
  v_rate numeric(14,4);
  v_unit_cost numeric(14,4);
  v_line_value numeric(14,2);
  v_supplier_name text;
  v_supplier_invoice text;
  v_purchase_date date;
begin
  perform public.assert_active_admin();

  v_supplier_id := nullif(p_payload->>'supplier_id','')::uuid;
  v_supplier_name := nullif(trim(p_payload->>'supplier_name'),'');
  v_supplier_invoice := nullif(trim(p_payload->>'supplier_invoice'),'');
  v_purchase_date := nullif(p_payload->>'purchase_date','')::date;

  if v_supplier_name is null or v_supplier_invoice is null or v_purchase_date is null
     or jsonb_typeof(p_payload->'items') <> 'array'
     or jsonb_array_length(p_payload->'items') = 0 then
    raise exception 'Supplier, supplier invoice, purchase date and at least one item are required';
  end if;

  insert into public.purchases(supplier_id,supplier_name,supplier_invoice,purchase_date,total_value,notes)
  values (v_supplier_id,v_supplier_name,v_supplier_invoice,v_purchase_date,0,p_payload->>'notes')
  returning id into v_purchase_id;

  for v_item in select value from jsonb_array_elements(p_payload->'items')
  loop
    v_product_id := (v_item->>'product_id')::uuid;
    v_billed := (v_item->>'billed_qty')::integer;
    v_free := coalesce(nullif(v_item->>'free_qty','')::integer,0);
    v_rate := (v_item->>'purchase_rate')::numeric(14,4);

    if v_billed <= 0 or v_free < 0 or v_rate < 0
       or nullif(trim(v_item->>'batch_no'),'') is null
       or nullif(v_item->>'expiry_month','') is null then
      raise exception 'Invalid purchase item: positive billed quantity, nonnegative free quantity/rate, batch and expiry are required';
    end if;
    if not exists(select 1 from public.products where id=v_product_id and active=true) then
      raise exception 'Product not found or inactive: %', v_product_id;
    end if;

    v_unit_cost := case when v_billed + v_free > 0
      then round(v_rate * v_billed / (v_billed + v_free),4) else 0 end;
    v_line_value := round(v_billed * v_rate,2);

    insert into public.stock_batches(
      product_id,batch_no,expiry_month,billed_qty,free_qty,available_qty,
      purchase_rate,unit_cost,supplier_id,supplier_invoice,purchase_date
    ) values (
      v_product_id,trim(v_item->>'batch_no'),
      date_trunc('month',(v_item->>'expiry_month')::date)::date,
      v_billed,v_free,v_billed+v_free,v_rate,v_unit_cost,
      v_supplier_id,v_supplier_invoice,v_purchase_date
    ) returning id into v_batch_id;

    insert into public.purchase_items(
      purchase_id,product_id,batch_id,billed_qty,free_qty,purchase_rate,line_value
    ) values (
      v_purchase_id,v_product_id,v_batch_id,v_billed,v_free,v_rate,v_line_value
    );

    insert into public.stock_ledger(
      product_id,batch_id,movement_type,quantity_delta,reference_type,reference_id,note
    ) values (
      v_product_id,v_batch_id,'PURCHASE_IN',v_billed+v_free,'PURCHASE',v_purchase_id,
      'Purchase inward'
    );
  end loop;

  update public.purchases p
  set total_value = coalesce((
    select sum(pi.line_value) from public.purchase_items pi where pi.purchase_id=v_purchase_id
  ),0)
  where p.id=v_purchase_id;

  return v_purchase_id;
end;
$$;

-- Invoice posting: assigns billed and free strips to earliest-expiry batches,
-- locks stock rows, creates invoice number and writes all ledger movements atomically.
create or replace function public.post_invoice(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_invoice_id uuid;
  v_customer_id uuid;
  v_customer_name text;
  v_invoice_date date;
  v_fy_start integer;
  v_fy text;
  v_next bigint;
  v_invoice_no text;
  v_line jsonb;
  v_product_id uuid;
  v_product_name text;
  v_gst_rate numeric(5,2);
  v_qty integer;
  v_free integer;
  v_rate numeric(14,2);
  v_discount numeric(5,2);
  v_batch record;
  v_need integer;
  v_take integer;
  v_taxable numeric(14,2);
  v_tax numeric(14,2);
  v_cost numeric(14,2);
  v_total_taxable numeric(14,2) := 0;
  v_total_tax numeric(14,2) := 0;
  v_total_cost numeric(14,2) := 0;
  v_grand numeric(14,2);
  v_place text;
begin
  perform public.assert_active_admin();

  v_customer_id := (p_payload->>'customer_id')::uuid;
  v_invoice_date := (p_payload->>'invoice_date')::date;
  v_place := nullif(trim(p_payload->>'place_of_supply'),'');
  if v_invoice_date is null or jsonb_typeof(p_payload->'items') <> 'array'
     or jsonb_array_length(p_payload->'items') = 0 then
    raise exception 'Invoice date and at least one item are required';
  end if;

  select firm into v_customer_name from public.customers where id=v_customer_id;
  if v_customer_name is null then raise exception 'Customer not found'; end if;

  v_fy_start := extract(year from v_invoice_date)::integer;
  if extract(month from v_invoice_date) < 4 then v_fy_start := v_fy_start - 1; end if;
  v_fy := v_fy_start::text || '-' || right((v_fy_start+1)::text,2);

  insert into public.invoice_sequences(financial_year,last_number)
  values(v_fy,1)
  on conflict(financial_year) do update
    set last_number=public.invoice_sequences.last_number+1
  returning last_number into v_next;
  v_invoice_no := 'MT/' || v_fy || '/' || lpad(v_next::text,4,'0');

  insert into public.invoices(
    invoice_no,invoice_date,customer_id,firm_snapshot,place_of_supply,
    taxable_total,gst_total,grand_total,gross_profit,status
  ) values (
    v_invoice_no,v_invoice_date,v_customer_id,v_customer_name,v_place,0,0,0,0,'posted'
  ) returning id into v_invoice_id;

  for v_line in select value from jsonb_array_elements(p_payload->'items')
  loop
    v_product_id := (v_line->>'product_id')::uuid;
    v_qty := (v_line->>'qty')::integer;
    v_free := coalesce(nullif(v_line->>'free_qty','')::integer,0);
    v_rate := (v_line->>'rate')::numeric(14,2);
    v_discount := coalesce(nullif(v_line->>'discount_pct','')::numeric(5,2),0);

    if v_qty <= 0 or v_free < 0 or v_rate < 0 or v_discount < 0 or v_discount > 100 then
      raise exception 'Invalid invoice quantity, rate or discount';
    end if;

    select name,gst_rate into v_product_name,v_gst_rate
    from public.products where id=v_product_id and active=true;
    if v_product_name is null then raise exception 'Product not found or inactive: %',v_product_id; end if;

    -- Billed strips first, allocated FEFO. Each batch row is locked against concurrent invoices.
    v_need := v_qty;
    for v_batch in
      select id,available_qty,unit_cost,batch_no
      from public.stock_batches
      where product_id=v_product_id and available_qty>0 and expiry_month >= date_trunc('month',v_invoice_date)::date
      order by expiry_month,id
      for update
    loop
      exit when v_need=0;
      v_take := least(v_need,v_batch.available_qty);
      v_taxable := round(v_take*v_rate*(1-v_discount/100),2);
      v_tax := round(v_taxable*v_gst_rate/100,2);
      v_cost := round(v_take*v_batch.unit_cost,2);

      update public.stock_batches set available_qty=available_qty-v_take where id=v_batch.id;
      insert into public.invoice_items(
        invoice_id,product_id,product_name_snapshot,batch_id,batch_no_snapshot,
        qty,free_qty,rate,discount_pct,taxable,gst_rate,gst_amount,cost_value,gross_profit
      ) values (
        v_invoice_id,v_product_id,v_product_name,v_batch.id,v_batch.batch_no,
        v_take,0,v_rate,v_discount,v_taxable,v_gst_rate,v_tax,v_cost,v_taxable-v_cost
      );
      insert into public.stock_ledger(product_id,batch_id,movement_type,quantity_delta,reference_type,reference_id,note)
      values(v_product_id,v_batch.id,'SALE_OUT',-v_take,'INVOICE',v_invoice_id,'Billed sale');

      v_need := v_need-v_take;
      v_total_taxable := v_total_taxable+v_taxable;
      v_total_tax := v_total_tax+v_tax;
      v_total_cost := v_total_cost+v_cost;
    end loop;
    if v_need>0 then raise exception 'Insufficient unexpired stock for product %; short by % strips',v_product_name,v_need; end if;

    -- Free strips are separately allocated FEFO and have zero sales value.
    v_need := v_free;
    for v_batch in
      select id,available_qty,unit_cost,batch_no
      from public.stock_batches
      where product_id=v_product_id and available_qty>0 and expiry_month >= date_trunc('month',v_invoice_date)::date
      order by expiry_month,id
      for update
    loop
      exit when v_need=0;
      v_take := least(v_need,v_batch.available_qty);
      v_cost := round(v_take*v_batch.unit_cost,2);

      update public.stock_batches set available_qty=available_qty-v_take where id=v_batch.id;
      insert into public.invoice_items(
        invoice_id,product_id,product_name_snapshot,batch_id,batch_no_snapshot,
        qty,free_qty,rate,discount_pct,taxable,gst_rate,gst_amount,cost_value,gross_profit
      ) values (
        v_invoice_id,v_product_id,v_product_name,v_batch.id,v_batch.batch_no,
        0,v_take,0,0,0,v_gst_rate,0,v_cost,-v_cost
      );
      insert into public.stock_ledger(product_id,batch_id,movement_type,quantity_delta,reference_type,reference_id,note)
      values(v_product_id,v_batch.id,'SALE_OUT',-v_take,'INVOICE',v_invoice_id,'Free scheme quantity');

      v_need := v_need-v_take;
      v_total_cost := v_total_cost+v_cost;
    end loop;
    if v_need>0 then raise exception 'Insufficient unexpired free stock for product %; short by % strips',v_product_name,v_need; end if;
  end loop;

  v_grand := v_total_taxable+v_total_tax;
  update public.invoices
  set taxable_total=v_total_taxable,gst_total=v_total_tax,grand_total=v_grand,
      gross_profit=v_total_taxable-v_total_cost
  where id=v_invoice_id;

  return jsonb_build_object(
    'invoice_id',v_invoice_id,'invoice_no',v_invoice_no,
    'taxable_total',v_total_taxable,'gst_total',v_total_tax,
    'grand_total',v_grand,'gross_profit',v_total_taxable-v_total_cost
  );
end;
$$;

-- Receipt posting: allocates the receipt FIFO to oldest posted invoice balances.
-- Any excess remains as unallocated customer credit (receipt amount less allocations).
create or replace function public.post_receipt(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_receipt_id uuid;
  v_customer_id uuid;
  v_customer_name text;
  v_date date;
  v_amount numeric(14,2);
  v_remaining numeric(14,2);
  v_invoice record;
  v_outstanding numeric(14,2);
  v_apply numeric(14,2);
  v_allocated numeric(14,2) := 0;
begin
  perform public.assert_active_admin();

  v_customer_id := (p_payload->>'customer_id')::uuid;
  v_date := (p_payload->>'receipt_date')::date;
  v_amount := (p_payload->>'amount')::numeric(14,2);
  if v_amount is null or v_amount<=0 or v_date is null
     or nullif(trim(p_payload->>'mode'),'') is null then
    raise exception 'Receipt date, positive amount and payment mode are required';
  end if;

  select firm into v_customer_name from public.customers where id=v_customer_id;
  if v_customer_name is null then raise exception 'Customer not found'; end if;

  insert into public.receipts(customer_id,firm_snapshot,receipt_date,amount,mode,reference_note)
  values(v_customer_id,v_customer_name,v_date,v_amount,trim(p_payload->>'mode'),p_payload->>'reference_note')
  returning id into v_receipt_id;

  v_remaining := v_amount;
  for v_invoice in
    select i.id,i.grand_total
    from public.invoices i
    where i.customer_id=v_customer_id and i.status='posted' and i.invoice_date<=v_date
    order by i.invoice_date,i.created_at,i.id
    for update
  loop
    exit when v_remaining<=0;
    select greatest(v_invoice.grand_total-coalesce(sum(ra.amount),0),0)
      into v_outstanding
    from public.receipt_allocations ra
    where ra.invoice_id=v_invoice.id;

    if v_outstanding>0 then
      v_apply := least(v_remaining,v_outstanding);
      insert into public.receipt_allocations(receipt_id,invoice_id,amount)
      values(v_receipt_id,v_invoice.id,v_apply);
      v_remaining := v_remaining-v_apply;
      v_allocated := v_allocated+v_apply;
    end if;
  end loop;

  return jsonb_build_object(
    'receipt_id',v_receipt_id,'amount',v_amount,
    'allocated',v_allocated,'unallocated_credit',v_remaining
  );
end;
$$;

revoke all on function public.assert_active_admin() from public, anon;
revoke all on function public.post_purchase(jsonb) from public, anon;
revoke all on function public.post_invoice(jsonb) from public, anon;
revoke all on function public.post_receipt(jsonb) from public, anon;
grant execute on function public.post_purchase(jsonb) to authenticated;
grant execute on function public.post_invoice(jsonb) to authenticated;
grant execute on function public.post_receipt(jsonb) to authenticated;

commit;
