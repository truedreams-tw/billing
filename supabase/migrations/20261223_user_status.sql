-- 管理頁「帳號」：讓管理者看到同仁是否已設定密碼、連結是否過期、最後使用時間
-- 只新增一個唯讀函式，不改任何資料表；只有管理者讀得到，也不回傳設定代碼
create or replace function public.user_status()
 returns table(id uuid, password_set boolean, link_expires_at timestamptz, last_seen_at timestamptz)
 language sql stable security definer set search_path to ''
as $function$
  -- 重設密碼會清掉 used_at，但舊密碼仍可登入，所以登入過也算已設定
  select p.id,
         c.used_at is not null or u.last_sign_in_at is not null,
         case when c.used_at is null then c.expires_at end,
         -- 保持登入的人不會更新 last_sign_in_at，要一併看連線的更新時間
         greatest(u.last_sign_in_at, (select max(s.updated_at) from auth.sessions s where s.user_id = p.id))
    from public.profiles p
    join auth.users u on u.id = p.id
    left join public.setup_codes c on c.user_id = p.id
   where public.my_role() = 'admin'
$function$;
revoke all on function public.user_status() from public, anon;
grant execute on function public.user_status() to authenticated;
