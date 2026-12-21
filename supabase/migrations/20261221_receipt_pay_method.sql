-- 收款票期：收款方式（匯款／支票）＋票據到期日
-- 收款日一律用財務通知上的日期（公司收到款項或票據的日期）；支票另記到期日（可兌現日，可能早於收款日）。
alter table public.receipts add column if not exists pay_method text;
alter table public.receipts add column if not exists due_date date;
alter table public.receipts drop constraint if exists receipts_pay_method_chk;
alter table public.receipts add constraint receipts_pay_method_chk
  check (pay_method is null or pay_method in ('匯款','支票'));
alter table public.receipts drop constraint if exists receipts_due_date_chk;
alter table public.receipts add constraint receipts_due_date_chk
  check (due_date is null or pay_method = '支票');

-- 批次收款：同一張通知（同一收款方式、同一到期日）一次登打
drop function if exists public.receive_items(uuid, date, jsonb);
CREATE OR REPLACE FUNCTION public.receive_items(p_op uuid, p_date date, p_rows jsonb, p_method text default null, p_due date default null)
 RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
declare dup jsonb; r jsonb; it items; paid numeric; amt numeric; n int := 0; tot numeric := 0;
  m text := nullif(trim(coalesce(p_method,'')),'');
begin
  dup := _op_begin(p_op, 'receive'); if dup is not null then return dup; end if;
  if p_date is null then raise exception '請填收款日'; end if;
  if p_date > current_date + 31 then raise exception '收款日在一個月以後，請確認'; end if;
  if m is not null and m not in ('匯款','支票') then raise exception '收款方式只能是匯款或支票'; end if;
  if m = '支票' and p_due is null then raise exception '支票請填到期日'; end if;
  if coalesce(m,'') <> '支票' and p_due is not null then raise exception '只有支票才填到期日'; end if;
  if p_due is not null and (p_due < p_date - 366 or p_due > p_date + 731) then raise exception '到期日不合理，請確認'; end if;
  for r in select * from jsonb_array_elements(coalesce(p_rows,'[]')) loop
    amt := round((r->>'amount')::numeric);
    continue when amt is null or amt = 0;
    select * into it from items where id = (r->>'id')::bigint for update;
    if not found then raise exception '找不到項目，請重新整理'; end if;
    if it.bill_date is null then raise exception '「%」還沒有請款日，不能登收款', it.name; end if;
    select coalesce(sum(amount),0) into paid from receipts where item_id = it.id;
    if it.invoice_amount >= 0 and paid + amt > it.invoice_amount + 1 then
      raise exception '「%」收款合計 % 會超過發票金額 %（已收 %）', it.name, paid + amt, it.invoice_amount, paid;
    end if;
    insert into receipts(item_id, receipt_date, amount, pay_method, due_date) values (it.id, p_date, amt, m, p_due);
    n := n + 1; tot := tot + amt;
  end loop;
  if n = 0 then raise exception '沒有要登打的收款金額'; end if;
  return _op_end(p_op, jsonb_build_object('count', n, 'total', tot));
end $function$;
revoke all on function public.receive_items(uuid,date,jsonb,text,date) from public, anon;
grant execute on function public.receive_items(uuid,date,jsonb,text,date) to authenticated;

-- 單筆登打：收款列多帶 pay_method、due_date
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
    retention_deduct = case when f ? 'retention_deduct' then coalesce(round((f->>'retention_deduct')::numeric),0) else retention_deduct end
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
