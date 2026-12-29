-- 2026-12-29 本週異常：「進度落差過大」預設每案填一次，原因不同時可以分開填（每筆各有原因、預計解決日、是否列入）。
-- split 只記在整案那一列（item_id 空白）。畫面不再填對策：新增不含對策的 save_alert，舊版（7 個參數）留到新版網站上線後，由 20261229_drop_alert_action 移除。
alter table public.track_alerts add column if not exists split boolean not null default false;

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
  end if;
  insert into track_alerts as a (kind, case_id, item_id, reason, resolve_date, updated_by)
  values (p_kind, p_case, p_item, rs, d, auth.uid())
  on conflict (kind, case_id, coalesce(item_id, 0)) do update
    set reason = excluded.reason, resolve_date = excluded.resolve_date, updated_at = now(), updated_by = auth.uid();
  return _op_end(p_op, '{}');
end $function$;

-- 分開填／改回一起填。分開時把整案已填的內容帶到每一筆；改回時整案沒填過的話，把各筆的原因合起來、日期取最晚。各筆填過的都保留
create or replace function public.split_alert(p_op uuid, p_case text, p_items bigint[], p_on boolean)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $function$
declare dup jsonb; k constant text := '進度落差過大'; w track_alerts;
begin
  if coalesce(my_role(), '') not in ('admin','staff') then raise exception '沒有登打權限'; end if;
  dup := _op_begin(p_op, 'split_alert'); if dup is not null then return dup; end if;
  if coalesce(array_length(p_items, 1), 0) = 0 or exists (
    select 1 from unnest(p_items) x where not exists (select 1 from items i join blocks b on b.id = i.block_id where i.id = x and b.case_id = p_case)) then
    raise exception '找不到這個項目，請重新整理';
  end if;
  insert into track_alerts as a (kind, case_id, split, updated_by) values (k, p_case, p_on, auth.uid())
  on conflict (kind, case_id, coalesce(item_id, 0)) do update set split = excluded.split, updated_at = now(), updated_by = auth.uid()
  returning * into w;
  if p_on then
    insert into track_alerts (kind, case_id, item_id, reason, resolve_date, included_for, updated_by)
    select k, p_case, x, w.reason, w.resolve_date, w.included_for, auth.uid() from (select distinct unnest(p_items) x) t
    on conflict (kind, case_id, coalesce(item_id, 0)) do nothing;
  else
    update track_alerts a set
      reason = coalesce(a.reason, (select string_agg(r, '；' order by r) from (select distinct reason r from track_alerts where kind = k and case_id = p_case and item_id = any(p_items) and reason is not null) t)),
      resolve_date = coalesce(a.resolve_date, (select max(resolve_date) from track_alerts where kind = k and case_id = p_case and item_id = any(p_items)))
    where a.id = w.id;
  end if;
  return _op_end(p_op, '{}');
end $function$;
revoke all on function public.save_alert(uuid,text,text,bigint,text,date), public.split_alert(uuid,text,bigint[],boolean) from public, anon;
grant execute on function public.save_alert(uuid,text,text,bigint,text,date), public.split_alert(uuid,text,bigint[],boolean) to authenticated;
