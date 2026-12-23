-- 每日備份：把 public 底下所有資料表匯出成一份可直接執行的 SQL（只有資料，結構在 repo）
-- 一次查詢完成，所以整份是同一個時間點的資料；之後新增的資料表會自動納入
-- 不含 setup_codes、app_secrets（一次性代碼與密語的雜湊），登入密碼也不在內
create or replace function public.backup_sql() returns text
language plpgsql stable set search_path to 'public', 'pg_catalog' set timezone to 'UTC'
as $function$
declare t record; cols text; js text; n bigint; dels text := ''; body text := ''; seqs text := ''; cnt jsonb := '{}';
begin
  for t in select c.oid, c.relname from pg_class c
            where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and c.relname not in ('setup_codes', 'app_secrets')
            order by c.relname loop
    select string_agg(quote_ident(attname), ', ' order by attnum) into cols
      from pg_attribute where attrelid = t.oid and attnum > 0 and not attisdropped and attgenerated = '';
    execute format('select count(*), coalesce(json_agg(x), ''[]'')::text from public.%I x', t.relname) into n, js;
    cnt := cnt || jsonb_build_object(t.relname, n);
    dels := dels || format(E'delete from public.%I;\n', t.relname);
    body := body || format(E'\n-- %s：%s 筆\ninsert into public.%I (%s) overriding system value\n  select %s from jsonb_populate_recordset(null::public.%I, %L::jsonb);\n',
                           t.relname, n, t.relname, cols, cols, t.relname, js);
    select seqs || coalesce(string_agg(format(E'select setval(%L, (select coalesce(max(%I), 0) + 1 from public.%I), false);\n',
                                       pg_get_serial_sequence('public.' || quote_ident(t.relname), attname), attname, t.relname), ''), '')
      into seqs from pg_attribute where attrelid = t.oid and attidentity <> '';
  end loop;
  return format(E'-- 請收款系統資料備份 %s（UTC）\n-- 還原步驟見 repo 的 docs/BACKUP.md；只能還原到還沒有案件的資料庫\n-- 筆數：%s\n', now()::timestamp(0), cnt)
    || E'begin;\nset local session_replication_role = replica;\nset local standard_conforming_strings = on;\n'
    || E'do $$ begin if exists (select 1 from public.cases) then raise exception ''這個資料庫已經有案件資料，為避免覆蓋，停止還原''; end if; end $$;\n'
    || dels || body || E'\n' || seqs || E'commit;\n';
end $function$;
revoke all on function public.backup_sql() from public, anon, authenticated;
grant execute on function public.backup_sql() to service_role;
