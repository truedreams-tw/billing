-- 既有案件新增變更設計、附約、平轉合約（管理者）。12/22 Elvis 定：登打人員不開放
-- 只新增函式，並把 create_case 的「建立合約表」抽成共用；不改既有資料
-- 一張表一個區塊，任何一項不合就全部不存。p_pre＝預付款比例（預付款另計的案件，合計可以是 100%＋預付款比例）
create or replace function public._insert_blocks(p_case text, p_blocks jsonb, p_kinds text[], p_pre numeric)
 returns jsonb language plpgsql set search_path to 'public'
as $function$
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
  return jsonb_build_object('ids', to_jsonb(ids), 'items', n);
end $function$;

create or replace function public.create_case(p_op uuid, p_case jsonb, p_blocks jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb; cid text; nm text; pre numeric; ret numeric; res jsonb;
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

  insert into cases(id, name, company, category, mode, mep_revenue_basis, has_prepay, prepay_rate, has_retention, retention_rate, payment_terms, owner_name, sort)
  values (cid, nm, p_case->>'company', coalesce(p_case->>'category','一般'), p_case->>'mode', coalesce(p_case->>'mep_revenue_basis','平轉'),
    coalesce((p_case->>'has_prepay')::boolean,false), case when (p_case->>'has_prepay')::boolean then pre end,
    coalesce((p_case->>'has_retention')::boolean,false), case when (p_case->>'has_retention')::boolean then ret end,
    nullif(trim(p_case->>'payment_terms'),''), nullif(trim(p_case->>'owner_name'),''), (select coalesce(max(sort),0) + 1 from cases));

  res := _insert_blocks(cid, p_blocks, array['主約','平轉','附約','變更設計','其它'], case when (p_case->>'has_prepay')::boolean then pre end);
  return _op_end(p_op, jsonb_build_object('id', cid, 'blocks', jsonb_array_length(p_blocks), 'items', res->'items'));
end $function$;

-- ---------- 既有案件加合約表 ----------
-- p_basis：加平轉時一定要指定機電營業額依「平轉」或「原機電」；p_billed：使用者確認時看到的機電主約已請款筆數，變了就請他重看
create or replace function public.add_case_blocks(p_op uuid, p_case text, p_blocks jsonb, p_basis text default null, p_billed int default null)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb; c cases; res jsonb; haspz boolean; nm text := null; cnt int;
begin
  if my_role() is distinct from 'admin' then raise exception '只有管理者可以新增變更設計、附約、平轉合約'; end if;
  dup := _op_begin(p_op, 'add_case_blocks'); if dup is not null then return dup; end if;
  select * into c from cases where id = p_case for update;
  if not found then raise exception '找不到這個案件，可能已改案號，請重新整理'; end if;
  haspz := coalesce(jsonb_path_exists(p_blocks, '$[*] ? (@.kind == "平轉")'), false);
  if haspz then
    if coalesce(p_basis,'') not in ('平轉','原機電') then raise exception '請選機電營業額要依平轉還是原機電合約'; end if;
    if not exists (select 1 from blocks where case_id = p_case and unit = '機電' and kind = '主約') then raise exception '這個案件沒有機電主約，不能加平轉合約'; end if;
    select count(*) into cnt from items i join blocks b on b.id = i.block_id
      where b.case_id = p_case and b.unit = '機電' and b.kind = '主約' and i.bill_date is not null;
    if p_billed is distinct from cnt then raise exception '機電主約的請款資料剛有變動，請重新整理後再確認營業額影響'; end if;
  end if;
  res := _insert_blocks(p_case, p_blocks, array['變更設計','附約','平轉'], case when c.has_prepay then c.prepay_rate end);
  -- 純土建案加機電（或相反）時改成土機分開，案件頁才會出現那個頁籤
  if c.mode in ('土建','機電') and exists (select 1 from jsonb_array_elements(p_blocks) x where x->>'unit' <> c.mode) then nm := '土機分開'; end if;
  update cases set mode = coalesce(nm, mode), mep_revenue_basis = case when haspz then p_basis else mep_revenue_basis end, updated_at = now() where id = p_case;
  return _op_end(p_op, res || jsonb_build_object('mode', nm));
end $function$;

revoke all on function public._insert_blocks(text,jsonb,text[],numeric) from public, anon, authenticated;
revoke all on function public.create_case(uuid,jsonb,jsonb) from public, anon;
revoke all on function public.add_case_blocks(uuid,text,jsonb,text,int) from public, anon;
grant execute on function public.create_case(uuid,jsonb,jsonb) to authenticated;
grant execute on function public.add_case_blocks(uuid,text,jsonb,text,int) to authenticated;
