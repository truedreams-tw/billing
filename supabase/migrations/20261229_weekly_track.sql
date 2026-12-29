-- 2026-12-29 每週追蹤（取代「我的待辦」）＋收款日分「原預定／最新預計」
-- 只新增欄位、資料表與函式，不改既有資料。要先套用這份，再合併前端。

-- ---------- 欄位 ----------
-- 各案承辦：土建、機電分開；土機合併的案件由土建承辦一併處理
alter table public.cases add column if not exists track_civil text;
alter table public.cases add column if not exists track_mep text;
alter table public.items add column if not exists latest_receipt_date date;
alter table public.items add column if not exists receipt_reason text;
alter table public.items add column if not exists receipt_updated_at timestamptz;
-- 還沒請款的項目，承辦問完工地的結果（改新日期＝直接寫 site_forecast_date）；原因、說明寫在 tracking_note
alter table public.items add column if not exists track_state text check (track_state in ('可請款','已送件','暫時無法'));
alter table public.items add column if not exists track_at timestamptz;
alter table public.items add column if not exists ready_date date;

-- 本週異常：原因、對策、預計解決日由承辦填；included_for＝管理者確認列入哪一次工務會議（每週要重新確認）
-- 「過期未收」的原因與預計解決日直接用 items.receipt_reason、latest_receipt_date，這裡只存對策
create table if not exists public.track_alerts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('可請未請','進度落差過大','過期未收')),
  case_id text not null references public.cases(id) on update cascade on delete cascade,
  item_id bigint references public.items(id) on delete cascade,
  reason text, action text, resolve_date date, included_for date,
  updated_at timestamptz not null default now(), updated_by uuid default auth.uid()
);
create unique index if not exists track_alerts_key on public.track_alerts (kind, case_id, coalesce(item_id, 0));
-- 工地週報的現場參考：item_id 空白＝整案說明；ask＝推測可請款，要管理者確認
create table if not exists public.site_refs (
  id bigint generated always as identity primary key,
  case_id text not null references public.cases(id) on update cascade on delete cascade,
  unit text check (unit in ('土建','機電')),
  item_id bigint references public.items(id) on delete cascade,
  note text not null, report_date date not null,
  ask boolean not null default false, answer text check (answer in ('可請款','還不行')),
  created_at timestamptz not null default now()
);
create index if not exists site_refs_case on public.site_refs (case_id);
alter table public.track_alerts enable row level security;
alter table public.site_refs enable row level security;
drop policy if exists read_all on public.track_alerts;
create policy read_all on public.track_alerts for select to authenticated using (my_role() is not null);
drop policy if exists read_all on public.site_refs;
create policy read_all on public.site_refs for select to authenticated using (my_role() is not null);
revoke all on public.track_alerts, public.site_refs from anon, authenticated;
grant select on public.track_alerts, public.site_refs to authenticated;
drop trigger if exists audit on public.track_alerts;
create trigger audit after insert or update or delete on public.track_alerts for each row execute function audit();

-- ---------- 檢視（新欄位加在最後） ----------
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
    i.pz_of,
    c.mode AS case_mode,
    c.track_civil,
    c.track_mep,
    i.latest_receipt_date,
    i.receipt_reason,
    i.receipt_updated_at,
    i.track_state,
    i.track_at,
    i.ready_date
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

-- ---------- 既有函式：加上新欄位 ----------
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
     (new.bill_date, new.invoice_date, new.invoice_no, new.invoice_amount, new.expected_receipt_date, new.latest_receipt_date, new.receipt_reason, new.prepay_deduct, new.retention_deduct,
      new.diff_reason, new.note, new.forecast_date, new.site_forecast_date, new.excluded, new.excluded_note, new.void_kind)
     is distinct from
     (old.bill_date, old.invoice_date, old.invoice_no, old.invoice_amount, old.expected_receipt_date, old.latest_receipt_date, old.receipt_reason, old.prepay_deduct, old.retention_deduct,
      old.diff_reason, old.note, old.forecast_date, old.site_forecast_date, old.excluded, old.excluded_note, old.void_kind) then
    raise exception '「%」的平轉金額由系統自動帶入，請改登機電合約的同一期', old.name;
  end if;
  -- 收款日分兩個：expected_receipt_date＝原預定（請款時填，之後不動，用來算逾期）、latest_receipt_date＝最新預計（過期後承辦問完業主再填）
  if new.bill_date is null then new.latest_receipt_date := null; new.receipt_reason := null; end if;
  if (new.latest_receipt_date, new.receipt_reason) is distinct from (old.latest_receipt_date, old.receipt_reason) then new.receipt_updated_at := now(); end if;
  -- 請款後，請款前的追蹤狀態就用不到了（紀錄仍在 audit_log）
  if new.bill_date is not null and old.bill_date is null then
    new.track_state := null; new.track_at := null; new.ready_date := null; new.tracking_note := null;
  end if;
  if r = 'staff' then
    if new.expected_receipt_date is distinct from old.expected_receipt_date and old.expected_receipt_date is not null
       and new.bill_date is not distinct from old.bill_date then
      raise exception '原預定收款日只有管理者可以改；業主延後付款請填「最新預計收款日」';
    end if;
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

CREATE OR REPLACE FUNCTION public._pz_sync(p_src bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  n.latest_receipt_date := s.latest_receipt_date; n.receipt_reason := s.receipt_reason; n.receipt_updated_at := s.receipt_updated_at;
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
      latest_receipt_date = n.latest_receipt_date, receipt_reason = n.receipt_reason, receipt_updated_at = n.receipt_updated_at,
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

CREATE OR REPLACE FUNCTION public.save_item(p_op uuid, p_id bigint, p_updated_at timestamp with time zone, p_fields jsonb, p_receipts jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'public'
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

-- ---------- 新函式 ----------
create or replace function public._today_tw() returns date language sql stable set search_path to 'public'
as $$ select (now() at time zone 'Asia/Taipei')::date $$;

-- 承辦問完工地，一次回覆多筆還沒請款的項目
create or replace function public.track_reply(p_op uuid, p_ids bigint[], p_kind text, p_date date, p_note text)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $function$
declare dup jsonb; n int; note_ text := nullif(trim(p_note), '');
begin
  dup := _op_begin(p_op, 'track_reply'); if dup is not null then return dup; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then raise exception '請先勾選項目'; end if;
  if p_kind not in ('改日期','可請款','已送件','暫時無法') then raise exception '回覆種類不正確'; end if;
  if p_kind = '改日期' and p_date is null then raise exception '請填新的預估請款日'; end if;
  if p_kind = '改日期' and p_date < _today_tw() then raise exception '新日期不能早於今天'; end if;
  if p_kind = '暫時無法' and note_ is null then raise exception '請填暫時無法請款的原因'; end if;
  perform 1 from items where id = any(p_ids) order by id for update;
  if exists (select 1 from items where id = any(p_ids) and bill_date is not null) then
    raise exception '有項目剛剛已經登打請款，請重新整理後再試一次';
  end if;
  update items set
    site_forecast_date = case when p_kind = '改日期' then p_date else site_forecast_date end,
    site_forecast_at = case when p_kind = '改日期' then now() else site_forecast_at end,
    site_forecast_by = case when p_kind = '改日期' then (select name from profiles where id = auth.uid()) else site_forecast_by end,
    track_state = nullif(p_kind, '改日期'), track_at = now(), tracking_note = note_,
    ready_date = case when p_kind = '可請款' then coalesce(case when track_state = '可請款' then ready_date end, _today_tw()) end
   where id = any(p_ids);
  get diagnostics n = row_count;
  if n <> (select count(distinct x) from unnest(p_ids) x) then raise exception '有項目找不到，請重新整理後再試一次'; end if;
  return _op_end(p_op, jsonb_build_object('count', n));
end $function$;

-- 填一列異常的原因、對策、預計解決日。過期未收的原因、日期寫回項目，週表和當月預估會一起變
create or replace function public.save_alert(p_op uuid, p_kind text, p_case text, p_item bigint, p_reason text, p_action text, p_date date)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb; it items; rs text := nullif(trim(p_reason), ''); d date := p_date;
begin
  if coalesce(my_role(), '') not in ('admin','staff') then raise exception '沒有登打權限'; end if;
  dup := _op_begin(p_op, 'save_alert'); if dup is not null then return dup; end if;
  if (p_kind = '進度落差過大') <> (p_item is null) then raise exception '異常種類和項目不符'; end if;
  if p_item is not null then
    select i.* into it from items i join blocks b on b.id = i.block_id where i.id = p_item and b.case_id = p_case for update of i;
    if not found then raise exception '找不到這個項目，請重新整理'; end if;
  end if;
  if p_kind = '過期未收' then
    if it.bill_date is null then raise exception '這筆還沒有請款，請重新整理'; end if;
    if p_date < _today_tw() and p_date is distinct from it.latest_receipt_date then raise exception '最新預計收款日不能早於今天'; end if;
    update items set latest_receipt_date = p_date, receipt_reason = rs where id = p_item;
    rs := null; d := null;
  end if;
  insert into track_alerts as a (kind, case_id, item_id, reason, action, resolve_date, updated_by)
  values (p_kind, p_case, p_item, rs, nullif(trim(p_action), ''), d, auth.uid())
  on conflict (kind, case_id, coalesce(item_id, 0)) do update
    set reason = excluded.reason, action = excluded.action, resolve_date = excluded.resolve_date, updated_at = now(), updated_by = auth.uid();
  return _op_end(p_op, '{}');
end $function$;

-- 管理者會前確認：哪些異常列入這次工務會議的追蹤表
create or replace function public.include_alerts(p_op uuid, p_meeting date, p_rows jsonb, p_on boolean)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb; r jsonb;
begin
  if my_role() is distinct from 'admin' then raise exception '只有管理者可以確認列入追蹤表'; end if;
  dup := _op_begin(p_op, 'include_alerts'); if dup is not null then return dup; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into track_alerts as a (kind, case_id, item_id, included_for, updated_by)
    values (r->>'kind', r->>'case_id', (r->>'item_id')::bigint, case when p_on then p_meeting end, auth.uid())
    on conflict (kind, case_id, coalesce(item_id, 0)) do update set included_for = excluded.included_for;
  end loop;
  return _op_end(p_op, '{}');
end $function$;

-- 管理者設定各案承辦
create or replace function public.set_trackers(p_op uuid, p_rows jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb;
begin
  if my_role() is distinct from 'admin' then raise exception '只有管理者可以指定承辦'; end if;
  dup := _op_begin(p_op, 'set_trackers'); if dup is not null then return dup; end if;
  update cases c set track_civil = nullif(trim(r->>'civil'), ''), track_mep = nullif(trim(r->>'mep'), '')
    from jsonb_array_elements(p_rows) r where c.id = r->>'id';
  return _op_end(p_op, '{}');
end $function$;

-- 管理者回答「週報沒明寫，是推測的」
create or replace function public.answer_ref(p_op uuid, p_id bigint, p_yes boolean)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb; s site_refs;
begin
  if my_role() is distinct from 'admin' then raise exception '只有管理者可以確認'; end if;
  dup := _op_begin(p_op, 'answer_ref'); if dup is not null then return dup; end if;
  update site_refs set answer = case when p_yes then '可請款' else '還不行' end where id = p_id and ask and answer is null returning * into s;
  if not found then raise exception '這筆已經有人確認過，請重新整理'; end if;
  if p_yes then
    update items set track_state = '可請款', track_at = now(), ready_date = s.report_date where id = s.item_id and bill_date is null;
  end if;
  return _op_end(p_op, '{}');
end $function$;

revoke all on function public.track_reply(uuid,bigint[],text,date,text), public.save_alert(uuid,text,text,bigint,text,text,date),
  public.include_alerts(uuid,date,jsonb,boolean), public.set_trackers(uuid,jsonb), public.answer_ref(uuid,bigint,boolean) from public, anon;
grant execute on function public.track_reply(uuid,bigint[],text,date,text), public.save_alert(uuid,text,text,bigint,text,text,date),
  public.include_alerts(uuid,date,jsonb,boolean), public.set_trackers(uuid,jsonb), public.answer_ref(uuid,bigint,boolean) to authenticated;
