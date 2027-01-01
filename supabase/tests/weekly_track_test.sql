-- 每週追蹤與最新預計收款日（接在 pz_sync_test 之後，共用 t.* 小工具）
\set QUIET on
reset role;
create function t.id(c text, n text) returns bigint language sql stable as $$ select (t.it(c,'主約',n)).id $$;
grant execute on all functions in schema t to authenticated;
set role authenticated;
select t.login('a');
select t.mk('W1', t.tables());

-- 承辦回覆
select t.login('b');
select track_reply(gen_random_uuid(), array[t.id('W1','第一期'), t.id('W1','第二期')], '改日期', _today_tw() + 5, null);
select t.eq((t.it('W1','主約','第二期')).site_forecast_date, _today_tw() + 5, '一次改兩筆日期');
select t.eq((t.it('W1','主約','第二期')).site_forecast_by, '承辦', '記下是誰改的');
select t.eq((t.it('W1','平轉','第二期')).site_forecast_date, _today_tw() + 5, '平轉跟著改');
select t.fails(format('select track_reply(gen_random_uuid(), array[%s], ''改日期'', _today_tw() - 1, null)', t.id('W1','第一期')), '不能早於今天');
select t.fails(format('select track_reply(gen_random_uuid(), array[%s], ''暫時無法'', null, ''  '')', t.id('W1','第一期')), '原因');
select t.fails('select track_reply(gen_random_uuid(), array[-5]::bigint[], ''可請款'', null, null)', '找不到');
select track_reply(gen_random_uuid(), array[t.id('W1','第一期')], '可請款', null, '已完成');
select t.eq((t.it('W1','主約','第一期')).ready_date, _today_tw(), '可請款起算日');
select track_reply(gen_random_uuid(), array[t.id('W1','第一期')], '暫時無法', null, '等使照');
select t.eq((t.it('W1','主約','第一期')).ready_date, null::date, '改成暫時無法就不算可請款');
select t.eq((t.it('W1','主約','第一期')).tracking_note, to_char(_today_tw(), 'FMMM/FMDD') || '承辦：等使照', '原因');

-- 請款後清掉請款前的追蹤狀態；預計收款日＝原預定
select t.bill(t.it('W1','主約','第一期'), _today_tw() - 40, 5000000);
select t.eq((t.it('W1','主約','第一期')).track_state, null::text, '請款後清掉狀態');
select t.fails(format('select track_reply(gen_random_uuid(), array[%s], ''可請款'', null, null)', t.id('W1','第一期')), '已經登打請款');

-- 原預定收款日：承辦不能改、管理者可以改錯字；最新預計收款日承辦可以改，平轉一起變
select t.fails($$select t.save(t.it('W1','主約','第一期'), '{"expected_receipt_date":"2030-01-01"}')$$, '原預定收款日');
select save_alert(gen_random_uuid(), '過期未收', 'W1', t.id('W1','第一期'), '業主簽核中', _today_tw() + 9);
select t.eq((t.it('W1','主約','第一期')).latest_receipt_date, _today_tw() + 9, '最新預計收款日');
select t.eq((t.it('W1','主約','第一期')).expected_receipt_date, _today_tw() - 10, '原預定不動');
select t.eq((t.it('W1','平轉','第一期')).latest_receipt_date, _today_tw() + 9, '平轉的最新預計收款日');
select t.eq((t.it('W1','平轉','第一期')).receipt_reason, '業主簽核中', '平轉的原因');
select t.eq((t.it('W1','主約','第一期')).receipt_updated_at is not null, true, '更新時間');
select t.fails(format('select save_alert(gen_random_uuid(), ''過期未收'', ''W1'', %s, null, _today_tw() - 3)', t.id('W1','第一期')), '不能早於今天');
select t.fails(format('select save_alert(gen_random_uuid(), ''過期未收'', ''P1'', %s, null, null)', t.id('W1','第一期')), '找不到');
select t.save(t.it('W1','主約','第一期'), jsonb_build_object('latest_receipt_date', _today_tw() + 20));
select t.eq((t.it('W1','主約','第一期')).latest_receipt_date, _today_tw() + 20, '登打視窗也能改');

-- 異常：同一案重填是更新，不會多一列；列入只有管理者能按
select save_alert(gen_random_uuid(), '進度落差過大', 'W1', null, '介面落後', _today_tw() + 30);
select save_alert(gen_random_uuid(), '進度落差過大', 'W1', null, '介面落後2', null);
select t.eq((select count(*) from track_alerts where kind='進度落差過大' and case_id='W1' and item_id is null), 1::bigint, '同案一列');
-- 分開填：帶入整案內容、逐筆存；改回後各筆仍保留，再分開不會蓋掉
select split_alert(gen_random_uuid(), 'W1', array[t.id('W1','第二期'), t.id('W1','第三期')], true);
select t.eq((select string_agg(reason, ',') from track_alerts where kind='進度落差過大' and item_id is not null), '介面落後2,介面落後2', '帶入整案原因');
select save_alert(gen_random_uuid(), '進度落差過大', 'W1', t.id('W1','第二期'), '缺料', _today_tw() + 5);
-- 分開填的日期就是工地預估請款日；沒帶日期只改原因，不動日期
select t.eq((t.it('W1','主約','第二期')).site_forecast_date, _today_tw() + 5, '寫回工地預估日');
select t.eq((t.it('W1','主約','第二期')).site_forecast_at is not null, true, '記下更新時間');
select save_alert(gen_random_uuid(), '進度落差過大', 'W1', t.id('W1','第二期'), '缺料', null);
select t.eq((t.it('W1','主約','第二期')).site_forecast_date, _today_tw() + 5, '沒帶日期就不動');
select t.fails(format('select save_alert(gen_random_uuid(), ''進度落差過大'', ''W1'', %s, null, _today_tw() - 1)', t.id('W1','第二期')), '不能早於今天');
select t.fails(format('select save_alert(gen_random_uuid(), ''進度落差過大'', ''W1'', %s, null, _today_tw() + 9)', t.id('W1','第一期')), '已經登打請款');
select split_alert(gen_random_uuid(), 'W1', array[t.id('W1','第二期'), t.id('W1','第三期')], false);
select t.eq((select reason || split from track_alerts where kind='進度落差過大' and case_id='W1' and item_id is null), '介面落後2false', '改回');
select split_alert(gen_random_uuid(), 'W1', array[t.id('W1','第二期')], true);
select t.eq((select reason from track_alerts where kind='進度落差過大' and item_id = t.id('W1','第二期')), '缺料', '再分開不蓋掉');
select split_alert(gen_random_uuid(), 'W1', array[t.id('W1','第二期')], false);
select t.fails(format('select split_alert(gen_random_uuid(), ''P1'', array[%s], true)', t.id('W1','第二期')), '找不到');
select t.fails($$select save_alert(gen_random_uuid(), '過期未收', 'W1', null, 'x', null)$$, '種類和項目不符');
select t.fails($$select include_alerts(gen_random_uuid(), '2027-01-07', '[]', true)$$, '只有管理者');
select t.fails($$select set_trackers(gen_random_uuid(), '[]')$$, '只有管理者');
select t.fails($$update track_alerts set reason = 'x'$$, 'permission denied');
select t.login('a');
select include_alerts(gen_random_uuid(), '2027-01-07', '[{"kind":"進度落差過大","case_id":"W1"}]', true);
select t.eq((select included_for from track_alerts where kind='進度落差過大' and case_id='W1' and item_id is null), '2027-01-07'::date, '列入');
select t.eq((select reason from track_alerts where kind='進度落差過大' and case_id='W1' and item_id is null), '介面落後2', '列入不影響原因');
select set_trackers(gen_random_uuid(), '[{"id":"W1","civil":"甲","mep":" "}]');
select t.eq((select track_civil || coalesce(track_mep,'-') from cases where id='W1'), '甲-', '承辦');

-- 推測確認
reset role;
insert into site_refs(case_id, unit, item_id, note, report_date, ask) values ('W1','機電',(select id from v_items where case_id='W1' and block_kind='主約' and name='第三期'),'推測已完成','2026-12-20',true);
set role authenticated;
select answer_ref(gen_random_uuid(), (select max(id) from site_refs), true);
select t.eq((t.it('W1','主約','第三期')).ready_date, '2026-12-20'::date, '確認可請款');
select t.fails(format('select answer_ref(gen_random_uuid(), %s, false)', (select max(id) from site_refs)), '已經有人確認過');

-- 發票作廢：收款日一併清掉；改案號：異常與參考跟著走
select void_invoices(gen_random_uuid(), jsonb_build_array(jsonb_build_object('id', x.id, 'updated_at', x.updated_at)), _today_tw(), '作廢', '退回') from t.it('W1','主約','第一期') x;
select t.eq((t.it('W1','主約','第一期')).latest_receipt_date, null::date, '作廢後清掉最新預計收款日');
select update_case(gen_random_uuid(), 'W1', '{"mode":"土機分開","bill_together":true}');
select t.eq((select bill_together from cases where id = 'W1'), true, '同名項目一起請款');
select update_case(gen_random_uuid(), 'W1', '{"id":"W2"}');
select t.eq((select bill_together from cases where id = 'W2'), true, '沒送這一欄就不變');
select update_case(gen_random_uuid(), 'W2', '{"mode":"土機合併","bill_together":true}');
select t.eq((select bill_together from cases where id = 'W2'), false, '不是土機分開就不勾');
select t.eq((select count(*) from track_alerts where case_id='W2') > 0, true, '改案號');
select t.eq((select count(*) from site_refs where case_id='W2'), 1::bigint, '改案號：參考');
reset role;

-- 登打視窗改工地預估請款日（save_item 曾經漏掉這一欄）
set role authenticated;
select t.login('b');
select track_reply(gen_random_uuid(), array[t.id('W2','第三期')], '暫時無法', null, '等使照');
select t.save(t.it('W2','主約','第三期'), jsonb_build_object('site_forecast_date', _today_tw() + 40));
select t.eq((t.it('W2','主約','第三期')).site_forecast_date, _today_tw() + 40, '登打視窗改的工地預估日有存');
select t.eq((t.it('W2','主約','第三期')).site_forecast_by, '承辦', '登打視窗改的也記下是誰');
select t.eq((t.it('W2','主約','第三期')).track_state, null::text, '有新日期就不算暫時無法');
select t.save(t.it('W2','主約','第三期'), '{"note":"只改備註"}');
select t.eq((t.it('W2','主約','第三期')).site_forecast_date, _today_tw() + 40, '沒送日期就不動');
select t.fails(format('select t.save(t.it(''W2'',''主約'',''第三期''), jsonb_build_object(''site_forecast_date'', _today_tw() - 1))'), '不能早於今天');
select t.save(t.it('W2','主約','第三期'), '{"site_forecast_date":null}');
select t.eq((t.it('W2','主約','第三期')).site_forecast_date, null::date, '可以清空');
reset role;

-- 追減（負數）和同一次請款一起沖抵：批次收款正負一起登，也可以在登打視窗登負數
insert into items(id, block_id, seq, name, ratio, est_amount, amount_locked, bill_date, invoice_amount) overriding system value
  select 900000 + k, (t.it('W2','主約','第三期')).block_id, 90 + k, '追加減' || k, null, a, true, _today_tw() - 3, a from (values (1, 500), (2, -200), (3, -50)) v(k, a);
set role authenticated;
select t.login('b');
select t.eq((receive_items(gen_random_uuid(), _today_tw(), '[{"id":900001,"amount":500},{"id":900002,"amount":-200}]', '匯款', null)->>'total')::numeric, 300::numeric, '正負一起收');
select t.eq((t.it('W2','主約','追加減2')).received, -200::numeric, '追減收負數');
select t.eq((t.it('W2','主約','追加減2')).status, '已收齊', '追減沖抵後收齊');
select t.save(t.it('W2','主約','追加減3'), '{}', jsonb_build_array(jsonb_build_object('receipt_date', _today_tw(), 'amount', -50, 'pay_method', '匯款')));
select t.eq((t.it('W2','主約','追加減3')).received, -50::numeric, '登打視窗登負數收款');
reset role;
