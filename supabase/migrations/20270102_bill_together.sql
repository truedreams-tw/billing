-- 案件設定「同名項目一起請款」：土機分開、但各付款比例表的同名期別同一天一起請款的案件，
-- 每週追蹤和業主請款追蹤表把主約的同名項目合成一列。只影響顯示，各表的項目、金額、請收款紀錄照舊分開存
alter table public.cases add column if not exists bill_together boolean not null default false;

-- 案件設定多收這一欄（以 20261222_new_case 的版本為底稿）；不是土機分開就一律不勾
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
                  'has_prepay','prepay_rate','has_retention','retention_rate','closed','bill_together')));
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
    has_retention = f.has_retention, retention_rate = case when f.has_retention then f.retention_rate end, closed = f.closed, bill_together = f.bill_together and f.mode = '土機分開',
    old_ids = case when nid <> p_id then array_append(array_remove(array_remove(old_ids, nid), p_id), p_id) else old_ids end,
    updated_at = now()
  where id = p_id;
  return _op_end(p_op, jsonb_build_object('id', nid));
end $function$;
