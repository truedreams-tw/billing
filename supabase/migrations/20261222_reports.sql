-- 12/22 報表改版：
-- 1) 「其它」區塊原則上不計營業額，單一項目可設「列入營業額」（items.revenue_included，只有管理者能改）
-- 2) 週表案件勾選（cases.in_weekly，只影響週表明細列）；排序沿用 cases.sort
alter table public.items add column if not exists revenue_included boolean not null default false;
alter table public.cases add column if not exists in_weekly boolean not null default true;

create or replace view public.v_items with (security_invoker = true) as
SELECT i.id, i.block_id, i.seq, i.code, i.name, i.ratio, i.est_amount, i.amount_locked, i.prepay_deduct, i.retention_deduct,
    i.invoice_amount, i.forecast_date, i.bill_date, i.invoice_date, i.invoice_no, i.expected_receipt_date, i.tax_type,
    i.diff_reason, i.note, i.tracking_note, i.source_ref, i.updated_by, i.updated_at,
    b.case_id, b.title AS block_title, b.unit, b.kind AS block_kind, b.contract_amount, b.seq AS block_seq, b.counts_revenue AS block_counts_revenue,
    c.name AS case_name, c.company, c.category, c.closed, c.mep_revenue_basis,
    CASE WHEN b.kind <> '其它' AND i.ratio IS NOT NULL AND b.contract_amount IS NOT NULL AND NOT i.amount_locked THEN round(i.ratio * b.contract_amount, 0)
         ELSE i.est_amount END AS calc_amount,
    COALESCE(r.received, 0::numeric) AS received,
    r.last_receipt_date,
    CASE WHEN i.excluded THEN '排除追蹤'
         WHEN i.bill_date IS NULL THEN '未請款'
         WHEN COALESCE(r.received, 0::numeric) = 0::numeric THEN '已請款未收'
         WHEN COALESCE(r.received, 0::numeric) < COALESCE(i.invoice_amount, 0::numeric) THEN '部分收款'
         ELSE '已收齊' END AS status,
    c.category = '一般' AND NOT pz.shadow AND (CASE WHEN b.kind = '其它' THEN i.revenue_included ELSE b.counts_revenue END) AS counts_revenue,
    pz.shadow AS pz_shadow,
    i.excluded, i.excluded_note, i.created_by, i.excluded_at, ep.name AS excluded_by_name,
    i.site_forecast_date, i.site_forecast_at, i.site_forecast_by,
    i.revenue_included, c.in_weekly, c.sort AS case_sort
   FROM items i
     JOIN blocks b ON b.id = i.block_id
     JOIN cases c ON c.id = b.case_id
     CROSS JOIN LATERAL ( SELECT b.unit = '機電' AND (EXISTS ( SELECT 1 FROM blocks p WHERE p.case_id = c.id AND p.kind = '平轉'))
        AND (c.mep_revenue_basis = '平轉' AND b.kind = '主約' OR c.mep_revenue_basis = '原機電' AND b.kind = '平轉') AS shadow) pz
     LEFT JOIN ( SELECT receipts.item_id, sum(receipts.amount) AS received, max(receipts.receipt_date) AS last_receipt_date
           FROM receipts GROUP BY receipts.item_id) r ON r.item_id = i.id
     LEFT JOIN profiles ep ON ep.id = i.excluded_by;

-- 承辦（staff）不能改「列入營業額」
CREATE OR REPLACE FUNCTION public.items_guard()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare r text := my_role(); paid numeric; last_rcpt date;
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if r = 'staff' then
    if (new.block_id, new.seq, new.code, new.name, new.ratio, new.est_amount, new.amount_locked,
        new.forecast_date, new.tax_type, new.source_ref, new.excluded, new.excluded_note)
       is distinct from
       (old.block_id, old.seq, old.code, old.name, old.ratio, old.est_amount, old.amount_locked,
        old.forecast_date, old.tax_type, old.source_ref, old.excluded, old.excluded_note)
       and coalesce(current_setting('app.struct_ok', true), '') <> '1' then
      raise exception '此欄位只有管理者可以修改';
    end if;
    if new.revenue_included is distinct from old.revenue_included then
      raise exception '「列入營業額」只有管理者可以修改';
    end if;
    select coalesce(sum(amount),0), max(receipt_date) into paid, last_rcpt from receipts where item_id = old.id;
    if old.invoice_amount is not null and paid >= old.invoice_amount and last_rcpt < current_date - 30 then
      raise exception '此項目已收款超過 30 天並已鎖定，請洽管理者';
    end if;
  end if;
  if new.excluded is distinct from old.excluded then
    new.excluded_at := case when new.excluded then now() end;
    new.excluded_by := case when new.excluded then auth.uid() end;
  end if;
  if new.bill_date is not null and new.invoice_date is null then new.invoice_date := new.bill_date; end if;
  return new;
end $function$;

-- 12/22 Elvis 定：其它只列入這兩筆（為升晨睿景觀池、環鴻外牆南向RF）
update public.items i set revenue_included = true
  from public.blocks b where b.id = i.block_id and b.kind = '其它'
  and ((b.case_id = 'AA104' and i.name = '晨睿-景觀池填平及周邊鋪設AC工程')
    or (i.id = 606 and i.name = '南向RF新增外牆整修'));

-- 單筆登打可改「列入營業額」（items_guard 擋承辦）
CREATE OR REPLACE FUNCTION public.save_item(p_op uuid, p_id bigint, p_updated_at timestamptz, p_fields jsonb, p_receipts jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
declare dup jsonb; it items; f jsonb := coalesce(p_fields,'{}'); r jsonb; paid numeric; m text; dd date;
begin
  dup := _op_begin(p_op, 'save_item'); if dup is not null then return dup; end if;
  it := _check_fresh(p_id, p_updated_at);
  update items set
    forecast_date = case when f ? 'forecast_date' then (f->>'forecast_date')::date else forecast_date end,
    bill_date = case when f ? 'bill_date' then (f->>'bill_date')::date else bill_date end,
    invoice_date = case when f ? 'invoice_date' then (f->>'invoice_date')::date else invoice_date end,
    invoice_amount = case when f ? 'invoice_amount' then round((f->>'invoice_amount')::numeric) else invoice_amount end,
    invoice_no = case when f ? 'invoice_no' then nullif(trim(f->>'invoice_no'),'') else invoice_no end,
    expected_receipt_date = case when f ? 'expected_receipt_date' then (f->>'expected_receipt_date')::date else expected_receipt_date end,
    diff_reason = case when f ? 'diff_reason' then nullif(trim(f->>'diff_reason'),'') else diff_reason end,
    note = case when f ? 'note' then nullif(trim(f->>'note'),'') else note end,
    prepay_deduct = case when f ? 'prepay_deduct' then coalesce(round((f->>'prepay_deduct')::numeric),0) else prepay_deduct end,
    retention_deduct = case when f ? 'retention_deduct' then coalesce(round((f->>'retention_deduct')::numeric),0) else retention_deduct end,
    revenue_included = case when f ? 'revenue_included' then coalesce((f->>'revenue_included')::boolean, false) else revenue_included end
  where id = p_id returning * into it;
  if it.bill_date is not null and it.invoice_amount is null then raise exception '有請款日時，請填發票金額'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_receipts,'[]')) loop
    m := nullif(trim(coalesce(r->>'pay_method','')),'');
    dd := nullif(r->>'due_date','')::date;
    if not coalesce((r->>'del')::boolean, false) then
      if m is not null and m not in ('匯款','支票') then raise exception '收款方式只能是匯款或支票'; end if;
      if m = '支票' and dd is null then raise exception '支票請填到期日'; end if;
      if coalesce(m,'') <> '支票' then dd := null; end if;
    end if;
    if (r->>'del')::boolean and r ? 'id' then
      delete from receipts where id = (r->>'id')::bigint and item_id = p_id;
    elsif r->>'id' is null then
      insert into receipts(item_id, receipt_date, amount, note, pay_method, due_date)
      values (p_id, (r->>'receipt_date')::date, round((r->>'amount')::numeric), nullif(trim(r->>'note'),''), m, dd);
    else
      update receipts set receipt_date = (r->>'receipt_date')::date, amount = round((r->>'amount')::numeric), note = nullif(trim(r->>'note'),''),
        pay_method = m, due_date = dd
       where id = (r->>'id')::bigint and item_id = p_id;
    end if;
  end loop;
  select coalesce(sum(amount),0) into paid from receipts where item_id = p_id;
  if paid <> 0 and it.bill_date is null then raise exception '要先有請款日，才能登收款'; end if;
  if it.invoice_amount >= 0 and paid > it.invoice_amount + 1 then raise exception '收款合計 % 超過發票金額 %', paid, it.invoice_amount; end if;
  return _op_end(p_op, jsonb_build_object('id', p_id));
end $function$;
