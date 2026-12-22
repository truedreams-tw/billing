-- 12/22：案件還沒有「其它」區塊時，第一次新增其它款項（空汙費等）會自動建立「<工種>-其它」區塊（預設不計營業額）
DROP FUNCTION IF EXISTS public.add_item(uuid, bigint, bigint, text, numeric, numeric, date, text);
CREATE OR REPLACE FUNCTION public.add_item(p_op uuid, p_block bigint, p_after bigint, p_name text, p_ratio numeric, p_amount numeric,
  p_forecast date, p_note text, p_case text DEFAULT NULL, p_unit text DEFAULT NULL)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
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
  perform set_config('app.struct_ok', '', true);
  return _op_end(p_op, jsonb_build_object('id', nid, 'ratio', ratio, 'amount', amt, 'block_contract', coalesce(newc, b.contract_amount)));
end $function$;
GRANT EXECUTE ON FUNCTION public.add_item(uuid, bigint, bigint, text, numeric, numeric, date, text, text, text) TO authenticated;
