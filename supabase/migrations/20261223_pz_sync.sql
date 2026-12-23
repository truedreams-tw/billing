-- 2026-12-23 平轉自動帶入（Elvis 12/23 定）
-- 同事只登機電主約（發票金額）；平轉同一期的請款、收款、作廢、拆分、新增由資料庫自動帶入，總覽、週表、月報照舊用平轉計算。
-- 對應關係：blocks.pz_of、items.pz_of、receipts.pz_of（平轉 → 機電主約）。期別、比例對不上的平轉表不連動，維持各自登打。
-- 金額：平轉應請＝平轉計算金額－按比例的扣款；發票和應請有差額時，差額按比例帶入。
--       部分收款按比例；機電收齊（容許 1 元尾差）時平轉記滿額。
alter table public.blocks add column if not exists pz_of bigint references public.blocks(id) on delete set null;
alter table public.items add column if not exists pz_of bigint references public.items(id) on delete set null;
-- 收款的對應不設外鍵：刪除機電收款後由 _pz_sync 刪掉平轉那筆
alter table public.receipts add column if not exists pz_of bigint;
create unique index if not exists blocks_pz_of on public.blocks(pz_of);
create unique index if not exists items_pz_of on public.items(pz_of);
create unique index if not exists receipts_pz_of on public.receipts(pz_of);

-- 項目的計算金額（和 v_items.calc_amount 相同）
create or replace function public._calc_amount(i items, contract numeric)
 returns numeric language sql immutable set search_path to 'public'
as $$ select case when i.ratio is not null and contract is not null and not i.amount_locked then round(i.ratio * contract) else i.est_amount end $$;

-- 依機電項目 p_src 重算平轉同一期；只在內容有變時寫入，可重複執行
create or replace function public._pz_sync(p_src bigint)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare s items; p items; n items; sc numeric; pc numeric; k numeric; r receipts; cum numeric := 0; done numeric := 0; tgt numeric; prev text;
begin
  select * into p from items where pz_of = p_src for update;
  if not found then return; end if;
  select * into s from items where id = p_src;
  if not found then return; end if;
  select _calc_amount(s, contract_amount), contract_amount into sc, k from blocks where id = s.block_id;
  select _calc_amount(p, contract_amount), contract_amount / nullif(k, 0) into pc, k from blocks where id = p.block_id;
  k := coalesce(pc / nullif(sc, 0), k, 1);
  n := p;
  n.bill_date := s.bill_date; n.invoice_date := s.invoice_date; n.invoice_no := s.invoice_no; n.expected_receipt_date := s.expected_receipt_date;
  n.prepay_deduct := round(s.prepay_deduct * k); n.retention_deduct := round(s.retention_deduct * k);
  n.invoice_amount := case when sc is null or pc is null then round(s.invoice_amount * k)
    else pc - n.prepay_deduct - n.retention_deduct + round((s.invoice_amount - (sc - s.prepay_deduct - s.retention_deduct)) * k) end;
  n.diff_reason := s.diff_reason; n.note := s.note; n.forecast_date := s.forecast_date;
  n.site_forecast_date := s.site_forecast_date; n.site_forecast_at := s.site_forecast_at; n.site_forecast_by := s.site_forecast_by;
  n.excluded := s.excluded; n.excluded_note := s.excluded_note; n.excluded_by := s.excluded_by; n.excluded_at := s.excluded_at; n.void_kind := s.void_kind;

  prev := coalesce(current_setting('app.pz_sync', true), '');
  perform set_config('app.pz_sync', '1', true);
  if n is distinct from p then
    update items set bill_date = n.bill_date, invoice_date = n.invoice_date, invoice_no = n.invoice_no, expected_receipt_date = n.expected_receipt_date,
      prepay_deduct = n.prepay_deduct, retention_deduct = n.retention_deduct, invoice_amount = n.invoice_amount, diff_reason = n.diff_reason, note = n.note,
      forecast_date = n.forecast_date, site_forecast_date = n.site_forecast_date, site_forecast_at = n.site_forecast_at, site_forecast_by = n.site_forecast_by,
      excluded = n.excluded, excluded_note = n.excluded_note, excluded_by = n.excluded_by, excluded_at = n.excluded_at, void_kind = n.void_kind
    where id = p.id;
  end if;
  delete from receipts x where x.item_id = p.id and not exists (select 1 from receipts y where y.id = x.pz_of and y.item_id = p_src);
  -- 用累計金額換算，各筆四捨五入不會累積誤差
  for r in select * from receipts where item_id = p_src order by receipt_date, id loop
    cum := cum + r.amount;
    tgt := case when s.invoice_amount > 0 and cum >= s.invoice_amount - 1 then n.invoice_amount
                else round(cum * coalesce(n.invoice_amount / nullif(s.invoice_amount, 0), k)) end - done;
    done := done + tgt;
    update receipts set receipt_date = r.receipt_date, amount = tgt, note = r.note, pay_method = r.pay_method, due_date = r.due_date
      where pz_of = r.id and (receipt_date, amount, note, pay_method, due_date) is distinct from (r.receipt_date, tgt, r.note, r.pay_method, r.due_date);
    if not exists (select 1 from receipts where pz_of = r.id) then
      insert into receipts(item_id, receipt_date, amount, note, pay_method, due_date, pz_of)
      values (p.id, r.receipt_date, tgt, r.note, r.pay_method, r.due_date, r.id);
    end if;
  end loop;
  perform set_config('app.pz_sync', prev, true);
end $function$;

-- 機電項目、收款有任何變動就重算平轉
create or replace function public._pz_trigger()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  if tg_table_name = 'items' then perform _pz_sync(new.id);
  else
    if tg_op <> 'INSERT' then perform _pz_sync(old.item_id); end if;
    if tg_op = 'INSERT' or (tg_op = 'UPDATE' and new.item_id <> old.item_id) then perform _pz_sync(new.item_id); end if;
  end if;
  return null;
end $function$;
drop trigger if exists pz_sync on public.items;
create trigger pz_sync after update on public.items for each row when (new.pz_of is null) execute function _pz_trigger();
drop trigger if exists pz_sync on public.receipts;
create trigger pz_sync after insert or update or delete on public.receipts for each row execute function _pz_trigger();

-- 發票作廢：平轉也留一筆作廢紀錄（作廢紀錄先寫入、項目才清空，所以這時平轉還是原請款資料）
create or replace function public._pz_void()
 returns trigger language plpgsql security definer set search_path to 'public'
as $function$
begin
  insert into invoice_voids(item_id, bill_date, invoice_date, invoice_no, invoice_amount, prepay_deduct, retention_deduct, diff_reason,
                            expected_receipt_date, void_date, doc_type, reason)
  select id, bill_date, invoice_date, invoice_no, coalesce(invoice_amount, 0), prepay_deduct, retention_deduct, diff_reason,
         expected_receipt_date, new.void_date, new.doc_type, new.reason
    from items where pz_of = new.item_id and bill_date is not null;
  return null;
end $function$;
drop trigger if exists pz_void on public.invoice_voids;
create trigger pz_void after insert on public.invoice_voids for each row execute function _pz_void();

-- 建立對應：同案的機電主約與平轉，有比例的期別名稱、比例都相同才連動；沒比例的（核退保留款）名稱相同就對應。
-- 平轉已登的請收款和機電不一致時不連動，避免蓋掉資料。回傳連動的平轉表數。
create or replace function public._pz_link(p_case text)
 returns int language plpgsql security definer set search_path to 'public'
as $function$
declare p blocks; m blocks; n int := 0; x record; pairs jsonb;
begin
  for p in select * from blocks where case_id = p_case and unit = '機電' and kind = '平轉' and pz_of is null order by seq loop
    for m in select * from blocks b where b.case_id = p_case and b.unit = '機電' and b.kind = '主約'
             and not exists (select 1 from blocks y where y.pz_of = b.id) order by b.seq loop
      select jsonb_agg(jsonb_build_object('sid', a.id, 'pid', b.id, 'ratio', coalesce(a.ratio, b.ratio), 'bad', coalesce((b.bill_date is not null and b.bill_date is distinct from a.bill_date)
          or (exists (select 1 from receipts where item_id = b.id)
              and (select array_agg(receipt_date order by receipt_date, id) from receipts where item_id = b.id)
                  is distinct from (select array_agg(receipt_date order by receipt_date, id) from receipts where item_id = a.id)), false))) into pairs
      from (select *, row_number() over (partition by name, ratio order by seq) rn from items where block_id = m.id and void_kind is null) a
      full join (select *, row_number() over (partition by name, ratio order by seq) rn from items where block_id = p.id and void_kind is null) b
        on b.name = a.name and b.ratio is not distinct from a.ratio and b.rn = a.rn;
      continue when not coalesce((select bool_or(sid is not null and pid is not null) and not bool_or(bad or (ratio is not null and (sid is null or pid is null)))
        from jsonb_to_recordset(pairs) as t(sid bigint, pid bigint, ratio numeric, bad boolean)), false);
      update blocks set pz_of = m.id where id = p.id;
      for x in select * from jsonb_to_recordset(pairs) as t(sid bigint, pid bigint) where sid is not null and pid is not null loop
        update items set pz_of = x.sid where id = x.pid;
        perform set_config('app.pz_sync', '1', true);
        update receipts r set pz_of = o.sid
          from (select a.id sid, b.id pid from (select id, row_number() over (order by receipt_date, id) rn from receipts where item_id = x.sid) a
                join (select id, row_number() over (order by receipt_date, id) rn from receipts where item_id = x.pid) b using (rn)) o
          where r.id = o.pid;
        perform set_config('app.pz_sync', '', true);
        perform _pz_sync(x.sid);
      end loop;
      n := n + 1;
      exit;
    end loop;
  end loop;
  return n;
end $function$;

-- 機電拆分後，平轉同一期跟著拆；p_ids＝拆分後的機電項目（第一筆是原項目）
create or replace function public._pz_split(p_ids bigint[])
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare m items; con numeric; scon numeric; total numeric; stotal numeric; cum numeric := 0; done numeric := 0; tgt numeric; s items; k int := 0;
begin
  select * into m from items where pz_of = p_ids[1] for update;
  if not found then return; end if;
  select contract_amount into con from blocks where id = m.block_id;
  select contract_amount into scon from blocks b join items i on i.block_id = b.id where i.id = p_ids[1];
  total := _calc_amount(m, con);
  select sum(_calc_amount(i, scon)) into stotal from items i where id = any(p_ids);
  update items set seq = seq + cardinality(p_ids) - 1 where block_id = m.block_id and seq > m.seq;
  for s in select * from items where id = any(p_ids) order by seq loop
    cum := cum + coalesce(_calc_amount(s, scon), 0);
    tgt := round(total * cum / nullif(stotal, 0)) - done;
    done := done + coalesce(tgt, 0);
    if s.ratio is not null and con is not null and not (s.amount_locked or m.amount_locked) then tgt := round(s.ratio * con); end if;
    if k = 0 then
      update items set name = s.name, ratio = s.ratio, est_amount = tgt, amount_locked = s.amount_locked or m.amount_locked where id = m.id;
    else
      insert into items(block_id, seq, name, ratio, est_amount, amount_locked, tax_type, created_by, created_at, supp_no, pz_of)
      values (m.block_id, m.seq + k, s.name, s.ratio, tgt, s.amount_locked or m.amount_locked, m.tax_type, auth.uid(), now(), s.supp_no, s.id);
    end if;
    perform _pz_sync(s.id);
    k := k + 1;
  end loop;
end $function$;

-- 機電新增期別後，平轉跟著新增
create or replace function public._pz_add(p_src bigint, p_after bigint)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare s items; m blocks; b blocks; aseq int;
begin
  select * into s from items where id = p_src;
  select * into b from blocks where id = s.block_id;
  select * into m from blocks where pz_of = b.id for update;
  if not found then return; end if;
  select seq into aseq from items where pz_of = p_after and block_id = m.id;
  if aseq is null then select coalesce(max(seq), 0) into aseq from items where block_id = m.id; end if;
  update items set seq = seq + 1 where block_id = m.id and seq > aseq;
  insert into items(block_id, seq, name, ratio, est_amount, created_by, created_at, pz_of)
  values (m.id, aseq + 1, s.name, s.ratio,
    case when s.ratio is not null and m.contract_amount is not null then round(s.ratio * m.contract_amount)
         else round(s.est_amount * coalesce(m.contract_amount / nullif(b.contract_amount, 0), 1)) end, auth.uid(), now(), s.id);
  perform _pz_sync(p_src);
end $function$;

-- 內部函式，不開放從網頁直接呼叫
revoke all on function public._calc_amount(items, numeric), public._pz_sync(bigint), public._pz_trigger(), public._pz_void(), public._pz_link(text),
  public._pz_split(bigint[]), public._pz_add(bigint, bigint) from public, anon, authenticated;

-- ---------- 既有函式：加上平轉的處理 ----------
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
  -- 平轉項目由系統依機電主約帶入，不能直接登打；系統帶入時跳過以下檢查（鎖定與權限已在機電那筆檢查過）
  if coalesce(current_setting('app.pz_sync', true), '') = '1' then return new; end if;
  if r is not null and old.pz_of is not null and
     (new.bill_date, new.invoice_date, new.invoice_no, new.invoice_amount, new.expected_receipt_date, new.prepay_deduct, new.retention_deduct,
      new.diff_reason, new.note, new.forecast_date, new.site_forecast_date, new.excluded, new.excluded_note, new.void_kind)
     is distinct from
     (old.bill_date, old.invoice_date, old.invoice_no, old.invoice_amount, old.expected_receipt_date, old.prepay_deduct, old.retention_deduct,
      old.diff_reason, old.note, old.forecast_date, old.site_forecast_date, old.excluded, old.excluded_note, old.void_kind) then
    raise exception '「%」的平轉金額由系統自動帶入，請改登機電合約的同一期', old.name;
  end if;
  if r = 'staff' then
    if (new.block_id, new.seq, new.code, new.name, new.ratio, new.est_amount, new.amount_locked,
        new.forecast_date, new.tax_type, new.source_ref, new.excluded, new.excluded_note, new.supp_no, new.void_kind)
       is distinct from
       (old.block_id, old.seq, old.code, old.name, old.ratio, old.est_amount, old.amount_locked,
        old.forecast_date, old.tax_type, old.source_ref, old.excluded, old.excluded_note, old.supp_no, old.void_kind)
       and coalesce(current_setting('app.struct_ok', true), '') <> '1' then
      raise exception '此欄位只有管理者可以修改';
    end if;
    if new.revenue_included is distinct from old.revenue_included then
      raise exception '「列入營業額」只有管理者可以修改';
    end if;
    select coalesce(sum(amount),0), max(receipt_date) into paid, last_rcpt from receipts where item_id = old.id;
    -- 拆分、新增期別時只是順移排序，不受鎖定限制
    if coalesce(current_setting('app.struct_ok', true), '') <> '1' and old.invoice_amount is not null and paid >= old.invoice_amount and last_rcpt < current_date - 30 then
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

CREATE OR REPLACE FUNCTION public.receipts_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare b date;
begin
  if coalesce(current_setting('app.pz_sync', true), '') = '1' then
    if tg_op = 'DELETE' then return old; end if;
    if new.created_by is null then new.created_by := auth.uid(); end if;
    return new;
  end if;
  if my_role() is not null and exists (select 1 from items where id = case when tg_op = 'DELETE' then old.item_id else new.item_id end and pz_of is not null) then
    raise exception '平轉的收款由系統自動帶入，請改登機電合約的同一期';
  end if;
  if tg_op <> 'DELETE' then
    select bill_date into b from items where id = new.item_id;
    if b is null then raise exception '這個項目還沒有請款日，不能登收款'; end if;
    if new.receipt_date < b then raise exception '收款日不可早於請款日（%）', b; end if;
    if new.created_by is null then new.created_by := auth.uid(); end if;
    return new;
  end if;
  return old;
end $function$;
drop trigger if exists receipts_guard on public.receipts;
create trigger receipts_guard before insert or update or delete on public.receipts for each row execute function receipts_guard();

CREATE OR REPLACE FUNCTION public.split_item(p_op uuid, p_id bigint, p_updated_at timestamp with time zone, p_parts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare dup jsonb; it items; b blocks; p jsonb; k int := 0; n int := jsonb_array_length(coalesce(p_parts,'[]')); nm text; rsum numeric := 0; asum numeric := 0; byratio boolean; base numeric; ids bigint[] := '{}'; nid bigint; byamt boolean; amt numeric;
begin
  dup := _op_begin(p_op, 'split_item'); if dup is not null then return dup; end if;
  it := _check_fresh(p_id, p_updated_at);
  if it.pz_of is not null then raise exception '平轉由系統自動拆分，請改登機電合約的同一期'; end if;
  select * into b from blocks where id = it.block_id;
  if it.bill_date is not null then raise exception '「%」已請款，不能拆分', it.name; end if;
  if exists (select 1 from receipts where item_id = p_id) then raise exception '「%」已有收款，不能拆分', it.name; end if;
  if n < 2 then raise exception '至少要拆成兩筆'; end if;
  if n > 10 then raise exception '一次最多拆成 10 筆'; end if;
  byratio := it.ratio is not null;
  -- 比例項目也可以直接給金額（例如矽品這種比例不整齊的案件）：每筆都要給，合計等於原計算金額，存成固定金額
  byamt := byratio and (select bool_and(x ? 'amount' and x->>'amount' is not null) from jsonb_array_elements(p_parts) x);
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
  if byamt then
    select coalesce(sum(round((x->>'amount')::numeric)),0) into asum from jsonb_array_elements(p_parts) x;
    amt := case when it.amount_locked or b.contract_amount is null then coalesce(it.est_amount,0) else round(it.ratio * b.contract_amount) end;
    if abs(asum - amt) > 1 then raise exception '拆分後金額合計 % 與原金額 % 不同', asum, amt; end if;
  end if;
  if not byratio and abs(asum - base) > 1 then raise exception '拆分後金額合計 % 與原金額 % 不同', asum, base; end if;
  perform set_config('app.struct_ok', '1', true);
  update items set seq = seq + (n - 1) where block_id = it.block_id and seq > it.seq;
  k := 0;
  for p in select * from jsonb_array_elements(p_parts) loop
    if k = 0 then
      update items set name = trim(p->>'name'),
        ratio = case when byratio then (p->>'ratio')::numeric else null end,
        est_amount = case when byamt then round((p->>'amount')::numeric) when byratio then (case when b.contract_amount is not null then round((p->>'ratio')::numeric * b.contract_amount) else null end) else round((p->>'amount')::numeric) end,
        amount_locked = case when byamt then true else amount_locked end
      where id = p_id;
      ids := ids || p_id;
    else
      insert into items(block_id, seq, name, ratio, est_amount, amount_locked, forecast_date, site_forecast_date, tax_type, note, created_by, created_at, supp_no)
      values (it.block_id, it.seq + k, trim(p->>'name'),
        case when byratio then (p->>'ratio')::numeric end,
        case when byamt then round((p->>'amount')::numeric) when byratio then (case when b.contract_amount is not null then round((p->>'ratio')::numeric * b.contract_amount) end) else round((p->>'amount')::numeric) end,
        case when byamt then true else it.amount_locked end,
        it.forecast_date, it.site_forecast_date, it.tax_type, it.note, auth.uid(), now(), it.supp_no) returning id into nid;
      ids := ids || nid;
    end if;
    k := k + 1;
  end loop;
  perform _pz_split(ids);
  perform set_config('app.struct_ok', '', true);
  return _op_end(p_op, jsonb_build_object('ids', to_jsonb(ids)));
end $function$;

CREATE OR REPLACE FUNCTION public.add_item(p_op uuid, p_block bigint, p_after bigint, p_name text, p_ratio numeric, p_amount numeric, p_forecast date, p_note text, p_case text DEFAULT NULL::text, p_unit text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare dup jsonb; b blocks; nm text := trim(coalesce(p_name,'')); rsum numeric; aseq int; ratio numeric := p_ratio; amt numeric := round(p_amount); nid bigint; oldsum numeric; newc numeric;
begin
  dup := _op_begin(p_op, 'add_item'); if dup is not null then return dup; end if;
  if p_block is null then
    if p_unit is null or p_unit not in ('土建','機電') then raise exception '請選土建或機電'; end if;
    if not exists (select 1 from cases where id = p_case) then raise exception '找不到案件，請重新整理'; end if;
    select * into b from blocks where case_id = p_case and unit = p_unit and kind = '其它' order by seq limit 1 for update;
    if not found then
      insert into blocks(case_id, seq, title, unit, kind, contract_amount, counts_revenue)
      values (p_case, (select coalesce(max(seq),0) + 1 from blocks where case_id = p_case), p_unit || '-其它', p_unit, '其它', null, false)
      returning * into b;
    end if;
    p_block := b.id;
  else
    select * into b from blocks where id = p_block for update;
    if not found then raise exception '找不到區塊，請重新整理'; end if;
  end if;
  if b.pz_of is not null then raise exception '平轉由系統自動新增，請改登機電合約'; end if;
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
  if b.kind = '追加減' and (b.contract_amount is null or abs(b.contract_amount - oldsum) <= 1) then
    newc := oldsum + amt;
    update blocks set contract_amount = newc where id = p_block;
  end if;
  perform _pz_add(nid, p_after);
  perform set_config('app.struct_ok', '', true);
  return _op_end(p_op, jsonb_build_object('id', nid, 'ratio', ratio, 'amount', amt, 'block_contract', coalesce(newc, b.contract_amount)));
end $function$;

CREATE OR REPLACE FUNCTION public.remove_item(p_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare it items; r text := my_role();
begin
  select * into it from items where id = p_id for update;
  if not found then raise exception '找不到項目'; end if;
  if it.pz_of is not null then raise exception '平轉由系統自動刪除，請改登機電合約的同一期'; end if;
  if r not in ('admin','staff') then raise exception '沒有權限'; end if;
  if r = 'staff' and it.created_by is distinct from auth.uid() then raise exception '只能刪除自己新增的項目，其他請洽管理者'; end if;
  if it.bill_date is not null or exists (select 1 from receipts where item_id = p_id) then raise exception '已請款或已有收款的項目不能刪除'; end if;
  delete from items where pz_of = p_id;
  delete from items where id = p_id;
end $function$;

CREATE OR REPLACE FUNCTION public._insert_blocks(p_case text, p_blocks jsonb, p_kinds text[], p_pre numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare b jsonb; x jsonb; bid bigint; bseq int; iseq int; amt numeric; r numeric; rsum numeric; con numeric;
  names text[]; inm text; n int := 0; fc date; ttl text; ids bigint[] := '{}';
begin
  if jsonb_typeof(p_blocks) is distinct from 'array' or jsonb_array_length(p_blocks) = 0 then raise exception '至少要有一張付款比例表'; end if;
  if jsonb_array_length(p_blocks) > 20 then raise exception '一次最多 20 張表'; end if;
  select coalesce(max(seq),0) into bseq from blocks where case_id = p_case;
  for b in select * from jsonb_array_elements(p_blocks) loop
    bseq := bseq + 1; ttl := trim(coalesce(b->>'title',''));
    if ttl = '' then raise exception '第 % 張表沒有名稱', bseq; end if;
    if exists (select 1 from blocks where case_id = p_case and title = ttl) then raise exception '這個案件已經有「%」，請換一個表的名稱', ttl; end if;
    if coalesce(b->>'unit','') not in ('土建','機電') then raise exception '「%」請選土建或機電', ttl; end if;
    if b->>'kind' = '平轉' and b->>'unit' <> '機電' then raise exception '平轉合約只能放在機電'; end if;
    if coalesce(b->>'kind','') <> all (p_kinds) then raise exception '「%」的合約性質不正確', ttl; end if;
    con := round((b->>'contract')::numeric);
    if b->>'kind' <> '其它' and (con is null or con <= 0) then raise exception '「%」請填合約金額', ttl; end if;
    insert into blocks(case_id, seq, title, unit, kind, contract_amount, counts_revenue, source_ref)
    values (p_case, bseq, ttl, b->>'unit', b->>'kind', con, b->>'kind' <> '其它', nullif(b->>'source','')) returning id into bid;
    ids := ids || bid;
    iseq := 0; rsum := 0; names := '{}';
    if jsonb_array_length(coalesce(b->'items','[]')) > 300 then raise exception '「%」超過 300 項', ttl; end if;
    if b->>'kind' <> '其它' and jsonb_array_length(coalesce(b->'items','[]')) = 0 and not coalesce((b->>'partial')::boolean,false) then raise exception '「%」沒有請款項目', ttl; end if;
    for x in select * from jsonb_array_elements(coalesce(b->'items','[]')) loop
      iseq := iseq + 1; inm := trim(coalesce(x->>'name',''));
      if inm = '' then raise exception '「%」第 % 項沒有名稱', ttl, iseq; end if;
      if length(inm) > 120 then raise exception '「%」第 % 項名稱太長（最多 120 字）', ttl, iseq; end if;
      if inm = any(names) then raise exception '「%」有兩項都叫「%」，請加上期別或 -2 區分', ttl, inm; end if;
      names := names || inm;
      r := round((x->>'ratio')::numeric, 8); fc := (x->>'forecast')::date;
      if r is not null and (r <= 0 or r > 1) then raise exception '「%」的比例要介於 0%% 到 100%% 之間', inm; end if;
      amt := case when r is not null then round(r * con) else round((x->>'amount')::numeric) end;
      if amt is null or amt <= 0 then raise exception '「%」沒有比例也沒有金額', inm; end if;
      if fc is not null and (fc < current_date - 3650 or fc > current_date + 3650) then raise exception '「%」的預估請款日不合理', inm; end if;
      rsum := rsum + coalesce(r,0);
      insert into items(block_id, seq, name, ratio, est_amount, forecast_date, note, source_ref, created_by, created_at)
      values (bid, iseq, inm, r, amt, fc, nullif(trim(x->>'note'),''), nullif(b->>'source',''), auth.uid(), now());
      n := n + 1;
    end loop;
    -- 比例合計：100%，或預付款另計時 100%＋預付款比例；「每期估驗才知道金額」的表可以先不滿
    if b->>'kind' <> '其它' and abs(rsum - 1) > 0.0001
       and not (p_pre is not null and abs(rsum - 1 - p_pre) <= 0.0001)
       and not (coalesce((b->>'partial')::boolean,false) and rsum < 1) then
      raise exception '「%」比例合計 % %%，不是 100%%，請確認', ttl, trim_scale(round(rsum*100,4)); end if;
  end loop;
  perform _pz_link(p_case);
  return jsonb_build_object('ids', to_jsonb(ids), 'items', n);
end $function$;

CREATE OR REPLACE FUNCTION public.site_items(p_token text)
 RETURNS TABLE(case_name text, item_id bigint, unit text, block_title text, item_name text, forecast_date date)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select c.name, i.id, b.unit, b.title, i.name, coalesce(i.site_forecast_date, i.forecast_date)
  from site_links l join cases c on c.id = l.case_id
  join blocks b on b.case_id = c.id join items i on i.block_id = b.id
  where l.token = p_token and l.revoked_at is null and i.bill_date is null and b.kind <> '其它' and i.pz_of is null
  order by b.seq, i.seq
$function$;

CREATE OR REPLACE FUNCTION public.site_report(p_token text, p_item bigint, p_status text, p_date date, p_reason text, p_name text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare ok boolean; od date;
begin
  -- 平轉項目一律記到對應的機電項目，再由系統帶回平轉
  p_item := coalesce((select pz_of from items where id = p_item), p_item);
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

create or replace view public.v_items with (security_invoker = true) as
 SELECT i.id,
    i.block_id,
    i.seq,
    i.code,
    i.name,
    i.ratio,
    i.est_amount,
    i.amount_locked,
    i.prepay_deduct,
    i.retention_deduct,
    i.invoice_amount,
    i.forecast_date,
    i.bill_date,
    i.invoice_date,
    i.invoice_no,
    i.expected_receipt_date,
    i.tax_type,
    i.diff_reason,
    i.note,
    i.tracking_note,
    i.source_ref,
    i.updated_by,
    i.updated_at,
    b.case_id,
    b.title AS block_title,
    b.unit,
    b.kind AS block_kind,
    b.contract_amount,
    b.seq AS block_seq,
    b.counts_revenue AS block_counts_revenue,
    c.name AS case_name,
    c.company,
    c.category,
    c.closed,
    c.mep_revenue_basis,
        CASE
            WHEN ((b.kind <> '其它'::text) AND (i.ratio IS NOT NULL) AND (b.contract_amount IS NOT NULL) AND (NOT i.amount_locked)) THEN round((i.ratio * b.contract_amount), 0)
            ELSE i.est_amount
        END AS calc_amount,
    COALESCE(r.received, (0)::numeric) AS received,
    r.last_receipt_date,
        CASE
            WHEN i.excluded THEN '排除追蹤'::text
            WHEN (i.bill_date IS NULL) THEN '未請款'::text
            WHEN (COALESCE(r.received, (0)::numeric) = (0)::numeric) THEN '已請款未收'::text
            WHEN (COALESCE(r.received, (0)::numeric) < COALESCE(i.invoice_amount, (0)::numeric)) THEN '部分收款'::text
            ELSE '已收齊'::text
        END AS status,
    ((c.category = '一般'::text) AND (NOT pz.shadow) AND (i.void_kind IS NULL) AND
        CASE
            WHEN (b.kind = '其它'::text) THEN i.revenue_included
            ELSE b.counts_revenue
        END) AS counts_revenue,
    pz.shadow AS pz_shadow,
    i.excluded,
    i.excluded_note,
    i.created_by,
    i.excluded_at,
    ep.name AS excluded_by_name,
    i.site_forecast_date,
    i.site_forecast_at,
    i.site_forecast_by,
    i.revenue_included,
    c.in_weekly,
    c.sort AS case_sort,
    i.supp_no,
    i.void_kind,
    i.pz_of
   FROM (((((items i
     JOIN blocks b ON ((b.id = i.block_id)))
     JOIN cases c ON ((c.id = b.case_id)))
     CROSS JOIN LATERAL ( SELECT ((b.unit = '機電'::text) AND (EXISTS ( SELECT 1
                   FROM blocks p
                  WHERE ((p.case_id = c.id) AND (p.kind = '平轉'::text)))) AND (((c.mep_revenue_basis = '平轉'::text) AND (b.kind = '主約'::text)) OR ((c.mep_revenue_basis = '原機電'::text) AND (b.kind = '平轉'::text)))) AS shadow) pz)
     LEFT JOIN ( SELECT receipts.item_id,
            sum(receipts.amount) AS received,
            max(receipts.receipt_date) AS last_receipt_date
           FROM receipts
          GROUP BY receipts.item_id) r ON ((r.item_id = i.id)))
     LEFT JOIN profiles ep ON ((ep.id = i.excluded_by)));

-- ---------- 既有平轉案建立對應 ----------
-- 任何一張平轉表對不上，或兩邊已登的請收款不一致，就整個取消，先查明再套用
do $$
declare c record; bad text;
begin
  for c in select distinct case_id from blocks where unit = '機電' and kind = '平轉' loop perform _pz_link(c.case_id); end loop;
  select string_agg(case_id || '｜' || title, '、') into bad from blocks where unit = '機電' and kind = '平轉' and pz_of is null;
  if bad is not null then raise exception '這些平轉表和機電主約對不上，請先查明：%', bad; end if;
end $$;
