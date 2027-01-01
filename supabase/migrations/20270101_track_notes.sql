-- 2027-01-01 追蹤說明改成每次填寫各存一筆（track_notes），承辦、工地連結、週報互不影響。
-- 規則由資料庫觸發程序保證，不靠畫面：
--   1. 同一人同一天對同一項目再填，只更新自己當天那一筆（來回修改不會一直增加）
--   2. 別人的、別的來源的、前一天以前的，都不能改；除非整個項目被刪除，否則不能刪
-- 既有的 items.tracking_note 與 audit_log 裡曾被蓋掉的說明都搬過來；舊欄位凍結、不刪。
-- 要先套用這份，再合併前端。

create table if not exists public.track_notes (
  id bigint generated always as identity primary key,
  item_id bigint not null references public.items(id) on delete cascade,
  source text not null check (source in ('承辦','工地','週報')),
  note_date date not null,            -- 承辦、工地＝填寫那天；週報＝週報日期
  status text, new_date date,         -- 當時回覆的結果與日期，之後別人改日期也查得到各自說過什麼
  note text check (note <> ''),
  author text,                        -- 承辦姓名／工地回報人姓名
  created_by uuid default auth.uid(), -- 承辦的帳號；工地、週報是空的
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (source = '承辦' or created_by is null),
  check (note is not null or status is not null)
);
-- 同一人（承辦看帳號，工地連結沒有登入、看回報人姓名）同一天對同一項目只有一筆
create unique index if not exists track_notes_key on public.track_notes (item_id, source, note_date, coalesce(created_by::text, author, ''));
alter table public.track_notes enable row level security;
drop policy if exists read_all on public.track_notes;
create policy read_all on public.track_notes for select to authenticated using (my_role() is not null);
revoke all on public.track_notes from anon, authenticated, service_role;
grant select on public.track_notes to authenticated, service_role;

-- 直接下 SQL 也一樣擋
create or replace function public.track_notes_guard() returns trigger language plpgsql set search_path to 'public'
as $function$
declare mine boolean;
begin
  if tg_op = 'TRUNCATE' then raise exception '追蹤說明不能刪除'; end if;
  if tg_op = 'DELETE' then
    if exists (select 1 from items where id = old.item_id) then raise exception '追蹤說明不能刪除'; end if;
    return old; -- 整個項目刪除時才跟著刪
  end if;
  mine := case old.source when '承辦' then old.created_by = auth.uid()
                          when '工地' then old.author = nullif(current_setting('app.site_reporter', true), '')
                          else auth.uid() is null end;
  if mine is not true or (old.created_at at time zone 'Asia/Taipei')::date <> _today_tw()
     or (new.id, new.item_id, new.source, new.note_date, new.author, new.created_by, new.created_at)
        is distinct from (old.id, old.item_id, old.source, old.note_date, old.author, old.created_by, old.created_at) then
    raise exception '追蹤說明只能改自己當天填的那一筆';
  end if;
  new.updated_at := now();
  return new;
end $function$;
drop trigger if exists guard on public.track_notes;
create trigger guard before update or delete on public.track_notes for each row execute function track_notes_guard();
drop trigger if exists guard_all on public.track_notes;
create trigger guard_all before truncate on public.track_notes for each statement execute function track_notes_guard();

-- ---------- 帶入既有說明（含 audit_log 裡被蓋掉的） ----------
with src as (
  select i.id, i.tracking_note t, i.track_state st, case when i.site_forecast_at = i.track_at then i.site_forecast_date end nd, i.updated_by u, coalesce(i.track_at, i.updated_at) at
    from items i where nullif(trim(i.tracking_note), '') is not null
  union all
  select i.id, a.old_row->>'tracking_note', a.old_row->>'track_state', case when a.old_row->>'site_forecast_at' = a.old_row->>'track_at' then (a.old_row->>'site_forecast_date')::date end,
         (a.old_row->>'updated_by')::uuid, coalesce((a.old_row->>'track_at')::timestamptz, (a.old_row->>'updated_at')::timestamptz, a.at)
    from audit_log a join items i on i.id = (a.old_row->>'id')::bigint
   where a.table_name = 'items' and nullif(trim(a.old_row->>'tracking_note'), '') is not null and a.old_row->>'tracking_note' is distinct from a.new_row->>'tracking_note'
), x as (
  select s.*, (s.at at time zone 'Asia/Taipei')::date d, regexp_match(s.t, '^(\d{1,2})/(\d{1,2})週報：\s*(.+)$') w from src s
), y as (
  select x.*, case when w is not null then make_date(extract(year from d)::int - case when (w[1]::int, w[2]::int) > (extract(month from d)::int, extract(day from d)::int) then 1 else 0 end, w[1]::int, w[2]::int) end wd from x
)
insert into track_notes(item_id, source, note_date, status, new_date, note, author, created_by, created_at, updated_at)
select y.id, case when w is null then '承辦' else '週報' end, coalesce(wd, d), coalesce(st, case when w is null and nd is not null then '改日期' end), case when w is null then nd end,
       trim(coalesce(w[3], t)), case when w is null then p.name end, case when w is null then p.id end, at, at
  from y left join profiles p on p.id = y.u order by at desc
on conflict do nothing;

-- ---------- 檢視：tracking_note 改由 track_notes 組成（欄位名稱、順序不變，備份與舊畫面照常） ----------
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
    ( SELECT string_agg(to_char(n.note_date::timestamp, 'FMMM/FMDD') || n.source || '：' || n.note, '；' ORDER BY n.note_date DESC, n.updated_at DESC, n.id DESC)
           FROM track_notes n
          WHERE n.item_id = i.id AND n.note IS NOT NULL) AS tracking_note,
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

-- ---------- 函式 ----------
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
  -- 說明改存 track_notes（每個來源各存各的）；舊欄位凍結，寫到這裡直接擋下，不會默默蓋掉別人的
  if new.tracking_note is distinct from old.tracking_note then raise exception '追蹤說明請新增到 track_notes，不能寫在 items.tracking_note'; end if;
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
  -- 請款後，請款前的追蹤狀態就用不到了；說明留在 track_notes 不動
  if new.bill_date is not null and old.bill_date is null then
    new.track_state := null; new.track_at := null; new.ready_date := null;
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

-- 承辦問完工地，一次回覆多筆還沒請款的項目。p_note：null＝保留自己今天已寫的說明，空字串＝刪掉自己今天寫的
create or replace function public.track_reply(p_op uuid, p_ids bigint[], p_kind text, p_date date, p_note text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb; n int; note_ text := nullif(trim(p_note), ''); who text := (select name from profiles where id = auth.uid());
begin
  if coalesce(my_role(), '') not in ('admin','staff') then raise exception '沒有登打權限'; end if;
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
    site_forecast_by = case when p_kind = '改日期' then who else site_forecast_by end,
    track_state = nullif(p_kind, '改日期'), track_at = now(),
    ready_date = case when p_kind = '可請款' then coalesce(case when track_state = '可請款' then ready_date end, _today_tw()) end
   where id = any(p_ids);
  get diagnostics n = row_count;
  if n <> (select count(distinct x) from unnest(p_ids) x) then raise exception '有項目找不到，請重新整理後再試一次'; end if;
  insert into track_notes as t (item_id, source, note_date, status, new_date, note, author)
  select distinct x, '承辦', _today_tw(), p_kind, case when p_kind = '改日期' then p_date end, note_, who from unnest(p_ids) x
  on conflict (item_id, source, note_date, coalesce(created_by::text, author, '')) do update
    set status = excluded.status, new_date = excluded.new_date, note = case when p_note is null then t.note else excluded.note end;
  return _op_end(p_op, jsonb_build_object('count', n));
end $function$;

-- 工地用連結回報（免登入）。同一位回報人同一天重送，更新自己那一筆
create or replace function public.site_report(p_token text, p_item bigint, p_status text, p_date date, p_reason text, p_name text)
 returns void language plpgsql security definer set search_path to 'public'
as $function$
declare ok boolean; od date; nd date; who text := trim(p_name);
begin
  -- 平轉項目一律記到對應的機電項目，再由系統帶回平轉
  p_item := coalesce((select pz_of from items where id = p_item), p_item);
  select true, coalesce(i.site_forecast_date, i.forecast_date) into ok, od from site_links l join blocks b on b.case_id = l.case_id
    join items i on i.block_id = b.id
   where l.token = p_token and l.revoked_at is null and i.id = p_item and i.bill_date is null for update of i;
  if ok is null then raise exception '連結已失效或項目不屬於此工地'; end if;
  if coalesce(who,'') = '' then raise exception '請填寫回報人姓名'; end if;
  if p_status = '改日期' and p_date is null then raise exception '請選擇新的預估日期'; end if;
  nd := case when p_status='照預估' then od when p_status='可請款' then coalesce(p_date,_today_tw()) else p_date end;
  update site_reports set status = p_status, new_date = nd, reason = p_reason, created_at = now()
   where item_id = p_item and reporter_name = who and (created_at at time zone 'Asia/Taipei')::date = _today_tw();
  if not found then
    insert into site_reports(item_id,status,old_date,new_date,reason,reporter_name) values (p_item, p_status, od, nd, p_reason, who);
  end if;
  perform set_config('app.site_reporter', who, true);
  insert into track_notes as t (item_id, source, note_date, status, new_date, note, author, created_by)
  values (p_item, '工地', _today_tw(), p_status, nd, nullif(trim(p_reason), ''), who, null)
  on conflict (item_id, source, note_date, coalesce(created_by::text, author, '')) do update
    set status = excluded.status, new_date = excluded.new_date, note = excluded.note;
  perform set_config('app.site_reporter', '', true);
  update items set
    site_forecast_date = case when p_status in ('改日期','可請款') then nd else od end,
    site_forecast_at = now(), site_forecast_by = who
  where id = p_item;
end $function$;
