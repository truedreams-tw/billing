-- 拆分視窗：比例項目也可以直接輸入金額（12/22 Elvis）
CREATE OR REPLACE FUNCTION public.split_item(p_op uuid, p_id bigint, p_updated_at timestamptz, p_parts jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public'
AS $function$
declare dup jsonb; it items; b blocks; p jsonb; k int := 0; n int := jsonb_array_length(coalesce(p_parts,'[]')); nm text; rsum numeric := 0; asum numeric := 0; byratio boolean; base numeric; ids bigint[] := '{}'; nid bigint; byamt boolean; amt numeric;
begin
  dup := _op_begin(p_op, 'split_item'); if dup is not null then return dup; end if;
  it := _check_fresh(p_id, p_updated_at);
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
  perform set_config('app.struct_ok', '', true);
  return _op_end(p_op, jsonb_build_object('ids', to_jsonb(ids)));
end $function$;
