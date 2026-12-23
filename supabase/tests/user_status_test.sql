-- 帳號啟用狀態：只有管理者讀得到，且能分辨已設定／未設定／重設中
\set QUIET on
reset role;
insert into auth.users(id, last_sign_in_at) values
  ('00000000-0000-0000-0000-0000000000c1', null), ('00000000-0000-0000-0000-0000000000c2', '2026-12-01 00:00+00'),
  ('00000000-0000-0000-0000-0000000000c3', '2026-12-01 00:00+00');
insert into profiles(id, username, name, role) values
  ('00000000-0000-0000-0000-0000000000c1','us1','未設定','staff'), ('00000000-0000-0000-0000-0000000000c2','us2','已設定','staff'),
  ('00000000-0000-0000-0000-0000000000c3','us3','重設中','staff');
insert into setup_codes(user_id, code_hash, expires_at, used_at) values
  ('00000000-0000-0000-0000-0000000000c1','x','2027-01-01 00:00+00', null),
  ('00000000-0000-0000-0000-0000000000c2','x','2027-01-01 00:00+00', '2026-12-01 00:00+00'),
  ('00000000-0000-0000-0000-0000000000c3','x','2027-01-01 00:00+00', null);
insert into auth.sessions(id, user_id, updated_at) values (gen_random_uuid(), '00000000-0000-0000-0000-0000000000c2', '2026-12-05 00:00+00');
create function t.us(n int) returns text language sql as $$
  select concat_ws('|', password_set, link_expires_at is not null, (last_seen_at at time zone 'UTC')::date)
    from user_status() where id = ('00000000-0000-0000-0000-0000000000c' || n)::uuid $$;
grant execute on function t.us(int) to authenticated;

set role authenticated;
select t.login('a');
select t.eq(t.us(1), 'f|t', '未設定密碼');
select t.eq(t.us(2), 't|f|2026-12-05', '已設定，最後使用看連線時間');
select t.eq(t.us(3), 't|t|2026-12-01', '重設連結未使用，仍算已設定');
select t.login('b');
select t.eq((select count(*) from user_status()), 0::bigint, '登打人員讀不到');
reset role;
set role anon;
select t.fails('select * from user_status()', 'permission denied');
reset role;
