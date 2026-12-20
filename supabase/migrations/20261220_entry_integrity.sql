-- 2026-12-20 第 0 批＋新增項目／拆分
-- 1. 批次請款、批次收款、單筆登打改由資料庫一次存完（全成或全不成），每次送出帶作業編號防重複入帳，
--    並用 updated_at 擋下「別人剛改過」的覆蓋。
-- 2. 登打人員可新增請款項目（含追加減）、拆分未請款項目；系統做基本檢核。
-- 3. 「不列入」改稱「排除追蹤」，記錄排除人與時間。

-- ---------- 作業紀錄（防重複送出） ----------
create table if not exists public.ops (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id),
  kind text not null,
  result jsonb,
  created_at timestamptz not null default now()
);
alter table public.ops enable row level security;
drop policy if exists "own_ops" on public.ops;
create policy "own_ops" on public.ops for select to authenticated using (user_id = auth.uid());

-- ---------- 項目新增欄位 ----------
alter table public.items add column if not exists created_by uuid references auth.users(id);
alter table public.items add column if not exists created_at timestamptz;
alter table public.items add column if not exists excluded_by uuid references auth.users(id);
alter table public.items add column if not exists excluded_at timestamptz;

-- 排除追蹤時記下誰、何時
CREATE OR REPLACE FUNCTION public.items_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare r text := my_role(); paid numeric; last_rcpt date;
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if r = 'staff' then
    -- 扣回預付款、扣保留款屬於請款登打，承辦可改；其餘結構欄位只有管理者可改（新增、拆分走專用函式）
    if (new.block_id, new.seq, new.code, new.name, new.ratio, new.est_amount, new.amount_locked,
        new.forecast_date, new.tax_type, new.source_ref, new.excluded, new.excluded_note)
       is distinct from
       (old.block_id, old.seq, old.code, old.name, old.ratio, old.est_amount, old.amount_locked,
        old.forecast_date, old.tax_type, old.source_ref, old.excluded, old.excluded_note)
       and coalesce(current_setting('app.struct_ok', true), '') <> '1' then
      raise exception '此欄位只有管理者可以修改';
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

-- ---------- 共用：作業編號 ----------
CREATE OR REPLACE FUNCTION public._op_begin(p_op uuid, p_kind text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare prev jsonb;
begin
  if my_role() not in ('admin','staff') then raise exception '沒有登打權限'; end if;
  if p_op is null then raise exception '缺少作業編號'; end if;
  select result into prev from ops where id = p_op and user_id = auth.uid();
  if found then return coalesce(prev, '{}'::jsonb) || '{"duplicate":true}'; end if;
  insert into ops(id, kind) values (p_op, p_kind);
  return null;
end $function$;
CREATE OR REPLACE FUNCTION public._op_end(p_op uuid, p_result jsonb)
 RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path TO 'public'
AS $function$ update ops set result = p_result where id = p_op returning p_result $function$;
revoke all on function public._op_begin(uuid,text) from public, anon;
revoke all on function public._op_end(uuid,jsonb) from public, anon;
grant execute on function public._op_begin(uuid,text) to authenticated;
grant execute on function public._op_end(uuid,jsonb) to authenticated;

-- 查詢某次作業是否已存好（連線中斷時用）
CREATE OR REPLACE FUNCTION public.op_status(p_op uuid)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO 'public'
AS $function$ select coalesce((select coalesce(result,'{}'::jsonb) || '{"saved":true}' from ops where id = p_op), '{"saved":false}'::jsonb) $function$;

-- 檢查：項目在讀取後是否被別人改過
CREATE OR REPLACE FUNCTION public._check_fresh(p_id bigint, p_updated_at timestamptz)
 RETURNS items LANGUAGE plpgsql SET search_path TO 'public'
AS $function$
declare it items;
begin
  select * into it from items where id = p_id for update;
  if not found then raise exception '找不到項目（%），可能已被刪除，請重新整理', p_id; end if;
  if p_updated_at is not null and it.updated_at is distinct from p_updated_at then
    raise exception '「%」剛被其他人修改過，請重新整理後再登打', it.name;
  end if;
  return it;
end $function$;

-- ---------- 批次請款 ----------
-- p_rows: [{id, updated_at, invoice_amount, diff_reason, prepay_deduct, retention_deduct}]
CREATE OR REPLACE FUNCTION public.bill_items(p_op uuid, p_bill_date date, p_invoice_date date, p_invoice_no text, p_expected date, p_rows jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
declare dup jsonb; r jsonb; it items; n int := 0; tot numeric := 0;
begin
  dup := _op_begin(p_op, 'bill'); if dup is not null then return dup; end if;
  if p_bill_date is null then raise exception '請填請款日'; end if;
  if p_invoice_date is not null and p_invoice_date < p_bill_date - 366 then raise exception '發票日期與請款日相差超過一年，請確認'; end if;
  if jsonb_array_length(coalesce(p_rows,'[]')) = 0 then raise exception '沒有要請款的項目'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    it := _check_fresh((r->>'id')::bigint, (r->>'updated_at')::timestamptz);
    if it.bill_date is not null then raise exception '「%」已經請過款（%），不能再批次請款', it.name, it.bill_date; end if;
    if it.excluded then raise exception '「%」已排除追蹤，不能請款', it.name; end if;
    if r->>'invoice_amount' is null then raise exception '「%」沒有發票金額', it.name; end if;
    update items set bill_date = p_bill_date, invoice_date = coalesce(p_invoice_date, p_bill_date), invoice_no = nullif(trim(p_invoice_no),''),
      expected_receipt_date = p_expected, invoice_amount = round((r->>'invoice_amount')::numeric),
      diff_reason = nullif(trim(r->>'diff_reason'),''),
      prepay_deduct = coalesce(round((r->>'prepay_deduct')::numeric),0), retention_deduct = coalesce(round((r->>'retention_deduct')::numeric),0)
    where id = it.id;
    n := n + 1; tot := tot + round((r->>'invoice_amount')::numeric);
  end loop;
  return _op_end(p_op, jsonb_build_object('count', n, 'total', tot));
end $function$;

-- ---------- 批次收款 ----------
-- p_rows: [{id, amount}]
CREATE OR REPLACE FUNCTION public.receive_items(p_op uuid, p_date date, p_rows jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
declare dup jsonb; r jsonb; it items; paid numeric; amt numeric; n int := 0; tot numeric := 0;
begin
  dup := _op_begin(p_op, 'receive'); if dup is not null then return dup; end if;
  if p_date is null then raise exception '請填收款日'; end if;
  if p_date > current_date + 31 then raise exception '收款日在一個月以後，請確認'; end if;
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
    insert into receipts(item_id, receipt_date, amount) values (it.id, p_date, amt);
    n := n + 1; tot := tot + amt;
  end loop;
  if n = 0 then raise exception '沒有要登打的收款金額'; end if;
  return _op_end(p_op, jsonb_build_object('count', n, 'total', tot));
end $function$;

-- ---------- 單筆登打：項目欄位＋多筆收款一次存 ----------
-- p_fields 只認這些欄位；p_receipts: [{id?, receipt_date, amount, note, del?}]
CREATE OR REPLACE FUNCTION public.save_item(p_op uuid, p_id bigint, p_updated_at timestamptz, p_fields jsonb, p_receipts jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public'
AS $function$
declare dup jsonb; it items; f jsonb := coalesce(p_fields,'{}'); r jsonb; paid numeric;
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

-- ---------- 新增請款項目 ----------
-- 主約／平轉／附約：給比例或金額其一（有合約金額時互相換算）；追加減、其它：給金額。
CREATE OR REPLACE FUNCTION public.add_item(p_op uuid, p_block bigint, p_after bigint, p_name text, p_ratio numeric, p_amount numeric, p_forecast date, p_note text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare dup jsonb; b blocks; nm text := trim(coalesce(p_name,'')); rsum numeric; aseq int; ratio numeric := p_ratio; amt numeric := round(p_amount); nid bigint; oldsum numeric; newc numeric;
begin
  dup := _op_begin(p_op, 'add_item'); if dup is not null then return dup; end if;
  select * into b from blocks where id = p_block for update;
  if not found then raise exception '找不到區塊，請重新整理'; end if;
  if nm = '' then raise exception '請填項目名稱'; end if;
  if length(nm) > 120 then raise exception '項目名稱太長（最多 120 字）'; end if;
  if exists (select 1 from items where block_id = p_block and name = nm) then raise exception '這個區塊已經有「%」，名稱請加上期別或 -2 區分', nm; end if;
  if ratio is not null and (ratio <= 0 or ratio >= 1) then raise exception '比例要介於 0%% 到 100%% 之間'; end if;
  if b.kind in ('主約','平轉','附約','變更設計') then
    if ratio is null and amt is null then raise exception '請填比例或金額'; end if;
    if ratio is null and b.contract_amount is not null and b.contract_amount <> 0 then ratio := round(amt / b.contract_amount, 8); end if;
    if amt is null and ratio is not null and b.contract_amount is not null then amt := round(ratio * b.contract_amount); end if;
    if amt is not null and amt <= 0 then raise exception '金額要大於 0'; end if;
    if ratio is not null then
      select coalesce(sum(i.ratio),0) into rsum from items i where i.block_id = p_block;
      if rsum + ratio > 1.0001 then raise exception '加上這筆後比例合計 %，超過 100%%；請確認是否要拆分既有項目', round((rsum + ratio) * 100, 2) || '%'; end if;
    end if;
  else
    ratio := null;
    if amt is null or amt = 0 then raise exception '請填金額（追加減可為負數）'; end if;
    if b.kind = '其它' and amt < 0 then raise exception '其它款項金額要大於 0'; end if;
  end if;
  if p_forecast is not null and (p_forecast < current_date - 3650 or p_forecast > current_date + 3650) then raise exception '預估請款日不合理，請確認'; end if;
  if p_after is null then select coalesce(max(seq),0) into aseq from items where block_id = p_block;
  else select seq into aseq from items where id = p_after and block_id = p_block; if aseq is null then raise exception '插入位置不在這個區塊'; end if; end if;
  perform set_config('app.struct_ok', '1', true);
  update items set seq = seq + 1 where block_id = p_block and seq > aseq;
  select coalesce(sum(est_amount),0) into oldsum from items where block_id = p_block;
  insert into items(block_id, seq, name, ratio, est_amount, forecast_date, note, created_by, created_at)
  values (p_block, aseq + 1, nm, ratio, amt, p_forecast, nullif(trim(p_note),''), auth.uid(), now()) returning id into nid;
  -- 追加減：合約金額＝各次補充合約合計（原本就是合計或空白時才自動更新）
  if b.kind = '追加減' and (b.contract_amount is null or abs(b.contract_amount - oldsum) <= 1) then
    newc := oldsum + amt;
    update blocks set contract_amount = newc where id = p_block;
  end if;
  perform set_config('app.struct_ok', '', true);
  return _op_end(p_op, jsonb_build_object('id', nid, 'ratio', ratio, 'amount', amt, 'block_contract', coalesce(newc, b.contract_amount)));
end $function$;

-- ---------- 拆分未請款項目 ----------
-- p_parts: [{name, ratio}] 或 [{name, amount}]，合計要等於原項目
CREATE OR REPLACE FUNCTION public.split_item(p_op uuid, p_id bigint, p_updated_at timestamptz, p_parts jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare dup jsonb; it items; b blocks; p jsonb; k int := 0; n int := jsonb_array_length(coalesce(p_parts,'[]')); nm text; rsum numeric := 0; asum numeric := 0; byratio boolean; base numeric; ids bigint[] := '{}'; nid bigint;
begin
  dup := _op_begin(p_op, 'split_item'); if dup is not null then return dup; end if;
  it := _check_fresh(p_id, p_updated_at);
  select * into b from blocks where id = it.block_id;
  if it.bill_date is not null then raise exception '「%」已請款，不能拆分', it.name; end if;
  if exists (select 1 from receipts where item_id = p_id) then raise exception '「%」已有收款，不能拆分', it.name; end if;
  if n < 2 then raise exception '至少要拆成兩筆'; end if;
  if n > 10 then raise exception '一次最多拆成 10 筆'; end if;
  byratio := it.ratio is not null;
  base := case when byratio then null else coalesce(it.est_amount, 0) end;
  for p in select * from jsonb_array_elements(p_parts) loop
    nm := trim(coalesce(p->>'name',''));
    if nm = '' then raise exception '第 % 筆沒有名稱', k + 1; end if;
    if byratio then
      if (p->>'ratio') is null or (p->>'ratio')::numeric <= 0 then raise exception '「%」比例要大於 0', nm; end if;
      rsum := rsum + (p->>'ratio')::numeric;
    else
      if (p->>'amount') is null or round((p->>'amount')::numeric) = 0 then raise exception '「%」金額不可為 0', nm; end if;
      asum := asum + round((p->>'amount')::numeric);
    end if;
    k := k + 1;
  end loop;
  if (select count(distinct trim(x->>'name')) from jsonb_array_elements(p_parts) x) < n then raise exception '拆分後的名稱不可重複'; end if;
  if byratio and abs(rsum - it.ratio) > 0.0000005 then
    raise exception '拆分後比例合計 % 與原比例 % 不同', round(rsum*100, 4) || '%', round(it.ratio*100, 4) || '%';
  end if;
  if not byratio and abs(asum - base) > 1 then raise exception '拆分後金額合計 % 與原金額 % 不同', asum, base; end if;
  perform set_config('app.struct_ok', '1', true);
  update items set seq = seq + (n - 1) where block_id = it.block_id and seq > it.seq;
  k := 0;
  for p in select * from jsonb_array_elements(p_parts) loop
    if k = 0 then
      update items set name = trim(p->>'name'),
        ratio = case when byratio then (p->>'ratio')::numeric else null end,
        est_amount = case when byratio then (case when b.contract_amount is not null then round((p->>'ratio')::numeric * b.contract_amount) else null end) else round((p->>'amount')::numeric) end
      where id = p_id;
      ids := ids || p_id;
    else
      insert into items(block_id, seq, name, ratio, est_amount, forecast_date, tax_type, note, created_by, created_at)
      values (it.block_id, it.seq + k, trim(p->>'name'),
        case when byratio then (p->>'ratio')::numeric end,
        case when byratio then (case when b.contract_amount is not null then round((p->>'ratio')::numeric * b.contract_amount) end) else round((p->>'amount')::numeric) end,
        it.forecast_date, it.tax_type, it.note, auth.uid(), now()) returning id into nid;
      ids := ids || nid;
    end if;
    k := k + 1;
  end loop;
  perform set_config('app.struct_ok', '', true);
  return _op_end(p_op, jsonb_build_object('ids', to_jsonb(ids)));
end $function$;

-- ---------- 刪除誤建的項目（未請款、無收款；承辦只能刪自己新增的） ----------
CREATE OR REPLACE FUNCTION public.remove_item(p_id bigint)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare it items; r text := my_role();
begin
  select * into it from items where id = p_id for update;
  if not found then raise exception '找不到項目'; end if;
  if r not in ('admin','staff') then raise exception '沒有權限'; end if;
  if r = 'staff' and it.created_by is distinct from auth.uid() then raise exception '只能刪除自己新增的項目，其他請洽管理者'; end if;
  if it.bill_date is not null or exists (select 1 from receipts where item_id = p_id) then raise exception '已請款或已有收款的項目不能刪除'; end if;
  delete from items where id = p_id;
end $function$;

revoke all on function public.bill_items(uuid,date,date,text,date,jsonb) from public, anon;
revoke all on function public.receive_items(uuid,date,jsonb) from public, anon;
revoke all on function public.save_item(uuid,bigint,timestamptz,jsonb,jsonb) from public, anon;
revoke all on function public.add_item(uuid,bigint,bigint,text,numeric,numeric,date,text) from public, anon;
revoke all on function public.split_item(uuid,bigint,timestamptz,jsonb) from public, anon;
revoke all on function public.remove_item(bigint) from public, anon;
revoke all on function public.op_status(uuid) from public, anon;
revoke all on function public._check_fresh(bigint,timestamptz) from public, anon;
grant execute on function public.bill_items(uuid,date,date,text,date,jsonb) to authenticated;
grant execute on function public.receive_items(uuid,date,jsonb) to authenticated;
grant execute on function public.save_item(uuid,bigint,timestamptz,jsonb,jsonb) to authenticated;
grant execute on function public.add_item(uuid,bigint,bigint,text,numeric,numeric,date,text) to authenticated;
grant execute on function public.split_item(uuid,bigint,timestamptz,jsonb) to authenticated;
grant execute on function public.remove_item(bigint) to authenticated;
grant execute on function public.op_status(uuid) to authenticated;
grant execute on function public._check_fresh(bigint,timestamptz) to authenticated;

-- ---------- v_items：狀態改稱「排除追蹤」，帶出新增人與排除紀錄 ----------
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
    c.category = '一般' AND b.counts_revenue AND NOT pz.shadow AS counts_revenue,
    pz.shadow AS pz_shadow,
    i.excluded, i.excluded_note,
    i.created_by, i.excluded_at, ep.name AS excluded_by_name
   FROM items i
     JOIN blocks b ON b.id = i.block_id
     JOIN cases c ON c.id = b.case_id
     CROSS JOIN LATERAL ( SELECT b.unit = '機電' AND (EXISTS ( SELECT 1 FROM blocks p WHERE p.case_id = c.id AND p.kind = '平轉'))
          AND (c.mep_revenue_basis = '平轉' AND b.kind = '主約' OR c.mep_revenue_basis = '原機電' AND b.kind = '平轉') AS shadow) pz
     LEFT JOIN ( SELECT receipts.item_id, sum(receipts.amount) AS received, max(receipts.receipt_date) AS last_receipt_date
           FROM receipts GROUP BY receipts.item_id) r ON r.item_id = i.id
     LEFT JOIN profiles ep ON ep.id = i.excluded_by;
