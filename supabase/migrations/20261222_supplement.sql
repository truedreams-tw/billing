-- 12/22 Elvis 定：補充合約比照合約項目拆分，建立時要檢核。
-- items.supp_no：第幾次補充合約（追加減區塊用；舊資料可空白）
-- items.void_kind：'作廢'（合約作廢）或 '併入主約'（金額已含在主約）。
--   有標記的項目＝不計營業額、不追蹤（excluded=true），也不算進追加減合計。
ALTER TABLE public.items ADD COLUMN IF NOT EXISTS supp_no int CHECK (supp_no IS NULL OR supp_no > 0);
ALTER TABLE public.items ADD COLUMN IF NOT EXISTS void_kind text CHECK (void_kind IS NULL OR void_kind IN ('作廢','併入主約'));

CREATE OR REPLACE VIEW public.v_items AS
 SELECT i.id, i.block_id, i.seq, i.code, i.name, i.ratio, i.est_amount, i.amount_locked, i.prepay_deduct, i.retention_deduct,
    i.invoice_amount, i.forecast_date, i.bill_date, i.invoice_date, i.invoice_no, i.expected_receipt_date, i.tax_type,
    i.diff_reason, i.note, i.tracking_note, i.source_ref, i.updated_by, i.updated_at,
    b.case_id, b.title AS block_title, b.unit, b.kind AS block_kind, b.contract_amount, b.seq AS block_seq,
    b.counts_revenue AS block_counts_revenue, c.name AS case_name, c.company, c.category, c.closed, c.mep_revenue_basis,
    CASE
      WHEN b.kind <> '其它' AND i.ratio IS NOT NULL AND b.contract_amount IS NOT NULL AND NOT i.amount_locked THEN round(i.ratio * b.contract_amount, 0)
      ELSE i.est_amount
    END AS calc_amount,
    COALESCE(r.received, 0) AS received, r.last_receipt_date,
    CASE
      WHEN i.excluded THEN '排除追蹤'
      WHEN i.bill_date IS NULL THEN '未請款'
      WHEN COALESCE(r.received, 0) = 0 THEN '已請款未收'
      WHEN COALESCE(r.received, 0) < COALESCE(i.invoice_amount, 0) THEN '部分收款'
      ELSE '已收齊'
    END AS status,
    c.category = '一般' AND NOT pz.shadow AND i.void_kind IS NULL AND
      CASE WHEN b.kind = '其它' THEN i.revenue_included ELSE b.counts_revenue END AS counts_revenue,
    pz.shadow AS pz_shadow, i.excluded, i.excluded_note, i.created_by, i.excluded_at, ep.name AS excluded_by_name,
    i.site_forecast_date, i.site_forecast_at, i.site_forecast_by, i.revenue_included, c.in_weekly, c.sort AS case_sort,
    i.supp_no, i.void_kind
   FROM items i
     JOIN blocks b ON b.id = i.block_id
     JOIN cases c ON c.id = b.case_id
     CROSS JOIN LATERAL ( SELECT b.unit = '機電' AND (EXISTS ( SELECT 1 FROM blocks p WHERE p.case_id = c.id AND p.kind = '平轉'))
        AND (c.mep_revenue_basis = '平轉' AND b.kind = '主約' OR c.mep_revenue_basis = '原機電' AND b.kind = '平轉') AS shadow) pz
     LEFT JOIN ( SELECT item_id, sum(amount) AS received, max(receipt_date) AS last_receipt_date FROM receipts GROUP BY item_id) r ON r.item_id = i.id
     LEFT JOIN profiles ep ON ep.id = i.excluded_by;

-- 承辦不能改作廢／併入標記（只能透過 add_supplement 建立時選「併入主約」）
CREATE OR REPLACE FUNCTION public.items_guard()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare r text := my_role(); paid numeric; last_rcpt date;
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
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

-- 追加減合計＝區塊內未作廢、未併入主約的項目金額合計
CREATE OR REPLACE FUNCTION public._adj_total(p_block bigint)
 RETURNS numeric LANGUAGE sql STABLE SET search_path TO 'public'
AS $$ select coalesce(sum(est_amount),0) from items where block_id = p_block and void_kind is null $$;

-- 標記／取消作廢、併入主約（內部用；整理舊資料也可直接呼叫：select _set_void(項目id, '作廢', '原因')）
-- p_kind 傳 null＝取消標記。追加減區塊的合約金額若原本等於合計，會跟著重算。
CREATE OR REPLACE FUNCTION public._set_void(p_id bigint, p_kind text, p_note text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare it items; b blocks; before numeric; newc numeric;
begin
  if p_kind is not null and p_kind not in ('作廢','併入主約') then raise exception '標記只能是「作廢」或「併入主約」'; end if;
  select * into it from items where id = p_id for update;
  if not found then raise exception '找不到項目，請重新整理'; end if;
  select * into b from blocks where id = it.block_id for update;
  before := _adj_total(b.id);
  perform set_config('app.struct_ok', '1', true);
  update items set void_kind = p_kind,
    excluded = (p_kind is not null) or (excluded and void_kind is null),
    excluded_note = case when p_kind is not null then p_kind || coalesce('：' || nullif(trim(p_note),''), '')
                         when void_kind is not null then null else excluded_note end
   where id = p_id;
  if b.kind = '追加減' and (b.contract_amount is null or abs(b.contract_amount - before) <= 1) then
    newc := _adj_total(b.id);
    update blocks set contract_amount = newc where id = b.id;
  end if;
  perform set_config('app.struct_ok', '', true);
  return jsonb_build_object('id', p_id, 'void_kind', p_kind, 'block_contract', coalesce(newc, b.contract_amount));
end $function$;
REVOKE ALL ON FUNCTION public._set_void(bigint, text, text) FROM public, anon, authenticated;

-- 管理者在網頁上標記
CREATE OR REPLACE FUNCTION public.set_item_void(p_op uuid, p_id bigint, p_updated_at timestamptz, p_kind text, p_note text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare dup jsonb; it items;
begin
  if my_role() <> 'admin' then raise exception '只有管理者可以標記作廢或併入主約'; end if;
  dup := _op_begin(p_op, 'set_item_void'); if dup is not null then return dup; end if;
  it := _check_fresh(p_id, p_updated_at);
  if p_kind is not null and exists (select 1 from receipts where item_id = p_id) then
    raise exception '這個項目已經有收款，不能標記；請先處理收款';
  end if;
  return _op_end(p_op, _set_void(p_id, p_kind, p_note));
end $function$;

-- 新增一次補充合約：可分多項，各項合計必須等於合約總額；可選「已併入主約」
CREATE OR REPLACE FUNCTION public.add_supplement(p_op uuid, p_block bigint, p_no int, p_total numeric, p_merged boolean,
  p_rows jsonb, p_forecast date, p_note text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare dup jsonb; b blocks; x jsonb; nm text; amt numeric; s numeric := 0; names text[] := '{}'; aseq int; ids bigint[] := '{}';
  nid bigint; before numeric; newc numeric; tot numeric := round(p_total);
begin
  dup := _op_begin(p_op, 'add_supplement'); if dup is not null then return dup; end if;
  select * into b from blocks where id = p_block for update;
  if not found then raise exception '找不到區塊，請重新整理'; end if;
  if b.kind <> '追加減' then raise exception '只有追加減區塊可以新增補充合約'; end if;
  if p_no is null or p_no < 1 or p_no > 999 then raise exception '請填第幾次補充合約'; end if;
  if tot is null or tot = 0 then raise exception '請填補充合約總額（追減請填負數）'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then raise exception '至少要有一個項目'; end if;
  if jsonb_array_length(p_rows) > 30 then raise exception '一次最多 30 個項目'; end if;
  for x in select * from jsonb_array_elements(p_rows) loop
    nm := trim(coalesce(x->>'name',''));
    amt := round((x->>'amount')::numeric);
    if nm = '' then raise exception '每個項目都要有名稱'; end if;
    if length(nm) > 120 then raise exception '項目名稱太長（最多 120 字）'; end if;
    if amt is null or amt = 0 then raise exception '「%」的金額是空白或 0，請填金額', nm; end if;
    if nm = any(names) or exists (select 1 from items where block_id = p_block and name = nm) then
      raise exception '已經有「%」，名稱請加上期別或 -2 區分', nm; end if;
    names := names || nm; s := s + amt;
  end loop;
  if s <> tot then raise exception '各項目合計 % 不等於補充合約總額 %，請修正後再存', to_char(s, 'FM999,999,999,990'), to_char(tot, 'FM999,999,999,990'); end if;
  if p_forecast is not null and (p_forecast < current_date - 3650 or p_forecast > current_date + 3650) then raise exception '預估請款日不合理，請確認'; end if;
  before := _adj_total(p_block);
  select coalesce(max(seq),0) into aseq from items where block_id = p_block;
  perform set_config('app.struct_ok', '1', true);
  for x in select * from jsonb_array_elements(p_rows) loop
    aseq := aseq + 1;
    insert into items(block_id, seq, name, ratio, est_amount, forecast_date, note, created_by, created_at, supp_no,
                      void_kind, excluded, excluded_note)
    values (p_block, aseq, trim(x->>'name'), null, round((x->>'amount')::numeric), p_forecast, nullif(trim(p_note),''), auth.uid(), now(), p_no,
            case when p_merged then '併入主約' end, coalesce(p_merged,false), case when p_merged then '併入主約' end)
    returning id into nid;
    ids := ids || nid;
  end loop;
  if not coalesce(p_merged,false) and (b.contract_amount is null or abs(b.contract_amount - before) <= 1) then
    newc := _adj_total(p_block);
    update blocks set contract_amount = newc where id = p_block;
  end if;
  perform set_config('app.struct_ok', '', true);
  return _op_end(p_op, jsonb_build_object('ids', to_jsonb(ids), 'block_contract', coalesce(newc, b.contract_amount)));
end $function$;
GRANT EXECUTE ON FUNCTION public.add_supplement(uuid, bigint, int, numeric, boolean, jsonb, date, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_item_void(uuid, bigint, timestamptz, text, text) TO authenticated;

-- 拆分時保留第幾次補充合約（split_item 的 insert 加上 supp_no，見 20261222_split_amount.sql）
