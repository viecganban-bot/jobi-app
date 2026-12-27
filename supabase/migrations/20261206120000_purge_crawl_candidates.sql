-- 크롤링 후보 공고 전체 삭제(대표 결정 2026-12-06 「크롤링 후보 공고 전체 삭제」, 한 번만): 수집했지만 등록·공개되지 않은 후보 공고 데이터를 지운다.
-- 대상: 비공개 표 research_artifacts의 두 종류 — 보류함(location-hold, 상태와 관계없이 전부)·수집 원본 보관(crawl-source, LF 포함 39건 시험 수집분 포함).
-- 건드리지 않음: 공개 공고(local_jobs)·위치 원본(job_work_locations)·사업장 위치 기억·Google 검색 저장(map-r1-query)·그 밖의 종류(한국 그룹 조사 등).
-- 남기는 것(대표 결정 2): 같은 공고를 다시 수집하지 않게 하는 중복 확인용 기록만 — 같은 표의 새 종류 crawl-dedup, 줄 이름은 원래 열쇠 그대로
--   (_hold_name = 원문 주소+지점의 sha256), 내용은 출처·원문 주소·지점·원문 해시(content hash)와 원래 상태·사유만. 원문 글자·회사·연락처 등 후보 내용은 남기지 않는다.
--   대표 결정(2026-12-06 "기록만 남김"): 수집기는 이 기록을 읽지 않는다 — 코드 변경 없음, 규정(보류함 보존 등)은 그대로이고 이번 한 번만 지운다.
-- 삭제 전·후 건수는 이 실행 기록(NOTICE)과 운영 확인(supabase/tests/purge_crawl_candidates_production_check.sql)으로 대조한다.
-- 파일 하나가 한 트랜잭션 — 남은 줄이 있거나 기록 수가 맞지 않으면 RAISE로 전체 취소.
do $purge$
declare
  before_hold int; before_src int; before_names int; before_dedup int; before_public int; after_public int;
  by_status text; inserted int; deleted int; after_hold int; after_src int; after_dedup int;
begin
  if to_regclass('public.research_artifacts') is null then
    raise notice 'purge_crawl_candidates: research_artifacts 표 없음 — 할 일 없음';
    return;
  end if;

  select count(*) filter (where kind = 'location-hold'), count(*) filter (where kind = 'crawl-source'),
         count(distinct name) filter (where kind in ('location-hold', 'crawl-source')), count(*) filter (where kind = 'crawl-dedup')
    into before_hold, before_src, before_names, before_dedup
    from public.research_artifacts;
  -- 공개 공고 수(건드리지 않음 확인용, read-crawl-candidate-counts와 같은 기준: active이고 숨김 아님)
  if to_regclass('public.local_jobs') is not null then
    execute 'select count(*) from public.local_jobs where active is true and admin_hidden is not true' into before_public;
  end if;
  select coalesce(string_agg(s || '=' || n, ', ' order by s), '없음') into by_status
    from (select coalesce(meta->>'status', '(없음)') s, count(*) n from public.research_artifacts where kind = 'location-hold' group by 1) t;
  raise notice 'purge_crawl_candidates 삭제 전: location-hold=% (상태별 %), crawl-source=%, 서로 다른 열쇠=%, crawl-dedup=%, 공개 공고=%',
    before_hold, by_status, before_src, before_names, before_dedup, before_public;

  -- 중복 확인용 기록: 열쇠(줄 이름)마다 한 줄. 원문 해시는 수집기의 _text_hash와 같은 계산(원문 글자 UTF-8의 sha256).
  insert into public.research_artifacts(kind, name, payload, meta)
  select 'crawl-dedup', name,
         jsonb_strip_nulls(jsonb_build_object(
           'source', max(payload->>'source'),
           'source_id', max(payload->>'source_id'),
           'source_url', max(payload->>'source_url'),
           'branch_location', max(payload->>'branch_location'),
           'text_sha256', array_to_json(array_remove(array_agg(distinct x.h), null))::jsonb)),
         jsonb_strip_nulls(jsonb_build_object(
           'from_kinds', array_to_json(array_agg(distinct kind))::jsonb,
           'hold_status', max(meta->>'status') filter (where kind = 'location-hold'),
           'hold_reason', max(meta->>'reason') filter (where kind = 'location-hold'),
           'purged_at', now(),
           'decision', '대표 2026-12-06 크롤링 후보 공고 전체 삭제')) as meta
    from public.research_artifacts r
    cross join lateral (
      select encode(sha256(convert_to(coalesce(r.payload->>'source_text', ''), 'UTF8')), 'hex') h where r.payload ? 'source_text'
      union all select r.meta->>'text_sha256'
      union all select v->>'sha256' from jsonb_array_elements(case when jsonb_typeof(r.meta->'versions') = 'array' then r.meta->'versions' else '[]'::jsonb end) v
    ) x
   where kind in ('location-hold', 'crawl-source')
   group by name
  on conflict (kind, name) do nothing;
  get diagnostics inserted = row_count;

  delete from public.research_artifacts where kind in ('location-hold', 'crawl-source');
  get diagnostics deleted = row_count;

  select count(*) filter (where kind = 'location-hold'), count(*) filter (where kind = 'crawl-source'), count(*) filter (where kind = 'crawl-dedup')
    into after_hold, after_src, after_dedup
    from public.research_artifacts;
  if to_regclass('public.local_jobs') is not null then
    execute 'select count(*) from public.local_jobs where active is true and admin_hidden is not true' into after_public;
  end if;
  raise notice 'purge_crawl_candidates 삭제 후: 지운 줄=%, location-hold=%, crawl-source=%, crawl-dedup=% (새로 남긴 기록 %), 공개 공고=%',
    deleted, after_hold, after_src, after_dedup, inserted, after_public;
  if before_public is distinct from after_public then
    raise exception 'purge_crawl_candidates: 공개 공고 수가 바뀜(% → %)', before_public, after_public;
  end if;

  if after_hold <> 0 or after_src <> 0 then
    raise exception 'purge_crawl_candidates: 후보 줄이 남음(location-hold=%, crawl-source=%)', after_hold, after_src;
  end if;
  if deleted <> before_hold + before_src then
    raise exception 'purge_crawl_candidates: 지운 줄 수(%)가 삭제 전 건수(%)와 다름', deleted, before_hold + before_src;
  end if;
  if after_dedup <> before_dedup + inserted then
    raise exception 'purge_crawl_candidates: 중복 확인 기록 수가 맞지 않음(전 % + 새 % ≠ 후 %)', before_dedup, inserted, after_dedup;
  end if;
  if after_dedup < before_names then
    raise exception 'purge_crawl_candidates: 중복 확인 기록(%)이 지운 열쇠 수(%)보다 적음', after_dedup, before_names;
  end if;
end $purge$;
