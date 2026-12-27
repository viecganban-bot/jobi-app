-- 읽기 전용 점검(데이터 변경 없음): 커뮤니티 번역 표의 권한.
\set ON_ERROR_STOP 1
do $$
declare r text;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.community_translations'::regclass) then raise exception 'community translations: RLS 꺼짐'; end if;
  foreach r in array array['anon', 'authenticated'] loop
    if has_any_column_privilege(r, 'public.community_translations', 'insert,update') then raise exception 'community translations: %가 쓸 수 있음', r; end if;
    if not has_column_privilege(r, 'public.community_translations', 'pairs', 'select') then raise exception 'community translations: %가 못 읽음', r; end if;
    if has_column_privilege(r, 'public.community_translations', 'failed', 'select') then raise exception 'community translations: %가 실패 기록을 읽음', r; end if;
  end loop;
  if not exists (select 1 from public.external_api_limits where api = 'anthropic_translate_community') then raise exception 'community translations: 월 한도 없음'; end if;
end $$;
select 'PASS: community_translations production check' as result;
