-- 받는 곳(api/intake)으로 넘긴 글의 최근 6시간 건별 처리 결과·보류 사유 — 읽기 전용(대표 2026-12-13 "5건→20건 시험 기준에 따라 실제 수집부터 앱 노출까지 확인", 작업 그룹 #1503 7-3).
-- Muaban 2차 실행 49068604081: 받는 곳에 넘긴 16건이 모두 보류(held, 3~8초)로 끝나 그 사유를 본다. 조회 모양은 read-intake-outcomes.sql과 같고 기간만 6시간이다(그 파일은 고치면 고치기로 판정돼 새 파일로 둠).
-- 개인정보: 원문 글·전화·Zalo·원본 주소는 찍지 않는다. 사유 글자 안의 8자리 이상 숫자는 가린다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '이력 ' || left(a.name, 8) || ' #' || e.n || ' · ' || coalesce(a.payload->>'source', '?') || ' · ' || coalesce(e.v->>'at', '?') || ' · 단계 ' || coalesce(e.v->>'stage', '-')
       || ' · 결과 ' || coalesce(e.v->>'outcome', '-') || ' · 상태 ' || coalesce(e.v->>'status', '-')
       || ' · 사유 ' || left(regexp_replace(coalesce(e.v->>'reason', '-'), '[0-9]{8,}', '(숫자)', 'g'), 300) || ' · 공고 ' || coalesce(e.v->>'job_id', '-')
       || ' · 읽음 ' || coalesce(e.v->>'read_at', '-') || ' · 저장 ' || coalesce(e.v->>'saved_at', '-') || ' · 공개 ' || coalesce(e.v->>'published_at', '-')
       || ' · 공개 조회 ' || coalesce(e.v->>'listed_at', '-') || ' · 공개 못 한 사유 ' || coalesce(e.v->>'publish_reason', '-')
       || ' · 지점 원인 ' || coalesce(e.v->>'kinds', '-') || ' · 위치 코드 ' || coalesce(e.v->>'codes', '-')
       || ' · 회사 ' || left(coalesce(nullif(a.payload->>'company', ''), '없음'), 40) || ' · 제목 ' || left(coalesce(a.payload->>'title', '없음'), 50)
  from public.research_artifacts a,
       jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) with ordinality as e(v, n)
 where a.kind = 'crawl-source'
   and e.v->>'route' = 'intake'
   and coalesce(e.v->>'at', '') >= to_char((now() at time zone 'utc') - interval '6 hours', 'YYYY-MM-DD"T"HH24:MI')
 order by e.v->>'at', a.name, e.n;
select '보류함 ' || left(h.name, 8) || ' · 상태 ' || coalesce(h.meta->>'status', '?')
       || ' · 사유 ' || left(regexp_replace(coalesce(h.meta->>'reason', '-'), '[0-9]{8,}', '(숫자)', 'g'), 200)
       || ' · 보관 ' || coalesce(h.meta->>'held_at', '?') || ' · 확인 횟수 ' || coalesce(h.meta->>'attempts', '0')
       || ' · 실패 단계 ' || coalesce(h.meta#>>'{location_check,stage}', '-') || ' · 위치 코드 ' || coalesce(h.meta#>>'{location_check,codes}', '-')
       || ' · 회사 ' || left(coalesce(nullif(h.payload->>'company', ''), '없음'), 40)
  from public.research_artifacts h
 where h.kind = 'location-hold'
   and coalesce(h.meta->>'held_at', '') >= to_char((now() at time zone 'utc') - interval '6 hours', 'YYYY-MM-DD"T"HH24:MI')
 order by h.meta->>'held_at', h.name;
