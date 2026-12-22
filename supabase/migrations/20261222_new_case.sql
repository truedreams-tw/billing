-- 新增案件（匯入付款比例表）、案件設定可改案號／案名／公司、預付款與保留款扣款比例、刪除建錯的案件
-- 只新增欄位與函式，不改既有資料；可在前端合併之前先套用
alter table public.cases add column if not exists prepay_rate numeric(6,5);
alter table public.cases add column if not exists retention_rate numeric(6,5);
alter table public.cases add column if not exists old_ids text[] not null default '{}';  -- 改過的舊案號，舊網址仍可開啟
alter table public.cases drop constraint if exists cases_rates_chk;
alter table public.cases add constraint cases_rates_chk check (
  (prepay_rate is null or (prepay_rate > 0 and prepay_rate < 1)) and (retention_rate is null or (retention_rate > 0 and retention_rate < 1)));

-- 案號檢查：不可空白、不可有會影響網址的符號、不可和其他案件重複
create or replace function public._check_case_id(p_id text)
 returns text language plpgsql stable set search_path to 'public'
as $function$
declare v text := trim(coalesce(p_id,''));
begin
  if v = '' then raise exception '請填案號'; end if;
  if length(v) > 30 or v ~ '[\s/?#%&\\]' then raise exception '案號最多 30 字，不可有空格或 / ? # %% & 符號'; end if;
  if exists (select 1 from cases where upper(id) = upper(v)) then raise exception '案號「%」已經有案件使用', v; end if;
  return v;
end $function$;

-- ---------- 新增案件：整案一次建立，任何一項不合就全部不建 ----------
-- p_case: {id,name,company,category,mode,mep_revenue_basis,has_prepay,prepay_rate,has_retention,retention_rate,payment_terms,owner_name}
-- p_blocks: [{title,unit,kind,contract,partial,source,items:[{name,ratio,amount,forecast,note}]}]（金額一律含稅）
create or replace function public.create_case(p_op uuid, p_case jsonb, p_blocks jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb; cid text; nm text; b jsonb; x jsonb; bid bigint; bseq int := 0; iseq int; amt numeric; r numeric; rsum numeric; con numeric;
  names text[]; inm text; n int := 0; pre numeric; ret numeric; fc date; ttl text;
begin
  if my_role() is distinct from 'admin' then raise exception '只有管理者可以新增案件'; end if;
  dup := _op_begin(p_op, 'create_case'); if dup is not null then return dup; end if;
  cid := _check_case_id(p_case->>'id');
  nm := trim(coalesce(p_case->>'name',''));
  if nm = '' then raise exception '請填案名'; end if;
  if length(nm) > 60 then raise exception '案名太長（最多 60 字）'; end if;
  if exists (select 1 from cases where name = nm) then raise exception '已經有案件叫「%」，請換一個案名以免混淆', nm; end if;
  if coalesce(p_case->>'company','') not in ('晨禎','晨睿','晨祥','晨詮') then raise exception '請選公司別'; end if;
  pre := (p_case->>'prepay_rate')::numeric; ret := (p_case->>'retention_rate')::numeric;
  if coalesce((p_case->>'has_prepay')::boolean,false) and pre is null then raise exception '有扣回預付款，請填扣回比例'; end if;
  if coalesce((p_case->>'has_retention')::boolean,false) and ret is null then raise exception '有扣保留款，請填保留款比例'; end if;
  if jsonb_typeof(p_blocks) is distinct from 'array' or jsonb_array_length(p_blocks) = 0 then raise exception '至少要有一張付款比例表'; end if;
  if jsonb_array_length(p_blocks) > 20 then raise exception '一個案件最多 20 張表'; end if;

  insert into cases(id, name, company, category, mode, mep_revenue_basis, has_prepay, prepay_rate, has_retention, retention_rate, payment_terms, owner_name, sort)
  values (cid, nm, p_case->>'company', coalesce(p_case->>'category','一般'), p_case->>'mode', coalesce(p_case->>'mep_revenue_basis','平轉'),
    coalesce((p_case->>'has_prepay')::boolean,false), case when (p_case->>'has_prepay')::boolean then pre end,
    coalesce((p_case->>'has_retention')::boolean,false), case when (p_case->>'has_retention')::boolean then ret end,
    nullif(trim(p_case->>'payment_terms'),''), nullif(trim(p_case->>'owner_name'),''), (select coalesce(max(sort),0) + 1 from cases));

  for b in select * from jsonb_array_elements(p_blocks) loop
    bseq := bseq + 1; ttl := trim(coalesce(b->>'title',''));
    if ttl = '' then raise exception '第 % 張表沒有名稱', bseq; end if;
    if coalesce(b->>'kind','') not in ('主約','平轉','附約','其它') then raise exception '「%」的合約性質不正確', ttl; end if;
    con := round((b->>'contract')::numeric);
    if b->>'kind' <> '其它' and (con is null or con <= 0) then raise exception '「%」請填合約金額', ttl; end if;
    insert into blocks(case_id, seq, title, unit, kind, contract_amount, counts_revenue, source_ref)
    values (cid, bseq, ttl, b->>'unit', b->>'kind', con, b->>'kind' <> '其它', nullif(b->>'source','')) returning id into bid;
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
       and not (coalesce((p_case->>'has_prepay')::boolean,false) and abs(rsum - 1 - pre) <= 0.0001)
       and not (coalesce((b->>'partial')::boolean,false) and rsum < 1) then
      raise exception '「%」比例合計 % %%，不是 100%%，請確認', ttl, trim_scale(round(rsum*100,4)); end if;
  end loop;
  return _op_end(p_op, jsonb_build_object('id', cid, 'blocks', bseq, 'items', n));
end $function$;

-- ---------- 案件設定：含改案號（請款、收款、工地連結跟著改） ----------
create or replace function public.update_case(p_op uuid, p_id text, p_fields jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb; c cases; f cases; nid text;
begin
  if my_role() is distinct from 'admin' then raise exception '只有管理者可以修改案件設定'; end if;
  dup := _op_begin(p_op, 'update_case'); if dup is not null then return dup; end if;
  select * into c from cases where id = p_id for update;
  if not found then raise exception '找不到這個案件，可能已改案號，請重新整理'; end if;
  -- 只接受這些欄位，其他一律忽略
  select * into f from jsonb_populate_record(c, (select coalesce(jsonb_object_agg(key, value),'{}') from jsonb_each(p_fields)
    where key in ('name','company','category','owner_name','site_manager','site_email','mode','mep_revenue_basis','payment_terms',
                  'has_prepay','prepay_rate','has_retention','retention_rate','closed')));
  f.name := trim(coalesce(f.name,''));
  if f.name = '' then raise exception '請填案名'; end if;
  if f.name <> c.name and exists (select 1 from cases where name = f.name and id <> p_id) then raise exception '已經有案件叫「%」', f.name; end if;
  nid := trim(coalesce(p_fields->>'id', p_id));
  if nid <> p_id then
    if upper(nid) <> upper(p_id) then nid := _check_case_id(nid);
    elsif nid ~ '[\s/?#%&\\]' then raise exception '案號格式不正確'; end if;
  end if;
  update cases set id = nid, name = f.name, company = f.company, category = f.category, owner_name = f.owner_name,
    site_manager = f.site_manager, site_email = f.site_email, mode = f.mode, mep_revenue_basis = f.mep_revenue_basis, payment_terms = f.payment_terms,
    has_prepay = f.has_prepay, prepay_rate = case when f.has_prepay then f.prepay_rate end,
    has_retention = f.has_retention, retention_rate = case when f.has_retention then f.retention_rate end, closed = f.closed,
    old_ids = case when nid <> p_id then array_append(array_remove(array_remove(old_ids, nid), p_id), p_id) else old_ids end,
    updated_at = now()
  where id = p_id;
  return _op_end(p_op, jsonb_build_object('id', nid));
end $function$;

-- ---------- 刪除建錯的案件：只有完全沒有請款、收款紀錄才可以 ----------
create or replace function public.delete_case(p_op uuid, p_id text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb;
begin
  if my_role() is distinct from 'admin' then raise exception '只有管理者可以刪除案件'; end if;
  dup := _op_begin(p_op, 'delete_case'); if dup is not null then return dup; end if;
  perform 1 from cases where id = p_id for update;
  if not found then raise exception '找不到這個案件，請重新整理'; end if;
  perform 1 from items i join blocks b on b.id = i.block_id where b.case_id = p_id for update of i;
  if exists (select 1 from items i join blocks b on b.id = i.block_id where b.case_id = p_id
      and (i.bill_date is not null or exists (select 1 from receipts r where r.item_id = i.id) or exists (select 1 from invoice_voids v where v.item_id = i.id))) then
    raise exception '這個案件已經有請款或收款紀錄，不能刪除'; end if;
  delete from cases where id = p_id;
  return _op_end(p_op, jsonb_build_object('id', p_id));
end $function$;

revoke all on function public._check_case_id(text) from public, anon;
revoke all on function public.create_case(uuid,jsonb,jsonb) from public, anon;
revoke all on function public.update_case(uuid,text,jsonb) from public, anon;
revoke all on function public.delete_case(uuid,text) from public, anon;
grant execute on function public.create_case(uuid,jsonb,jsonb) to authenticated;
grant execute on function public.update_case(uuid,text,jsonb) to authenticated;
grant execute on function public.delete_case(uuid,text) to authenticated;
