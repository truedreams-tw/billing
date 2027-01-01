-- 追蹤說明：承辦、工地、週報各存各的，誰都動不到別人的（接在 weekly_track_test 之後，共用 t.* 小工具）
\set QUIET on
reset role;
insert into auth.users values ('00000000-0000-0000-0000-00000000000c'), ('00000000-0000-0000-0000-00000000000d');
insert into profiles(id, username, name, role, active) values ('00000000-0000-0000-0000-00000000000c','stf2','承辦二','staff', true),
  ('00000000-0000-0000-0000-00000000000d','gone','已停用','staff', false);
create function t.notes(p bigint) returns text language sql stable as
  $$ select string_agg(source || coalesce('/' || author, '') || ':' || coalesce(note, '-'), ' | ' order by id) from track_notes where item_id = p $$;
grant usage on schema t to service_role;
grant execute on all functions in schema t to authenticated, anon, service_role;
set role authenticated;
select t.login('a');
select t.mk('N1', t.tables());
reset role;
insert into site_links(case_id, token) values ('N1', 'n1tok');
select set_config('request.jwt.claims', '', false);
insert into track_notes(item_id, source, note_date, note) values (t.id('N1','第一期'), '週報', _today_tw() - 1, '外牆八成');

-- 三種來源各存一筆
set role authenticated;
select t.login('b');
select track_reply(gen_random_uuid(), array[t.id('N1','第一期')], '暫時無法', null, '等使照');
reset role;
create table t.ids as select t.id('N1','第一期') a, t.id('N1','第二期') b;
grant select on t.ids to anon, authenticated;
set role anon;
select set_config('request.jwt.claims', '', false);
select site_report('n1tok', (select a from t.ids), '改日期', _today_tw() + 9, '缺料', '王主任');
reset role;
select t.eq(t.notes((select a from t.ids)), '週報:外牆八成 | 承辦/承辦:等使照 | 工地/王主任:缺料', '三種來源各一筆');
select t.eq((select new_date from track_notes where source = '工地' and item_id = (select a from t.ids)), _today_tw() + 9, '工地說的日期也留著');

-- 同一人同一天再改：只更新自己那一筆；說明沒送就保留，送空字串才是刪除
set role authenticated;
select t.login('b');
select track_reply(gen_random_uuid(), array[(select a from t.ids)], '暫時無法', null, '等使照核發');
select track_reply(gen_random_uuid(), array[(select a from t.ids)], '改日期', _today_tw() + 20, null);
select t.eq(t.notes((select a from t.ids)), '週報:外牆八成 | 承辦/承辦:等使照核發 | 工地/王主任:缺料', '同一天重改不新增，說明沒送就保留');
select t.eq((select (status, new_date)::text from track_notes where source = '承辦' and item_id = (select a from t.ids)), ('改日期'::text, _today_tw() + 20)::text, '結果更新成最後一次');
select track_reply(gen_random_uuid(), array[(select a from t.ids)], '可請款', null, '');
select t.eq(t.notes((select a from t.ids)), '週報:外牆八成 | 承辦/承辦:- | 工地/王主任:缺料', '刪掉說明只影響自己那一筆');
-- 另一位承辦：另存一筆
select t.login('c');
select track_reply(gen_random_uuid(), array[(select a from t.ids)], '暫時無法', null, '業主退件');
select t.eq(t.notes((select a from t.ids)), '週報:外牆八成 | 承辦/承辦:- | 工地/王主任:缺料 | 承辦/承辦二:業主退件', '不同人另存一筆');
-- 工地同一人同一天重送：更新；另一人：另存
set role anon;
select set_config('request.jwt.claims', '', false);
select site_report('n1tok', (select a from t.ids), '改日期', _today_tw() + 12, '缺料，下週到', '王主任');
select site_report('n1tok', (select a from t.ids), '照預估', null, null, '李工程師');
reset role;
select t.eq(t.notes((select a from t.ids)), '週報:外牆八成 | 承辦/承辦:- | 工地/王主任:缺料，下週到 | 承辦/承辦二:業主退件 | 工地/李工程師:-', '工地同名同日更新、不同人另存');
select t.eq((select count(*) from site_reports where item_id = (select a from t.ids)), 2::bigint, '工地回報紀錄也不重複增加');

-- 隔天的自己也動不到前一天的：另存一筆
set session_replication_role = replica;
update track_notes set note_date = note_date - 1, created_at = created_at - interval '1 day' where author = '承辦二';
set session_replication_role = origin;
set role authenticated;
select t.login('c');
select track_reply(gen_random_uuid(), array[(select a from t.ids)], '暫時無法', null, '業主重審');
reset role;
select t.eq((select count(*) from track_notes where author = '承辦二'), 2::bigint, '隔天另存');

-- 繞過畫面直接改資料庫，也一樣擋下（沒有登入身分，等於 Claude 或管理者直接下 SQL）
select set_config('request.jwt.claims', '', false);
select t.fails($$update track_notes set note = 'x' where author = '承辦二'$$, '只能改自己當天');
select t.fails($$update track_notes set note = 'x' where source = '工地'$$, '只能改自己當天');
select t.fails($$update track_notes set source = '承辦' where source = '週報'$$, '只能改自己當天');
select t.fails($$delete from track_notes where source = '工地'$$, '不能刪除');
select t.fails('truncate track_notes', '不能刪除');
select t.fails(format('update items set tracking_note = ''x'' where id = %s', (select a from t.ids)), 'track_notes');
update track_notes set note = '外牆八成五' where source = '週報' and item_id = (select a from t.ids); -- 比對週報當天可以更正自己寫的
set role authenticated;
select t.login('a');
select t.fails($$update track_notes set note = 'x'$$, 'permission denied');
select t.fails($$delete from track_notes$$, 'permission denied');
select t.fails($$insert into track_notes(item_id, source, note_date, note) select a, '工地', _today_tw(), 'x' from t.ids$$, 'permission denied');
select t.login('d');
select t.fails('select track_reply(gen_random_uuid(), array[(select a from t.ids)], ''可請款'', null, null)', '權限');
set role service_role;
select t.fails($$delete from public.track_notes$$, 'permission denied');
reset role;

-- 同一週報日期、同一項目不會重複
select set_config('request.jwt.claims', '', false);
select t.fails($$insert into track_notes(item_id, source, note_date, note) select a, '週報', _today_tw() - 1, '又一次' from t.ids$$, 'duplicate key');

-- 登打請款不清掉說明；刪除項目時才一起刪
set role authenticated;
select t.login('b');
select t.bill(t.it('N1','主約','第一期'), _today_tw(), 5000000);
select t.eq((select count(*) from track_notes where item_id = (select a from t.ids)), 6::bigint, '請款後說明都還在');
select track_reply(gen_random_uuid(), array[(select b from t.ids)], '已送件', null, '12/30 送件');
select t.eq((t.it('N1','主約','第二期')).tracking_note, to_char(_today_tw(), 'FMMM/FMDD') || '承辦：12/30 送件', '檢視的追蹤備註由各筆組成');
select t.login('a');
select remove_item((select b from t.ids));
select t.eq((select count(*) from track_notes where item_id = (select b from t.ids)), 0::bigint, '項目刪除時一起刪');
reset role;
