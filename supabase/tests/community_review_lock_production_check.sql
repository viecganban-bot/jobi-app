-- 읽기 전용 점검(데이터 변경 없음): 회사 평가 잠금이 DB에서 지켜지는지.
\set ON_ERROR_STOP 1
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    if has_table_privilege(r, 'public.community_company_reviews', 'insert') or has_any_column_privilege(r, 'public.community_company_reviews', 'insert') then raise exception 'review lock: %가 확인 없이 평가를 넣을 수 있음', r; end if;
    if has_any_column_privilege(r, 'public.community_company_reviews', 'update') then raise exception 'review lock: %가 평가를 고칠 수 있음', r; end if;
    if has_column_privilege(r, 'public.community_company_reviews', 'author_id', 'select') then raise exception 'review lock: %가 계정 번호를 읽을 수 있음', r; end if;
    if has_any_column_privilege(r, 'public.community_review_tries', 'select') then raise exception 'review lock: %가 시도 기록을 읽을 수 있음', r; end if;
  end loop;
  if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'community_company_reviews' and cmd = 'SELECT'
                 and qual like '%community_review_state%' and qual like '%community_review_is_top%' and qual like '%hidden%') then raise exception 'review lock: 잠금 규칙 없음'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.community_review_tries'::regclass) then raise exception 'review lock: 시도 기록 RLS 꺼짐'; end if;
end $$;
select 'PASS: community_review_lock production check' as result;
