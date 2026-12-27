-- 운영 점검(읽기만): 20261206120000_purge_crawl_candidates 적용 뒤. 실패하면 RAISE. 건수는 NOTICE로 실행 기록에 남긴다(삭제 전 건수는 migration NOTICE).
do $chk$
declare hold int; src int; dedup int; leaked int; pub int;
begin
  select count(*) filter (where kind = 'location-hold'), count(*) filter (where kind = 'crawl-source'), count(*) filter (where kind = 'crawl-dedup'),
         count(*) filter (where kind = 'crawl-dedup' and (payload ? 'source_text' or payload ? 'company' or payload ? 'description'))
    into hold, src, dedup, leaked from public.research_artifacts;
  if to_regclass('public.local_jobs') is not null then
    execute 'select count(*) from public.local_jobs where active is true and admin_hidden is not true' into pub;
  end if;
  raise notice 'purge_crawl_candidates 운영 점검: location-hold=%, crawl-source=%, crawl-dedup=%, 공개 공고=%', hold, src, dedup, pub;
  -- 적용 뒤 새 수집으로 생긴 줄은 정상(규정은 그대로) — 이 migration이 남긴 기록 시각 이전의 후보 줄만 남으면 안 된다
  if exists (select 1 from public.research_artifacts r where r.kind in ('location-hold', 'crawl-source')
              and exists (select 1 from public.research_artifacts d where d.kind = 'crawl-dedup' and d.name = r.name and d.meta ? 'purged_at')
              and coalesce((r.meta->>'held_at')::timestamptz, (r.meta->>'first_at')::timestamptz, now()) <
                  (select min((d.meta->>'purged_at')::timestamptz) from public.research_artifacts d where d.kind = 'crawl-dedup' and d.meta ? 'purged_at')) then
    raise exception 'purge check: 삭제 전 후보 줄이 남음';
  end if;
  if leaked > 0 then raise exception 'purge check: 중복 확인 기록에 후보 내용이 남음(% 줄)', leaked; end if;
end $chk$;
