-- 通訊錄、離職與留停：由 Google 試算表「新人報到追蹤系統」自動同步（和 SOP 測驗共用同一支 Apps Script）
-- 只影響開帳號、選工地主任的名單；帳號本身不會被自動停用

alter table public.directory
  add column source_date date,                     -- 最近一次出現在哪一版通訊錄
  add column listed boolean not null default true; -- 最新一版通訊錄是否還有這個人（沒有的保留，用來提醒帳號）

create table public.hr_events (
  id bigint generated always as identity primary key,
  kind text not null,
  effective_date date not null,
  end_date date,
  dept text,
  name text not null
);
create index hr_events_name on public.hr_events(name);

-- 系統分不出來的（同名、離職後又出現在新通訊錄），由管理者確認；同一筆離職只問一次
create table public.hr_confirms (
  username text not null references public.directory(username) on delete cascade,
  effective_date date not null,
  is_left boolean not null,
  confirmed_by uuid default auth.uid(),
  confirmed_at timestamptz not null default now(),
  primary key (username, effective_date)
);

alter table public.hr_events enable row level security;
alter table public.hr_confirms enable row level security;
revoke all on public.hr_events, public.hr_confirms from anon;
create policy "admin_read" on public.hr_events for select to authenticated using (my_role() = 'admin');
create policy "admin_all" on public.hr_confirms for all to authenticated using (my_role() = 'admin') with check (my_role() = 'admin');

-- 部門寫法不同也要對得上：去掉括號、「機電」「麗晨」、空白
create function public.hr_dept_match(a text, b text) returns boolean language sql immutable set search_path to ''
as $function$
  select exists (
    select 1 from unnest(string_to_array(regexp_replace(regexp_replace(coalesce(a, ''), '[（(][^)）]*[)）]', '', 'g'), '麗晨|機電|\s', '', 'g'), '、')) x,
                  unnest(string_to_array(regexp_replace(regexp_replace(coalesce(b, ''), '[（(][^)）]*[)）]', '', 'g'), '麗晨|機電|\s', '', 'g'), '、')) y
     where x <> '' and y <> '' and (strpos(x, y) > 0 or strpos(y, x) > 0))
$function$;

-- state：active 在職／leave 留停中／left 已離職／ask 要管理者確認／gone 新通訊錄已沒有、也沒有離職紀錄
create view public.v_directory with (security_invoker = true) as
with today as (select (now() at time zone 'Asia/Taipei')::date as d),
ev as (
  select p.username, h.*,
         (select count(*) from public.directory n where n.name = p.name) as same,
         (select count(*) from public.directory n where n.name = p.name and public.hr_dept_match(h.dept, n.dept)) as hit,
         public.hr_dept_match(h.dept, p.dept) as mine
    from public.directory p join public.hr_events h on h.name = p.name
),
mine as ( -- 同名時，部門只對得上另一位的就不是他
  select *, same > 1 and hit <> 1 as unsure from ev where same = 1 or hit <> 1 or mine
),
cur as ( -- 已生效的最新一筆
  select distinct on (m.username) m.* from mine m, today where m.effective_date <= today.d
   order by m.username, m.effective_date desc, (m.kind like '%離職%') desc, m.id desc
),
nxt as ( -- 還沒到的離職
  select distinct on (m.username) m.username, m.effective_date from mine m, today
   where m.effective_date > today.d and m.kind like '%離職%' and not m.unsure
   order by m.username, m.effective_date
)
select p.username, p.name, p.dept, p.title, p.area, p.source_date, p.listed, p.updated_at,
  case
    when c.kind like '%離職%' then
      case when k.is_left then 'left'
           when k.is_left = false then case when p.listed then 'active' else 'gone' end
           when c.unsure or (p.listed and p.source_date > c.effective_date) then 'ask'
           else 'left' end
    when c.kind like '%留停%' and (c.end_date is null or c.end_date >= today.d) and not c.unsure then 'leave'
    when p.listed then 'active'
    else 'gone' end as state,
  c.kind as hr_kind, c.effective_date as hr_date, c.end_date as hr_end, c.dept as hr_dept, c.unsure as hr_same_name,
  n.effective_date as leaving_on
from public.directory p
cross join today
left join cur c on c.username = p.username
left join nxt n on n.username = p.username
left join public.hr_confirms k on k.username = p.username and k.effective_date = c.effective_date;
revoke all on public.v_directory from anon;
grant select on public.v_directory to authenticated;

-- 由 Apps Script 呼叫。p_staff：[姓名, 部門, 區別, 職稱, Email, 來源檔案]；p_hr：「HR異動記錄」前 7 欄
create function public.sync_directory(p_secret text, p_staff jsonb, p_hr jsonb) returns jsonb
language plpgsql security definer set search_path to ''
as $function$
declare v_staff int; v_hr int; v_listed int; v_old_hr int;
begin
  if p_secret is null or encode(sha256(convert_to(p_secret, 'UTF8')), 'hex')
     is distinct from (select value_hash from public.app_secrets where key = 'directory_sync') then
    raise exception '同步金鑰錯誤';
  end if;
  perform pg_advisory_xact_lock(hashtext('sync_directory'));

  create temp table _d on commit drop as
    select distinct on (username) * from (
      select lower(split_part(trim(x ->> 4), '@', 1)) as username, trim(x ->> 0) as name,
             nullif(trim(x ->> 1), '') as dept, nullif(trim(x ->> 2), '') as area, nullif(trim(x ->> 3), '') as title,
             (regexp_match(x ->> 5, '(\d{3})\.(\d{1,2})\.(\d{1,2})')) as m
        from jsonb_array_elements(p_staff) x
       where trim(x ->> 4) like '%_@_%' and trim(x ->> 0) <> '') s
    order by username;
  create temp table _h on commit drop as
    select trim(x ->> 1) as kind, replace(substring(x ->> 3 from '\d{4}[/-]\d{1,2}[/-]\d{1,2}'), '/', '-')::date as eff,
           replace(substring(x ->> 4 from '\d{4}[/-]\d{1,2}[/-]\d{1,2}'), '/', '-')::date as fin,
           nullif(trim(x ->> 5), '') as dept, trim(x ->> 6) as name
      from jsonb_array_elements(p_hr) x
     where trim(x ->> 6) <> '' and trim(x ->> 1) <> '' and x ->> 3 ~ '\d{4}[/-]\d{1,2}[/-]\d{1,2}';

  -- 試算表正在更新、讀到一半時不要把名單清掉
  select count(*) into v_staff from _d;
  select count(*) into v_hr from _h;
  select count(*) into v_listed from public.directory where listed;
  select count(*) into v_old_hr from public.hr_events;
  if v_staff = 0 or v_staff < v_listed * 0.7 then raise exception '通訊錄只讀到 % 人（原本 % 人），這次不更新', v_staff, v_listed; end if;
  if v_hr < v_old_hr * 0.7 then raise exception '離職紀錄只讀到 % 筆（原本 % 筆），這次不更新', v_hr, v_old_hr; end if;

  insert into public.directory as d (username, name, dept, title, area, source_date, listed, updated_at)
    select username, name, dept, title, area, make_date(m[1]::int + 1911, m[2]::int, m[3]::int), true, now() from _d
    on conflict (username) do update set name = excluded.name, dept = excluded.dept, title = excluded.title, area = excluded.area,
      source_date = coalesce(excluded.source_date, d.source_date), listed = true, updated_at = now();
  update public.directory d set listed = false, updated_at = now()
   where listed and not exists (select 1 from _d where _d.username = d.username);

  delete from public.hr_events where true;
  insert into public.hr_events(kind, effective_date, end_date, dept, name) select kind, eff, fin, dept, name from _h;
  return jsonb_build_object('staff', v_staff, 'hr_events', v_hr);
end $function$;
revoke all on function public.sync_directory(text, jsonb, jsonb) from public, authenticated;
grant execute on function public.sync_directory(text, jsonb, jsonb) to anon;
