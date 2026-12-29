-- 2026-12-30 修正：登打視窗改「工地預估請款日」按儲存，日期沒有存進去。
-- 原因：20261221_receipt_pay_method 重寫 save_item 時漏帶 20261220_site_forecast 加的這一欄，之後幾次重寫都沿用漏掉的版本。
-- 只補回這一欄，其他欄位和收款的寫法不變；不動任何現有資料。
CREATE OR REPLACE FUNCTION public.save_item(p_op uuid, p_id bigint, p_updated_at timestamp with time zone, p_fields jsonb, p_receipts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare dup jsonb; it items; f jsonb := coalesce(p_fields,'{}'); r jsonb; paid numeric; m text; dd date; sf date; moved boolean;
begin
  dup := _op_begin(p_op, 'save_item'); if dup is not null then return dup; end if;
  it := _check_fresh(p_id, p_updated_at);
  sf := case when f ? 'site_forecast_date' then (f->>'site_forecast_date')::date else it.site_forecast_date end;
  moved := sf is distinct from it.site_forecast_date;
  -- 和「回覆進度」同一套規則：新日期不能早於今天；有了新日期，「暫時無法請款」就不算數
  if moved and sf < _today_tw() and coalesce(f->>'bill_date', case when f ? 'bill_date' then null else it.bill_date::text end) is null then
    raise exception '工地預估請款日不能早於今天';
  end if;
  update items set
    site_forecast_date = sf,
    site_forecast_at = case when moved then now() else site_forecast_at end,
    site_forecast_by = case when moved then (select name from profiles where id = auth.uid()) else site_forecast_by end,
    track_state = case when moved and sf is not null then nullif(track_state, '暫時無法') else track_state end,
    forecast_date = case when f ? 'forecast_date' then (f->>'forecast_date')::date else forecast_date end,
    bill_date = case when f ? 'bill_date' then (f->>'bill_date')::date else bill_date end,
    invoice_date = case when f ? 'invoice_date' then (f->>'invoice_date')::date else invoice_date end,
    invoice_amount = case when f ? 'invoice_amount' then round((f->>'invoice_amount')::numeric) else invoice_amount end,
    invoice_no = case when f ? 'invoice_no' then nullif(trim(f->>'invoice_no'),'') else invoice_no end,
    expected_receipt_date = case when f ? 'expected_receipt_date' then (f->>'expected_receipt_date')::date else expected_receipt_date end,
    latest_receipt_date = case when f ? 'latest_receipt_date' then (f->>'latest_receipt_date')::date else latest_receipt_date end,
    receipt_reason = case when f ? 'receipt_reason' then nullif(trim(f->>'receipt_reason'),'') else receipt_reason end,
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
