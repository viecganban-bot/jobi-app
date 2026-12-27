-- 시험(폐기용 DB): 기록·집계·제외 규칙·빈 상태. (상한·세부는 search_term_counts.pglite.test.mjs)
begin;
do $t$ declare n int;
begin
  if (select count(*) from public.top_search_terms(8)) <> 0 then raise exception '1: 빈 상태는 0줄이어야 함'; end if;
  for i in 1..4 loop perform public.record_search_term('  Nhân   Viên  Kho '); end loop;
  if (select count(*) from public.top_search_terms(8)) <> 0 then raise exception '2: 5회 미만은 노출되면 안 됨'; end if;
  perform public.record_search_term('nhân viên kho');
  if (select hits from public.top_search_terms(8) where term = 'nhân viên kho') <> 5 then raise exception '3: 정규화 후 5회로 합쳐져야 함'; end if;
  if public.record_search_term('0912 345 678') or public.record_search_term('a@b.com') or public.record_search_term('fuck') or public.record_search_term('x') then raise exception '4: 제외 규칙이 안 걸림'; end if;
  select count(*) into n from public.search_term_daily; if n <> 1 then raise exception '5: 제외어가 저장됨(%)', n; end if;
  raise notice 'search_term_counts local check passed';
end $t$;
rollback;
