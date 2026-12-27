-- 크롤링 후보 공고 삭제 전 건수 확인 — 읽기 전용(대표 결정 2026-12-06 「크롤링 후보 공고 전체 삭제」 4. 절차: 삭제 전 대상 건수·테이블별 건수).
-- 실행: ops-run-sql.yml(master, Lee 계정 수동, name=read-crawl-candidate-counts). run-sql-plan이 읽기 전용 트랜잭션을 건다. 데이터 변경 없음.
-- 삭제 migration(20261206120000_purge_crawl_candidates)도 적용 순간의 같은 건수를 NOTICE로 남긴다 — 이 조회와 그 기록·적용 뒤 운영 점검으로 전후를 대조한다.
-- 출력: 종류별·상태별 줄 수, 서로 다른 열쇠 수, 공개 공고 수(건드리지 않음 확인용). 원문·회사·연락처는 출력하지 않는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with a as (select kind, coalesce(meta->>'status', '-') status, name from public.research_artifacts where kind in ('location-hold', 'crawl-source', 'crawl-dedup'))
select 'research_artifacts|' || kind || '|' || status || '|' || count(*) from a group by kind, status
union all select 'research_artifacts|후보 열쇠(서로 다름)|-|' || count(distinct name) from a where kind in ('location-hold', 'crawl-source')
union all select 'research_artifacts|전체|-|' || count(*) from public.research_artifacts
union all select 'local_jobs|공개(active, 숨김 아님)|-|' || count(*) from public.local_jobs where active is true and admin_hidden is not true
union all select 'local_jobs|전체|-|' || count(*) from public.local_jobs
order by 1;
