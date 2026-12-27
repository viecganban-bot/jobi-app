-- Read-only: 이름을 바꾸기 전(2026-12-24까지)에 쓴 운영자 글에 예전 서비스 이름이 남아 있지 않다(대표 2026-12-24).
do $$ begin
  if exists (select 1 from public.community_posts where created_at < '2026-12-25' and author_name like 'Ban quản trị Việc gần %'
             and (author_name || title || body) like '%Việc gần Bạn%') then
    raise exception 'community_admin_name: 운영자 글에 예전 이름이 남음';
  end if;
  raise notice 'community_admin_name production check passed';
end $$;
