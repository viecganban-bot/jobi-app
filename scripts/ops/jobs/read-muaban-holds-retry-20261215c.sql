-- Muaban 2차 보류 다시 확인 결과(대표 2026-12-15 저녁 지시, 회사 지정 다시 확인 8번 실행) 읽기 전용 조회: 오늘 00:43 UTC 이후 만든 보류함 줄의 최종 상태·사유·위치 확인 기록·최근 이력,
-- 같은 시각 이후 받는 곳 처리 이력, 오늘 등록 공고(#7849~)의 공개 상태, 외부 호출 사용량.
-- 개인정보: 원문·전화·원본 주소 없음. 8자리 이상 숫자는 가린다. 게시물은 원본 주소 md5 앞 16자로만 표시.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '보류 ' || left(md5(coalesce(a.payload->>'source_url', '')), 16) || ' · ' || coalesce(a.meta->>'status', '-') || ' · 사유 ' || left(coalesce(a.meta->>'reason', '-'), 120)
       || ' · 회사 [' || regexp_replace(trim(coalesce(a.payload->>'company', '')), '[0-9]{8,}', '(숫자)', 'g') || '] · 시도 ' || coalesce(a.meta->>'attempts', '-')
       || ' · 다시 확인 ' || coalesce(a.meta->>'retried_at', '-') || ' · 공고 ' || coalesce(a.meta->>'job_id', '-')
       || ' · 위치 ' || left(regexp_replace(coalesce((a.meta->'location_check')::text, '-'), '[0-9]{8,}', '(숫자)', 'g'), 900)
       || ' · 이력 ' || left(regexp_replace(coalesce((a.meta->'history')::text, '-'), '[0-9]{8,}', '(숫자)', 'g'), 700)
  from public.research_artifacts a
 where a.kind = 'location-hold' and a.created_at >= '2026-12-15T00:43Z' order by a.created_at;
select '이력 ' || left(md5(coalesce(a.payload->>'source_url', '')), 16)
       || ' · ' || coalesce(e.v->>'stage', '-') || ' · ' || coalesce(e.v->>'outcome', '-') || ' · 사유 ' || left(regexp_replace(coalesce(e.v->>'reason', '-'), '[0-9]{8,}', '(숫자)', 'g'), 200)
       || ' · 공고 ' || coalesce(e.v->>'job_id', '-') || ' · 기록 ' || coalesce(e.v->>'at', '-') || ' · 공개 ' || coalesce(e.v->>'published_at', '-')
  from public.research_artifacts a,
       jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e(v)
 where a.kind = 'crawl-source' and coalesce(e.v->>'at', '') >= '2026-12-15T15:00'
 order by e.v->>'at';
select '공고 ' || j.id || ' · 공개 ' || (j.active and not j.admin_hidden) || ' · 게이트 ' || coalesce(public.job_publish_gate_reason(j), '-')
       || ' · 중복 ' || coalesce(to_jsonb(j)->>'duplicate_status', '-') || '/' || coalesce(to_jsonb(j)->>'duplicate_of', '-')
       || ' · 등록 ' || j.created_at || ' · 회사 ' || coalesce(j.company, '-') || ' · 직업 ' || coalesce(j.occupation_code, '-') || ' · 위치 ' || left(coalesce(j.location, '-'), 120)
       || ' · 급여 ' || coalesce(to_jsonb(j)->>'salary', '-') || ' · 근무시간 ' || left(coalesce(to_jsonb(j)->>'work_hours', '-'), 80)
  from public.local_jobs j where j.created_at >= '2026-12-15T00:43Z' order by j.id;
select '외부 호출 ' || c.api || ' · ' || c.month || ' · ' || c.calls from public.external_api_calls c where c.month >= date '2026-12-01' order by c.api;
