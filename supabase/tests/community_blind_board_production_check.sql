-- 읽기 전용 점검(데이터 변경 없음): 익명 게시판의 칸·권한이 기대대로인지.
\set ON_ERROR_STOP 1
do $$
declare t text; r text;
begin
  foreach t in array array['community_posts', 'community_comments', 'community_company_reviews'] loop
    foreach r in array array['anon', 'authenticated'] loop
      if has_column_privilege(r, 'public.' || t, 'author_id', 'select') then raise exception 'community blind: %가 %의 계정 번호를 읽을 수 있음', r, t; end if;
      if not has_column_privilege(r, 'public.' || t, 'created_at', 'select') then raise exception 'community blind: %가 %를 못 읽음', r, t; end if;
      if has_column_privilege(r, 'public.' || t, 'hidden', 'insert') then raise exception 'community blind: %가 %의 가림을 정할 수 있음', r, t; end if;
    end loop;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and cmd = 'SELECT' and qual like '%hidden%') then raise exception 'community blind: % 가림 정책 없음', t; end if;
  end loop;
  foreach t in array array['community_likes', 'community_comment_likes', 'community_channel_follows'] loop
    if has_table_privilege('anon', 'public.' || t, 'select') then raise exception 'community blind: 비로그인이 %를 읽을 수 있음', t; end if;
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'community blind: % RLS 꺼짐', t; end if;
  end loop;
  if has_column_privilege('authenticated', 'public.community_comments', 'is_author', 'insert') then raise exception 'community blind: 작성자 표시를 요청이 정할 수 있음'; end if;
  if (select count(*) from public.community_channels) <> 8 then raise exception 'community blind: 채널이 8개가 아님'; end if;
  if (select count(*) from pg_trigger where not tgisinternal and tgname in ('community_posts_guard', 'community_comments_guard', 'community_reviews_guard', 'community_hide_reported')) <> 4 then raise exception 'community blind: 보호 트리거 누락'; end if;
end $$;
select 'PASS: community_blind_board production check' as result;
