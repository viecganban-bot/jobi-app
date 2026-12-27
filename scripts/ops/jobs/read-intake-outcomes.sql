-- 받는 곳(api/intake)으로 넘긴 글의 건별 처리 결과·사유 확인 — 읽기 전용(대표 2026-12-12 "원인 파악용 조회 SQL 작성은 허용", 작업 그룹 #1503 Muaban 1차 5건: 새 공고 1건·미등록 4건의 사유).
-- 받는 곳은 등록·보류·제외·수집 금지·오류를 모두 수집 원본 이력(research_artifacts 종류 crawl-source, meta.history)에 남긴다(api/_lib/intake-store.ts receiveJob) — 그 이력과 같은 기간의 보류함 줄·연결된 공고를 읽는다.
-- 읽기 전용(데이터 변경 없음). 실행: ops-run-sql.yml(병합 즉시 자동 + master, Lee 계정 수동, name=read-intake-outcomes). run-sql-plan이 읽기 전용 트랜잭션을 건다.
-- 대상: 최근 72시간에 받는 곳 경로(route=intake) 이력이 있는 원본 — 공고 번호·날짜를 고정하지 않는다.
-- 개인정보: 원문 글·전화·Zalo·원본 주소는 찍지 않는다. 사유 글자 안의 8자리 이상 숫자는 가린다. 제목·회사·지역 칸·지도 후보(업체 이름)만 보인다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '원본 ' || left(a.name, 8) || ' · ' || coalesce(a.payload->>'source', '?') || ':' || coalesce(a.payload->>'source_id', '?')
       || ' · 제목 ' || left(coalesce(a.payload->>'title', '없음'), 60) || ' · 회사 칸 ' || left(coalesce(nullif(a.payload->>'company', ''), '없음'), 40)
       || ' · 지역 칸 ' || left(coalesce(nullif(a.payload->>'location', ''), '없음'), 50) || ' · 지점 ' || left(coalesce(nullif(a.payload->>'branch_location', ''), '-'), 50)
       || ' · 원문 ' || length(coalesce(a.payload->>'source_text', '')) || '자'
       || ' · 처음 ' || coalesce(a.meta->>'first_at', '?') || ' · 마지막 ' || coalesce(a.meta->>'last_at', '?')
  from public.research_artifacts a
 where a.kind = 'crawl-source'
   and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e
                where e->>'route' = 'intake' and left(coalesce(e->>'at', ''), 10) >= to_char((now() at time zone 'utc') - interval '72 hours', 'YYYY-MM-DD'))
 order by a.meta->>'first_at', a.name;
select '이력 ' || left(a.name, 8) || ' #' || e.n || ' · ' || coalesce(e.v->>'at', '?') || ' · 단계 ' || coalesce(e.v->>'stage', '-') || ' · 경로 ' || coalesce(e.v->>'route', '-')
       || ' · 결과 ' || coalesce(e.v->>'outcome', '-') || ' · 상태 ' || coalesce(e.v->>'status', '-')
       || ' · 사유 ' || left(regexp_replace(coalesce(e.v->>'reason', '-'), '[0-9]{8,}', '(숫자)', 'g'), 300) || ' · 공고 ' || coalesce(e.v->>'job_id', '-')
       || ' · 읽음 ' || coalesce(e.v->>'read_at', '-') || ' · 받음 ' || coalesce(e.v->>'received_at', '-') || ' · 저장 ' || coalesce(e.v->>'saved_at', '-')
       || ' · 공개 ' || coalesce(e.v->>'published_at', '-') || ' · 공개 못 한 사유 ' || coalesce(e.v->>'publish_reason', '-')
       || ' · 지점 원인 ' || coalesce(e.v->>'kinds', '-') || ' · 위치 코드 ' || coalesce(e.v->>'codes', '-') || ' · 반복 ' || coalesce(e.v->>'count', '1')
  from public.research_artifacts a,
       jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) with ordinality as e(v, n)
 where a.kind = 'crawl-source'
   and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) x
                where x->>'route' = 'intake' and left(coalesce(x->>'at', ''), 10) >= to_char((now() at time zone 'utc') - interval '72 hours', 'YYYY-MM-DD'))
 order by a.meta->>'first_at', a.name, e.n;
select '보류함 ' || left(h.name, 8) || ' · 상태 ' || coalesce(h.meta->>'status', '?')
       || ' · 사유 ' || left(regexp_replace(coalesce(h.meta->>'reason', '-'), '[0-9]{8,}', '(숫자)', 'g'), 200)
       || ' · 보관 ' || coalesce(h.meta->>'held_at', '?') || ' · 확인 횟수 ' || coalesce(h.meta->>'attempts', '0')
       || ' · ' || coalesce(h.payload->>'source', '?') || ':' || coalesce(h.payload->>'source_id', '?')
       || ' · 제목 ' || left(coalesce(h.payload->>'title', '없음'), 60) || ' · 회사 ' || left(coalesce(nullif(h.payload->>'company', ''), '없음'), 40)
       || ' · 지점 ' || left(coalesce(nullif(h.payload->>'branch_location', ''), nullif(h.payload->>'location', ''), '-'), 60)
       || ' · 제외 구분 ' || coalesce(h.meta#>>'{location_check,exclusion}', '-') || ' · 실패 단계 ' || coalesce(h.meta#>>'{location_check,stage}', '-')
       || ' · 위치 코드 ' || coalesce(h.meta#>>'{location_check,codes}', '-') || ' · 다시 판독 ' || coalesce(h.meta#>>'{location_check,reread}', '-')
       || ' · 지도 후보 ' || left(coalesce(h.meta#>>'{location_check,candidates}', '-'), 400)
  from public.research_artifacts h
 where h.kind = 'location-hold'
   and (left(coalesce(h.meta->>'held_at', ''), 10) >= to_char((now() at time zone 'utc') - interval '72 hours', 'YYYY-MM-DD')
        or h.name in (select a.name from public.research_artifacts a
                       where a.kind = 'crawl-source'
                         and exists (select 1 from jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) x
                                      where x->>'route' = 'intake' and left(coalesce(x->>'at', ''), 10) >= to_char((now() at time zone 'utc') - interval '72 hours', 'YYYY-MM-DD'))))
 order by h.meta->>'held_at', h.name;
select '연결 공고 #' || j.id || ' · 회사 ' || left(coalesce(j.company, '없음'), 40) || ' · 제목 ' || left(coalesce(j.title, '없음'), 60)
       || ' · origin ' || coalesce(j.origin::text, '없음') || ' · active ' || coalesce(j.active::text, '없음') || ' · admin_hidden ' || coalesce(j.admin_hidden::text, '없음')
       || ' · publish_gate_reason ' || coalesce(j.publish_gate_reason::text, '없음') || ' · duplicate_status ' || coalesce(j.duplicate_status::text, '없음') || ' · created_at ' || j.created_at
  from public.local_jobs j
 where j.id in (select case when coalesce(e->>'job_id', '') <> '' and not (e->>'job_id' ~ '[^0-9]') then (e->>'job_id')::bigint end
                  from public.research_artifacts a,
                       jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e
                 where a.kind = 'crawl-source' and e->>'route' = 'intake'
                   and left(coalesce(e->>'at', ''), 10) >= to_char((now() at time zone 'utc') - interval '72 hours', 'YYYY-MM-DD'))
 order by j.id;
