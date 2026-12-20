-- 2026-12-20 案件類別分四類：土機合併（同一付款比例表依比例拆土建／機電）、土機分開（土建、機電各有付款比例表）、純土建、純機電
-- 既有「合併」依土建／機電主約期別名稱比對結果分類（對上 6 成以上＝土機合併）；只有土建區塊的改為土建
alter table public.cases drop constraint if exists cases_mode_check;
update public.cases set mode = '土建' where mode = '合併' and id in ('OLD-世聯', 'OLD-世聯開工申報');
update public.cases set mode = '土機分開' where mode = '合併' and id in
  ('AA109','AA118','AA120','AA121','AA123','AA130','AA132','CC37','CC38','CC39','CC42','CC43','CC45','CC48','REPAIR');
update public.cases set mode = '土機合併' where mode = '合併';
alter table public.cases alter column mode set default '土機合併';
alter table public.cases add constraint cases_mode_check check (mode = any (array['土建','機電','土機合併','土機分開']));
