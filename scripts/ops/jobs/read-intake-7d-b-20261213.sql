-- (read-intake-7d-20261213.sql의 집계 문장 오류 — group by에 count가 들어감 — 를 고친 새 파일. 그 파일은 고치면 고치기로 판정돼 새로 둠)
-- 받는 곳(api/intake)을 거친 최근 7일 처리 결과 — 저장·공개·공개 조회·화면 감사 단계가 실제로 어디까지 갔는지 읽기 전용 조회(대표 2026-12-13 "저장·공개·화면 감사 단계 다시 검사").
-- 개인정보: 원문 글·전화·Zalo·원본 주소는 찍지 않는다. 사유 글자 안의 8자리 이상 숫자는 가린다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
-- ① 단계·결과·사유별 건수(수집원별)
select '집계 ' || s.src || ' · 단계 ' || s.stage || ' · 결과 ' || s.outcome || ' · 사유 ' || s.reason || ' · ' || s.n
  from (select coalesce(a.payload->>'source', '?') src, coalesce(e.v->>'stage', '-') stage, coalesce(e.v->>'outcome', '-') outcome,
               left(regexp_replace(coalesce(e.v->>'reason', '-'), '[0-9]{8,}', '(숫자)', 'g'), 80) reason, count(*) n
          from public.research_artifacts a,
               jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e(v)
         where a.kind = 'crawl-source' and e.v->>'route' = 'intake'
           and coalesce(e.v->>'at', '') >= to_char((now() at time zone 'utc') - interval '7 days', 'YYYY-MM-DD"T"HH24:MI')
         group by 1, 2, 3, 4) s
 order by s.src, s.stage, s.outcome, s.reason;
-- ② 공고 번호가 생긴 줄(저장까지 간 것)의 단계별 시각
select '저장 ' || coalesce(a.payload->>'source', '?') || ' · 공고 ' || (e.v->>'job_id') || ' · 결과 ' || coalesce(e.v->>'outcome', '-') || ' · 상태 ' || coalesce(e.v->>'status', '-')
       || ' · 읽음 ' || coalesce(e.v->>'read_at', '-') || ' · 넘김 ' || coalesce(e.v->>'at', '-') || ' · 저장 ' || coalesce(e.v->>'saved_at', '-')
       || ' · 공개 ' || coalesce(e.v->>'published_at', '-') || ' · 공개 조회 ' || coalesce(e.v->>'listed_at', '-')
       || ' · 공개 못 한 사유 ' || left(coalesce(e.v->>'publish_reason', '-'), 120)
  from public.research_artifacts a,
       jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e(v)
 where a.kind = 'crawl-source' and e.v->>'route' = 'intake' and nullif(e.v->>'job_id', '') is not null
   and coalesce(e.v->>'at', '') >= to_char((now() at time zone 'utc') - interval '7 days', 'YYYY-MM-DD"T"HH24:MI')
 order by e.v->>'at';
-- ③ 그 공고들의 지금 상태와 화면 감사 기록
select '지금 ' || j.id || ' · 공개 ' || (j.active and not j.admin_hidden) || ' · 숨김 ' || j.admin_hidden || ' · 등록 ' || j.created_at
       || ' · 공개 뒤 감사 표시 ' || coalesce(j.ocr_check->'inspect'->>'screen_after', '-')
       || ' · 감사 ' || coalesce(j.ocr_check->'screen_audit'->>'ok', '없음') || ' · 감사 시각 ' || coalesce(j.ocr_check->'screen_audit'->>'checked_at', '-')
       || ' · 감사 결과 ' || left(coalesce((j.ocr_check->'screen_audit'->'findings')::text, '-'), 160)
       || ' · 핀 ' || (select count(*) from public.job_work_locations w where w.job_id = j.id)
  from public.local_jobs j
 where j.id in (select (e.v->>'job_id')::bigint
                  from public.research_artifacts a,
                       jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e(v)
                 where a.kind = 'crawl-source' and e.v->>'route' = 'intake' and nullif(e.v->>'job_id', '') is not null and (e.v->>'job_id') !~ '[^0-9]'
                   and coalesce(e.v->>'at', '') >= to_char((now() at time zone 'utc') - interval '7 days', 'YYYY-MM-DD"T"HH24:MI'))
 order by j.id;
