-- 平轉自動帶入：同事只登機電主約，平轉同一期由資料庫自動帶入
\set QUIET on
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
insert into profiles(id, username, name, role) values
  ('00000000-0000-0000-0000-00000000000a','adm','管理者','admin'), ('00000000-0000-0000-0000-00000000000b','stf','承辦','staff');

create schema t;
grant usage on schema t to authenticated, anon;
create function t.login(who text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', '00000000-0000-0000-0000-00000000000' || who)::text, false) $$;
create function t.eq(got anyelement, want anyelement, what text) returns void language plpgsql as $$
begin if got is distinct from want then raise exception '✗ %：應為 %，實際 %', what, want, got; end if; end $$;
create function t.fails(q text, pat text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm !~ pat then raise exception '✗ 錯誤訊息不對：% ← %', sqlerrm, q; end if; return; end;
  raise exception '✗ 應該被擋下：%', q;
end $$;
-- 依案件、合約、項目名稱找項目
create function t.it(c text, k text, n text) returns v_items language sql stable as
  $$ select * from v_items where case_id = c and unit = '機電' and block_kind = k and name = n $$;
create function t.save(i v_items, f jsonb, r jsonb default '[]') returns jsonb language sql as
  $$ select save_item(gen_random_uuid(), i.id, i.updated_at, f, r) $$;
create function t.bill(i v_items, d date, amt numeric) returns jsonb language sql as
  $$ select bill_items(gen_random_uuid(), d, null, 'AB123', d + 30, jsonb_build_array(jsonb_build_object('id', i.id, 'updated_at', i.updated_at, 'invoice_amount', amt))) $$;
create function t.recv(i v_items, d date, amt numeric) returns jsonb language sql as
  $$ select receive_items(gen_random_uuid(), d, jsonb_build_array(jsonb_build_object('id', i.id, 'amount', amt)), '支票', d + 5) $$;
create function t.tables(pzname text default '第三期') returns jsonb language sql as $$
  select jsonb_build_array(
    jsonb_build_object('unit','機電','kind','主約','title','機電表','contract',10000000,'items', x.a),
    jsonb_build_object('unit','機電','kind','平轉','title','平轉表','contract',12345678,'items', x.b))
  from (select '[{"name":"第一期","ratio":0.5},{"name":"第二期","ratio":0.3},{"name":"第三期","ratio":0.2}]'::jsonb a,
               jsonb_build_array('{"name":"第一期","ratio":0.5}'::jsonb,'{"name":"第二期","ratio":0.3}'::jsonb, jsonb_build_object('name',pzname,'ratio',0.2)) b) x $$;
create function t.mk(c text, tb jsonb) returns jsonb language sql as
  $$ select create_case(gen_random_uuid(), jsonb_build_object('id',c,'name','案'||c,'company','晨禎','mode','土機分開','mep_revenue_basis','平轉'), tb) $$;
grant execute on all functions in schema t to authenticated, anon;

set role authenticated;
select t.login('a');
select t.mk('P1', t.tables());
select t.eq((select count(*) from v_items p join v_items m on m.id = p.pz_of where p.case_id='P1' and p.name=m.name and p.block_kind='平轉' and m.block_kind='主約'), 3::bigint, '新增案件時逐期對應');

-- 請款：滿額請款＝平轉滿額
select t.login('b');
select t.bill(t.it('P1','主約','第一期'), '2026-10-01', 5000000);
select t.eq((t.it('P1','平轉','第一期')).invoice_amount, 6172839::numeric, '平轉請款金額');
select t.eq((t.it('P1','平轉','第一期')).bill_date, '2026-10-01'::date, '平轉請款日');
select t.eq((t.it('P1','平轉','第一期')).expected_receipt_date, '2026-10-31'::date, '平轉預計收款日');
select t.eq((t.it('P1','平轉','第一期')).invoice_no, 'AB123', '平轉發票號碼');
select t.eq((t.it('P1','平轉','第二期')).bill_date, null::date, '其他期不受影響');

-- 部分收款按比例，收齊＝平轉滿額
select t.recv(t.it('P1','主約','第一期'), '2026-11-01', 1000000);
select t.eq((t.it('P1','平轉','第一期')).received, 1234568::numeric, '部分收款按比例');
select t.recv(t.it('P1','主約','第一期'), current_date - 5, 4000000); -- 收齊超過 30 天會鎖定，日期要跟著今天走
select t.eq((t.it('P1','平轉','第一期')).received, 6172839::numeric, '收齊＝平轉滿額');
select t.eq((t.it('P1','平轉','第一期')).status, '已收齊', '平轉狀態');
select t.eq((select count(*) from receipts where item_id=(t.it('P1','平轉','第一期')).id and pay_method='支票' and due_date=receipt_date+5), 2::bigint, '收款方式與到期日');

-- 改收款、刪收款（金額、日期一起跟著變）
select t.save(t.it('P1','主約','第一期'), '{}', (select jsonb_agg(jsonb_build_object('id',id,'del',true)) from receipts where item_id=(t.it('P1','主約','第一期')).id and amount=4000000));
select t.eq((t.it('P1','平轉','第一期')).received, 1234568::numeric, '刪除收款');
-- 請款日改晚、收款日一起改晚：中途不可被平轉的舊收款日擋下
select t.save(t.it('P1','主約','第一期'), '{"bill_date":"2026-11-10","invoice_amount":4900000,"diff_reason":"業主扣款"}',
  (select jsonb_agg(jsonb_build_object('id',id,'receipt_date',current_date - 1,'amount',4900000)) from receipts where item_id=(t.it('P1','主約','第一期')).id));
select t.eq((t.it('P1','平轉','第一期')).invoice_amount, 6172839 - 123457::numeric, '差額按比例');
select t.eq((t.it('P1','平轉','第一期')).received, 6049382::numeric, '改金額後仍收齊');
select t.eq((t.it('P1','平轉','第一期')).last_receipt_date, current_date - 1, '收款日跟著改');
select t.eq((t.it('P1','平轉','第一期')).diff_reason, '業主扣款', '差額原因');
-- 清掉請款
select t.save(t.it('P1','主約','第一期'), '{"bill_date":null,"invoice_date":null,"invoice_amount":null,"diff_reason":null}', (select jsonb_agg(jsonb_build_object('id',id,'del',true)) from receipts where item_id=(t.it('P1','主約','第一期')).id));
select t.eq((t.it('P1','平轉','第一期')).status, '未請款', '清除請款');
select t.eq((t.it('P1','平轉','第一期')).received, 0::numeric, '清除收款');

-- 扣保留款 5%：平轉各自按平轉金額扣
select t.save(t.it('P1','主約','第二期'), '{"bill_date":"2026-10-05","expected_receipt_date":"2026-11-05","invoice_amount":2850000,"retention_deduct":150000}');
select t.eq((t.it('P1','平轉','第二期')).retention_deduct, 185185::numeric, '平轉保留款');
select t.eq((t.it('P1','平轉','第二期')).invoice_amount, (3703703 - 185185)::numeric, '平轉扣保留款後金額');

-- 發票作廢：平轉也留作廢紀錄、回到未請款；報表營業額調整用平轉金額
select void_invoices(gen_random_uuid(), (select jsonb_build_array(jsonb_build_object('id',(i).id,'updated_at',(i).updated_at)) from (select t.it('P1','主約','第二期') i) x), '2026-11-02', '作廢', '業主退回');
select t.eq((t.it('P1','平轉','第二期')).bill_date, null::date, '平轉回到未請款');
select t.eq((select sum(invoice_amount) from v_revenue_adj where case_id='P1' and counts_revenue and adj_kind='原請款'), 3518518::numeric, '作廢調整用平轉金額');
select t.eq((select count(*) from invoice_voids), 2::bigint, '兩邊各一筆作廢紀錄');

-- 平轉不能直接登打（登打人員與管理者都一樣）
do $$ declare w text; begin
  foreach w in array array['a','b'] loop
    perform t.login(w);
    perform t.fails($q$select t.bill(t.it('P1','平轉','第一期'), '2026-10-01', 1)$q$, '請改登機電');
    perform t.fails($q$select t.save(t.it('P1','平轉','第一期'), '{"site_forecast_date":null,"note":"x"}')$q$, '請改登機電');
    perform t.fails($q$select split_item(gen_random_uuid(), (t.it('P1','平轉','第一期')).id, null, '[{"name":"a","ratio":0.2},{"name":"b","ratio":0.3}]')$q$, '請改登機電');
    perform t.fails($q$select add_item(gen_random_uuid(), (t.it('P1','平轉','第一期')).block_id, null, 'x', 0.1, null, null, null)$q$, '請改登機電');
    perform t.fails($q$select remove_item((t.it('P1','平轉','第一期')).id)$q$, '請改登機電');
  end loop;
  perform t.login('b');
  perform t.bill(t.it('P1','主約','第三期'), '2026-10-01', 2000000);
  perform t.fails($q$insert into receipts(item_id, receipt_date, amount) values ((t.it('P1','平轉','第三期')).id, '2026-10-09', 1)$q$, '請改登機電');
end $$;

-- 補登 30 天以前收齊的款項：平轉不可因「收款超過 30 天鎖定」而卡住
select t.recv(t.it('P1','主約','第三期'), '2026-10-10', 2000000);
select t.eq((t.it('P1','平轉','第三期')).received, 2469136::numeric, '補登舊收款');

-- 拆分：依比例、依金額
select split_item(gen_random_uuid(), (t.it('P1','主約','第一期')).id, null, '[{"name":"第一期-1","ratio":0.2},{"name":"第一期-2","ratio":0.3}]');
select t.eq((select string_agg(name||':'||calc_amount, ',' order by seq) from v_items where case_id='P1' and block_kind='平轉'), '第一期-1:2469136,第一期-2:3703703,第二期:3703703,第三期:2469136', '依比例拆分');
select split_item(gen_random_uuid(), (t.it('P1','主約','第一期-1')).id, null, '[{"name":"甲","ratio":0.05,"amount":500001},{"name":"乙","ratio":0.15,"amount":1499999}]');
select t.eq((t.it('P1','平轉','甲')).calc_amount + (t.it('P1','平轉','乙')).calc_amount, 2469136::numeric, '依金額拆分合計不變');
select t.bill(t.it('P1','主約','乙'), '2026-12-01', 1499999);
select t.eq((t.it('P1','平轉','乙')).invoice_amount, (t.it('P1','平轉','乙')).calc_amount, '拆分後請款');
select t.eq((select count(*) from v_items p join v_items m on m.id=p.pz_of and m.name=p.name and m.seq=p.seq where p.case_id='P1'), 5::bigint, '拆分後仍逐期對應');

-- 排除追蹤（管理者直接改）、作廢合約項目
select t.login('a');
update items set excluded = true, excluded_note = '測試' where id = (t.it('P1','主約','第二期')).id;
select t.eq((t.it('P1','平轉','第二期')).excluded_note, '測試', '排除追蹤');
update items set excluded = false, excluded_note = null where id = (t.it('P1','主約','第二期')).id;
select t.eq((t.it('P1','平轉','第二期')).excluded, false, '恢復追蹤');
select set_item_void(gen_random_uuid(), (t.it('P1','主約','第二期')).id, null, '作廢', '取消');
select t.eq((t.it('P1','平轉','第二期')).counts_revenue, false, '作廢項目不計營業額');
select set_item_void(gen_random_uuid(), (t.it('P1','主約','第二期')).id, null, null, null);

-- 逐期新增的案件：新增、刪除期別
select t.mk('P2', '[{"unit":"機電","kind":"主約","title":"機電表","contract":10000000,"partial":true,"items":[{"name":"第一期","ratio":0.1}]},
  {"unit":"機電","kind":"平轉","title":"平轉表","contract":12345678,"partial":true,"items":[{"name":"第一期","ratio":0.1}]}]');
select t.login('b');
select add_item(gen_random_uuid(), (t.it('P2','主約','第一期')).block_id, null, '第二期', null, 1234567, '2027-01-05', null);
select t.eq((t.it('P2','平轉','第二期')).calc_amount, round(0.1234567 * 12345678), '新增期別');
select t.eq((t.it('P2','平轉','第二期')).pz_of, (t.it('P2','主約','第二期')).id, '新增期別有對應');
select t.eq((t.it('P2','平轉','第二期')).forecast_date, '2027-01-05'::date, '新增期別預估日');
select remove_item((t.it('P2','主約','第二期')).id);
select t.eq((select count(*) from v_items where case_id='P2'), 2::bigint, '刪除期別兩邊都刪');

-- 工地回報：清單不重複列平轉；回報日期帶到平轉
reset role;
insert into site_links(token, case_id) values ('tok', 'P2');
set role anon; select set_config('request.jwt.claims', '', false);
select t.eq((select string_agg(block_title, ',') from site_items('tok')), '機電表', '工地清單只列機電主約');
reset role;
do $$ begin perform site_report('tok', (t.it('P2','平轉','第一期')).id, '改日期', '2027-02-01', null, '王'); end $$;
set role authenticated; select t.login('b');
select t.eq((t.it('P2','主約','第一期')).site_forecast_date, '2027-02-01'::date, '舊畫面送平轉項目也記到機電');
select t.eq((t.it('P2','平轉','第一期')).site_forecast_date, '2027-02-01'::date, '工地預估帶到平轉');

-- 對不上的平轉表不連動，維持各自登打
select t.login('a');
select t.mk('P3', t.tables('別的名稱'));
select t.eq((select count(*) from v_items where case_id='P3' and pz_of is not null), 0::bigint, '名稱不同不連動');
select t.bill(t.it('P3','平轉','第一期'), '2026-10-01', 6172839);
select t.eq((t.it('P3','主約','第一期')).bill_date, null::date, '沒連動時各自登打');

-- 既有案件後來才加平轉：已登的請款、收款自動帶入
select t.mk('P4', jsonb_build_array(t.tables()->0));
select t.bill(t.it('P4','主約','第一期'), '2026-10-01', 5000000);
select t.recv(t.it('P4','主約','第一期'), '2026-11-01', 2500000);
select add_case_blocks(gen_random_uuid(), 'P4', jsonb_build_array(t.tables()->1), '平轉', 1);
select t.eq((t.it('P4','平轉','第一期')).invoice_amount, 6172839::numeric, '補帶請款');
select t.eq((t.it('P4','平轉','第一期')).received, 3086420::numeric, '補帶收款');

-- 沒有請收款的案件仍可刪除
select t.mk('P5', t.tables());
select delete_case(gen_random_uuid(), 'P5');
select t.eq((select count(*) from v_items where case_id='P5'), 0::bigint, '刪除案件');

-- 內部函式不可從外部呼叫
select t.fails('select _pz_sync(1)', 'permission denied');
reset role;
-- 兩邊筆數、狀態一致
select t.eq((select count(*) from v_items p join v_items m on m.id=p.pz_of where p.status<>m.status or p.bill_date is distinct from m.bill_date), 0::bigint, '兩邊狀態一致');
