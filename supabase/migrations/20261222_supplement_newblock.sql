-- 12/22 驗收：案件還沒有追加減區塊時，第一次新增補充合約會自動建立該工種的追加減區塊
DROP FUNCTION IF EXISTS public.add_supplement(uuid, bigint, int, numeric, boolean, jsonb, date, text);
CREATE OR REPLACE FUNCTION public.add_supplement(p_op uuid, p_block bigint, p_no int, p_total numeric, p_merged boolean,
  p_rows jsonb, p_forecast date, p_note text, p_case text DEFAULT NULL, p_unit text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare dup jsonb; b blocks; x jsonb; nm text; amt numeric; s numeric := 0; names text[] := '{}'; aseq int; ids bigint[] := '{}';
  nid bigint; before numeric; newc numeric; tot numeric := round(p_total);
begin
  dup := _op_begin(p_op, 'add_supplement'); if dup is not null then return dup; end if;
  if p_block is null then
    -- 這個案件、這個工種還沒有追加減區塊：第一次簽補充合約時自動建立
    if p_unit is null or p_unit not in ('土建','機電') then raise exception '請選土建或機電'; end if;
    if not exists (select 1 from cases where id = p_case) then raise exception '找不到案件，請重新整理'; end if;
    select * into b from blocks where case_id = p_case and unit = p_unit and kind = '追加減' order by seq limit 1 for update;
    if not found then
      insert into blocks(case_id, seq, title, unit, kind, contract_amount, counts_revenue)
      values (p_case, (select coalesce(max(seq),0) + 1 from blocks where case_id = p_case), p_unit || '-追加減工程付款期款表', p_unit, '追加減', 0, true)
      returning * into b;
    end if;
    p_block := b.id;
  else
    select * into b from blocks where id = p_block for update;
    if not found then raise exception '找不到區塊，請重新整理'; end if;
  end if;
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
GRANT EXECUTE ON FUNCTION public.add_supplement(uuid, bigint, int, numeric, boolean, jsonb, date, text, text, text) TO authenticated;
