-- 2026-12-20 預估請款日拆兩種：forecast_date＝內控預估（管理者）；site_forecast_date＝工地預估（工地回報／登打人員）
alter table public.items add column if not exists site_forecast_date date;
alter table public.items add column if not exists site_forecast_at timestamptz;
alter table public.items add column if not exists site_forecast_by text;

CREATE OR REPLACE FUNCTION public.site_report(p_token text, p_item bigint, p_status text, p_date date, p_reason text, p_name text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare ok boolean; od date;
begin
  select true, coalesce(i.site_forecast_date, i.forecast_date) into ok, od from site_links l join blocks b on b.case_id = l.case_id
    join items i on i.block_id = b.id
   where l.token = p_token and l.revoked_at is null and i.id = p_item and i.bill_date is null;
  if ok is null then raise exception '連結已失效或項目不屬於此工地'; end if;
  if coalesce(trim(p_name),'') = '' then raise exception '請填寫回報人姓名'; end if;
  if p_status = '改日期' and p_date is null then raise exception '請選擇新的預估日期'; end if;
  insert into site_reports(item_id,status,old_date,new_date,reason,reporter_name)
  values (p_item, p_status, od, case when p_status='照預估' then od when p_status='可請款' then coalesce(p_date,current_date) else p_date end, p_reason, trim(p_name));
  update items set
    site_forecast_date = case when p_status in ('改日期','可請款') then coalesce(p_date, current_date) else od end,
    site_forecast_at = now(), site_forecast_by = trim(p_name)
  where id = p_item;
end $function$;

CREATE OR REPLACE FUNCTION public.save_item(p_op uuid, p_id bigint, p_updated_at timestamp with time zone, p_fields jsonb, p_receipts jsonb)
 RETURNS jsonb LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
declare dup jsonb; it items; f jsonb := coalesce(p_fields,'{}'); r jsonb; paid numeric; sf date;
begin
  dup := _op_begin(p_op, 'save_item'); if dup is not null then return dup; end if;
  it := _check_fresh(p_id, p_updated_at);
  sf := case when f ? 'site_forecast_date' then (f->>'site_forecast_date')::date else it.site_forecast_date end;
  update items set
    forecast_date = case when f ? 'forecast_date' then (f->>'forecast_date')::date else forecast_date end,
    site_forecast_by = case when sf is distinct from it.site_forecast_date then (select name from profiles where id = auth.uid()) else site_forecast_by end,
    site_forecast_at = case when sf is distinct from it.site_forecast_date then now() else site_forecast_at end,
    site_forecast_date = sf,
    bill_date = case when f ? 'bill_date' then (f->>'bill_date')::date else bill_date end,
    invoice_date = case when f ? 'invoice_date' then (f->>'invoice_date')::date else invoice_date end,
    invoice_amount = case when f ? 'invoice_amount' then round((f->>'invoice_amount')::numeric) else invoice_amount end,
    invoice_no = case when f ? 'invoice_no' then nullif(trim(f->>'invoice_no'),'') else invoice_no end,
    expected_receipt_date = case when f ? 'expected_receipt_date' then (f->>'expected_receipt_date')::date else expected_receipt_date end,
    diff_reason = case when f ? 'diff_reason' then nullif(trim(f->>'diff_reason'),'') else diff_reason end,
    note = case when f ? 'note' then nullif(trim(f->>'note'),'') else note end,
    prepay_deduct = case when f ? 'prepay_deduct' then coalesce(round((f->>'prepay_deduct')::numeric),0) else prepay_deduct end,
    retention_deduct = case when f ? 'retention_deduct' then coalesce(round((f->>'retention_deduct')::numeric),0) else retention_deduct end
  where id = p_id returning * into it;
  if it.bill_date is not null and it.invoice_amount is null then raise exception '有請款日時，請填發票金額'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_receipts,'[]')) loop
    if (r->>'del')::boolean and r ? 'id' then
      delete from receipts where id = (r->>'id')::bigint and item_id = p_id;
    elsif r->>'id' is null then
      insert into receipts(item_id, receipt_date, amount, note) values (p_id, (r->>'receipt_date')::date, round((r->>'amount')::numeric), nullif(trim(r->>'note'),''));
    else
      update receipts set receipt_date = (r->>'receipt_date')::date, amount = round((r->>'amount')::numeric), note = nullif(trim(r->>'note'),'')
       where id = (r->>'id')::bigint and item_id = p_id;
    end if;
  end loop;
  select coalesce(sum(amount),0) into paid from receipts where item_id = p_id;
  if paid <> 0 and it.bill_date is null then raise exception '要先有請款日，才能登收款'; end if;
  if it.invoice_amount >= 0 and paid > it.invoice_amount + 1 then raise exception '收款合計 % 超過發票金額 %', paid, it.invoice_amount; end if;
  return _op_end(p_op, jsonb_build_object('id', p_id));
end $function$;

create or replace view public.v_items with (security_invoker = true) as
 SELECT i.id, i.block_id, i.seq, i.code, i.name, i.ratio, i.est_amount, i.amount_locked, i.prepay_deduct, i.retention_deduct,
    i.invoice_amount, i.forecast_date, i.bill_date, i.invoice_date, i.invoice_no, i.expected_receipt_date, i.tax_type,
    i.diff_reason, i.note, i.tracking_note, i.source_ref, i.updated_by, i.updated_at,
    b.case_id, b.title AS block_title, b.unit, b.kind AS block_kind, b.contract_amount, b.seq AS block_seq, b.counts_revenue AS block_counts_revenue,
    c.name AS case_name, c.company, c.category, c.closed, c.mep_revenue_basis,
    CASE WHEN ((b.kind <> '其它'::text) AND (i.ratio IS NOT NULL) AND (b.contract_amount IS NOT NULL) AND (NOT i.amount_locked)) THEN round((i.ratio * b.contract_amount), 0)
         ELSE i.est_amount END AS calc_amount,
    COALESCE(r.received, (0)::numeric) AS received,
    r.last_receipt_date,
    CASE WHEN i.excluded THEN '排除追蹤'::text
         WHEN (i.bill_date IS NULL) THEN '未請款'::text
         WHEN (COALESCE(r.received, (0)::numeric) = (0)::numeric) THEN '已請款未收'::text
         WHEN (COALESCE(r.received, (0)::numeric) < COALESCE(i.invoice_amount, (0)::numeric)) THEN '部分收款'::text
         ELSE '已收齊'::text END AS status,
    ((c.category = '一般'::text) AND b.counts_revenue AND (NOT pz.shadow)) AS counts_revenue,
    pz.shadow AS pz_shadow,
    i.excluded, i.excluded_note, i.created_by, i.excluded_at, ep.name AS excluded_by_name,
    i.site_forecast_date, i.site_forecast_at, i.site_forecast_by
   FROM items i
     JOIN blocks b ON b.id = i.block_id
     JOIN cases c ON c.id = b.case_id
     CROSS JOIN LATERAL ( SELECT ((b.unit = '機電'::text) AND (EXISTS ( SELECT 1 FROM blocks p WHERE ((p.case_id = c.id) AND (p.kind = '平轉'::text))))
        AND (((c.mep_revenue_basis = '平轉'::text) AND (b.kind = '主約'::text)) OR ((c.mep_revenue_basis = '原機電'::text) AND (b.kind = '平轉'::text)))) AS shadow) pz
     LEFT JOIN ( SELECT receipts.item_id, sum(receipts.amount) AS received, max(receipts.receipt_date) AS last_receipt_date
           FROM receipts GROUP BY receipts.item_id) r ON r.item_id = i.id
     LEFT JOIN profiles ep ON ep.id = i.excluded_by;

-- 工地回報頁顯示的「目前預估」＝工地預估，沒有才用內控預估
CREATE OR REPLACE FUNCTION public.site_items(p_token text)
 RETURNS TABLE(case_name text, item_id bigint, unit text, block_title text, item_name text, forecast_date date)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public'
AS $function$
  select c.name, i.id, b.unit, b.title, i.name, coalesce(i.site_forecast_date, i.forecast_date)
  from site_links l join cases c on c.id = l.case_id
  join blocks b on b.case_id = c.id join items i on i.block_id = b.id
  where l.token = p_token and l.revoked_at is null and i.bill_date is null and b.kind <> '其它'
  order by b.seq, i.seq
$function$;
