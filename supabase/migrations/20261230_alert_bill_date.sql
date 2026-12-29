-- 2026-12-30 本週異常：「預計解決日」和工地預估請款日合成同一個日期，畫面改名「預計請款日」。
-- 可請未請、進度落差過大存單筆時，日期直接寫回 items.site_forecast_date；沒帶日期＝只改原因，不動日期。
-- 參數不變，還開著舊畫面的人存檔不會出錯。track_alerts.resolve_date 新畫面不再讀，欄位先留著。
create or replace function public.save_alert(p_op uuid, p_kind text, p_case text, p_item bigint, p_reason text, p_date date)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb; it items; rs text := nullif(trim(p_reason), ''); d date := p_date;
begin
  if coalesce(my_role(), '') not in ('admin','staff') then raise exception '沒有登打權限'; end if;
  dup := _op_begin(p_op, 'save_alert'); if dup is not null then return dup; end if;
  if p_kind <> '進度落差過大' and p_item is null then raise exception '異常種類和項目不符'; end if;
  if p_item is not null then
    select i.* into it from items i join blocks b on b.id = i.block_id where i.id = p_item and b.case_id = p_case for update of i;
    if not found then raise exception '找不到這個項目，請重新整理'; end if;
  end if;
  if p_kind = '過期未收' then
    if it.bill_date is null then raise exception '這筆還沒有請款，請重新整理'; end if;
    if p_date < _today_tw() and p_date is distinct from it.latest_receipt_date then raise exception '最新預計收款日不能早於今天'; end if;
    update items set latest_receipt_date = p_date, receipt_reason = rs where id = p_item;
    rs := null; d := null;
  elsif p_item is not null and p_date is not null and p_date is distinct from it.site_forecast_date then
    if it.bill_date is not null then raise exception '這筆剛剛已經登打請款，請重新整理'; end if;
    if p_date < _today_tw() then raise exception '預計請款日不能早於今天'; end if;
    -- 有了新日期，「暫時無法請款」就不算數；已可請款、已送件的狀態不變
    update items set site_forecast_date = p_date, site_forecast_at = now(), site_forecast_by = (select name from profiles where id = auth.uid()),
      track_state = nullif(track_state, '暫時無法') where id = p_item;
  end if;
  insert into track_alerts as a (kind, case_id, item_id, reason, resolve_date, updated_by)
  values (p_kind, p_case, p_item, rs, d, auth.uid())
  on conflict (kind, case_id, coalesce(item_id, 0)) do update
    set reason = excluded.reason, resolve_date = excluded.resolve_date, updated_at = now(), updated_by = auth.uid();
  return _op_end(p_op, '{}');
end $function$;
