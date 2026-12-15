-- Smoke/integration test for the Supabase migrations and transactional RPCs.
-- Runs in CI against PostgreSQL with a minimal Supabase Auth compatibility shim.
\set ON_ERROR_STOP on

insert into auth.users(id) values
 ('11111111-1111-4111-8111-111111111111'),
 ('22222222-2222-4222-8222-222222222222');

insert into public.profiles(user_id,role,active) values
 ('11111111-1111-4111-8111-111111111111','admin',true),
 ('22222222-2222-4222-8222-222222222222','admin',false);

insert into public.products(id,name,pack,hsn,gst_rate,mrp,pts,min_sell)
values ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','CI Test Product','10 strips','3004',5,200,150,100);

insert into public.customers(id,firm,category)
values ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb','CI Test Customer','Medical shop');

set role authenticated;
select set_config('request.jwt.claim.sub','11111111-1111-4111-8111-111111111111',false);

do $$
declare
  v_purchase uuid;
  v_invoice jsonb;
  v_receipt jsonb;
  v_available integer;
  v_allocated numeric(14,2);
begin
  if (select count(*) from public.products) <> 1 then
    raise exception 'Active admin cannot read products through RLS';
  end if;

  v_purchase := public.post_purchase(jsonb_build_object(
    'supplier_name','CI Test Supplier',
    'supplier_invoice','CI-PUR-001',
    'purchase_date','2026-12-15',
    'items',jsonb_build_array(jsonb_build_object(
      'product_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'batch_no','CI-BATCH-01',
      'expiry_month','2027-12-01',
      'billed_qty',5,
      'free_qty',2,
      'purchase_rate',100
    ))
  ));

  if v_purchase is null then raise exception 'Purchase RPC returned no ID'; end if;

  v_invoice := public.post_invoice(jsonb_build_object(
    'customer_id','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'invoice_date','2026-12-15',
    'place_of_supply','Maharashtra',
    'items',jsonb_build_array(jsonb_build_object(
      'product_id','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      'qty',3,'free_qty',1,'rate',150,'discount_pct',0
    ))
  ));

  if v_invoice->>'invoice_no' <> 'MT/2026-27/0001' then
    raise exception 'Unexpected invoice number: %',v_invoice->>'invoice_no';
  end if;
  if (v_invoice->>'grand_total')::numeric <> 472.50 then
    raise exception 'Unexpected invoice total: %',v_invoice->>'grand_total';
  end if;

  select available_qty into v_available from public.stock_batches
  where product_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  if v_available <> 3 then raise exception 'Expected 3 strips remaining, got %',v_available; end if;

  v_receipt := public.post_receipt(jsonb_build_object(
    'customer_id','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    'receipt_date','2026-12-15','amount',200,'mode','BANK'
  ));
  v_allocated := (v_receipt->>'allocated')::numeric;
  if v_allocated <> 200 then raise exception 'Expected receipt allocation 200, got %',v_allocated; end if;
end;
$$;

-- Inactive administrators must neither read private business records nor post.
select set_config('request.jwt.claim.sub','22222222-2222-4222-8222-222222222222',false);
do $$
begin
  if (select count(*) from public.products) <> 0 then
    raise exception 'Inactive admin unexpectedly read products';
  end if;
  begin
    perform public.post_receipt('{"customer_id":"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb","receipt_date":"2026-12-15","amount":1,"mode":"TEST"}'::jsonb);
    raise exception 'Inactive admin unexpectedly posted a receipt';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

reset role;
