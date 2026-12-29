-- 2026-12-29 移除「對策」：新版網站（不再填對策）上線後才套用，否則舊版存檔會出錯。已有人填過就停下來
do $$ begin
  if exists (select 1 from public.track_alerts where nullif(trim(action), '') is not null) then raise exception '已有人填過對策，先不要刪'; end if;
end $$;
drop function public.save_alert(uuid,text,text,bigint,text,text,date);
alter table public.track_alerts drop column action;
