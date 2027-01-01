-- 通訊錄與離職同步：狀態判斷、同名、回任、留停、日期更正、防呆、權限
\set QUIET on
reset role;
delete from directory;
insert into app_secrets(key, value_hash) values ('directory_sync', encode(sha256('測試金鑰'::bytea), 'hex'));
create function t.d(n int) returns text language sql as $$ select to_char((now() at time zone 'Asia/Taipei')::date + n, 'YYYY/MM/DD') $$;
-- 通訊錄版本日期：今天往前 n 天
create function t.src(n int) returns text language sql as $$
  select '連絡電話 ' || (extract(year from x)::int - 1911) || to_char(x, '.MM.DD') || '.xlsx' from (select (now() at time zone 'Asia/Taipei')::date - n as x) s $$;
create function t.staff(n int) returns jsonb language sql as $$ select jsonb_agg(jsonb_build_array(a, b, '外業', '', c || '@x.tw', t.src(n))) from (values
  ('甲','機電電五區','U1'), ('乙','威強電','u2'), ('同名','陽明交大','u3'), ('同名','春保','u4'), ('丙','管理部','u5'), ('丁','矽品','u6'), ('戊','環鴻','u7'), ('己','工管部','u8')) v(a,b,c) $$;
create function t.ev(k text, a int, b int, dept text, nm text) returns jsonb language sql as $$ select jsonb_build_array('', k, '', t.d(a), coalesce(t.d(b), ''), dept, nm) $$;
create function t.st(u text) returns text language sql as $$ select state from v_directory where username = u $$;
grant usage on schema t to anon; grant execute on all functions in schema t to anon, authenticated;

set role anon;
select t.fails($$select sync_directory('錯', t.staff(20), '[]')$$, '同步金鑰錯誤');
select sync_directory('測試金鑰', t.staff(20), jsonb_build_array(
  t.ev('離職通知', -1, null, '電五區', '甲'), t.ev('離職通知', -1, null, '電二區', '乙'), t.ev('離職通知', -1, null, '春保', '同名'),
  t.ev('留停通知', -90, -1, '財務部', '丙'), t.ev('離職通知', 5, null, '矽品', '丁'), t.ev('留停通知', -5, 30, '環鴻', '戊')));
select t.fails('select * from v_directory', 'permission denied');
reset role;
set role authenticated;
select t.login('a');
select t.eq(t.st('u1'), 'left', '離職生效，帳號一律小寫');
select t.eq(t.st('u2'), 'left', '姓名唯一時部門不同也算');
select t.eq(t.st('u3') || t.st('u4'), 'activeleft', '同名只移除部門相符的那位');
select t.eq(t.st('u5'), 'active', '留停期滿恢復');
select t.eq(t.st('u6') || (select leaving_on is not null from v_directory where username = 'u6'), 'activetrue', '未到離職日仍在職');
select t.eq(t.st('u7'), 'leave', '留停中');
select t.fails($$select sync_directory('測試金鑰', '[]', '[]')$$, 'permission denied');
select t.login('b');
select t.eq((select count(*) from v_directory), 0::bigint, '登打人員讀不到');

reset role; set role anon;
select t.fails($$select sync_directory('測試金鑰', '[]', '[]')$$, '這次不更新');
-- 新通訊錄：甲回任、己不見；乙離職日改到未來；同名部門對不上
select sync_directory('測試金鑰', (t.staff(0) - 7), jsonb_build_array(
  t.ev('離職通知', -1, null, '電五區', '甲'), t.ev('離職通知', 9, null, '電二區', '乙'), t.ev('離職通知', -1, null, '不明', '同名'),
  t.ev('留停通知', -90, 30, '環鴻', '戊'), t.ev('留停轉離職通知', 0, null, '環鴻', '戊'), t.ev('離職通知', 5, null, '矽品', '丁')));
reset role; set role authenticated;
select t.login('a');
select t.eq(t.st('u1'), 'ask', '回任要確認');
select t.eq(t.st('u2'), 'active', '日期更正後恢復在職');
select t.eq(t.st('u3') || t.st('u4'), 'askask', '同名分不出來要確認');
select t.eq(t.st('u7'), 'left', '留停轉離職');
select t.eq(t.st('u8'), 'gone', '新通訊錄沒有的人');
insert into hr_confirms(username, effective_date, is_left) select username, hr_date, username = 'u4' from v_directory where state = 'ask';
select t.eq(t.st('u1') || t.st('u3') || t.st('u4'), 'activeactiveleft', '確認後不再詢問');
reset role;
