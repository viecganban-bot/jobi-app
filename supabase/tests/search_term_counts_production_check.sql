-- 운영 점검(읽기 전용): 인기 검색어 집계(이슈 #1225). 표 RLS·직접 접근 차단·함수만 공개. 데이터는 읽지 않는다.
do $check$
declare r text;
begin
  foreach r in array array['search_term_daily', 'search_term_day_totals'] loop
    if not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname = r and c.relrowsecurity) then
      raise exception '% 표 없음 또는 RLS 꺼짐', r;
    end if;
    if has_table_privilege('anon', 'public.' || r, 'select,insert,update,delete') or has_table_privilege('authenticated', 'public.' || r, 'select,insert,update,delete') then
      raise exception '% 표를 클라이언트가 직접 접근할 수 있음', r;
    end if;
  end loop;
  if not has_function_privilege('anon', 'public.record_search_term(text)', 'execute') then raise exception '기록 함수가 비회원에게 안 열림'; end if;
  if not has_function_privilege('anon', 'public.top_search_terms(integer)', 'execute') then raise exception '조회 함수가 비회원에게 안 열림'; end if;
  if has_function_privilege('anon', 'public.search_term_normalize(text)', 'execute') or has_function_privilege('anon', 'public.search_term_is_excluded(text)', 'execute') then
    raise exception '내부 보조 함수가 클라이언트에 열려 있음';
  end if;
  raise notice 'search_term_counts production check passed';
end $check$;
