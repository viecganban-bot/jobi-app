-- Facebook 실전 검증(대표 2026-12-14) 결과 읽기 전용 조회: 오늘 04:40 UTC 이후 받는 곳 처리 이력(단계·결과·사유·시각·공고 번호)과 그 공고의 지금 상태·검사 기록.
-- 개인정보: 원문·전화·원본 주소 없음. 사유 안의 8자리 이상 숫자는 가린다. 게시물은 번호 md5 앞 16자로만 표시.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '이력 ' || left(md5((regexp_match(coalesce(a.payload->>'source_url', ''), '([0-9]{12,})'))[1]), 16)
       || ' · ' || coalesce(e.v->>'stage', '-') || ' · ' || coalesce(e.v->>'outcome', '-') || ' · 사유 ' || left(regexp_replace(coalesce(e.v->>'reason', '-'), '[0-9]{8,}', '(숫자)', 'g'), 200)
       || ' · 공고 ' || coalesce(e.v->>'job_id', '-') || ' · 상태 ' || coalesce(e.v->>'status', '-')
       || ' · 읽음 ' || coalesce(e.v->>'read_at', '-') || ' · 받음 ' || coalesce(e.v->>'received_at', '-') || ' · 기록 ' || coalesce(e.v->>'at', '-')
       || ' · 저장 ' || coalesce(e.v->>'saved_at', '-') || ' · 공개 ' || coalesce(e.v->>'published_at', '-') || ' · 공개 조회 ' || coalesce(e.v->>'listed_at', '-')
       || ' · 공개 못 한 사유 ' || left(regexp_replace(coalesce(e.v->>'publish_reason', '-'), '[0-9]{8,}', '(숫자)', 'g'), 300)
  from public.research_artifacts a,
       jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e(v)
 where a.kind = 'crawl-source' and coalesce(e.v->>'at', '') >= '2026-12-14T04:40'
 order by e.v->>'at';
select '공고 ' || j.id || ' · 공개 ' || (j.active and not j.admin_hidden) || ' · active ' || j.active || ' · 숨김 ' || j.admin_hidden || ' · 등록 ' || j.created_at
       || ' · 직업 ' || coalesce(j.occupation_code, '-') || ' · 회사 ' || coalesce(j.company, '-') || ' · 위치 ' || coalesce(j.location, '-')
       || ' · 급여 ' || coalesce(to_jsonb(j)->>'salary', '-') || ' · 시간 ' || coalesce(to_jsonb(j)->>'working_hours', to_jsonb(j)->>'work_hours', '-')
       || ' · 게이트 ' || coalesce(public.job_publish_gate_reason(j), '-')
       || ' · 검사 ' || left(regexp_replace(coalesce((j.ocr_check->'inspect')::text, '-'), '[0-9]{8,}', '(숫자)', 'g'), 700)
       || ' · 포스터 대조 ' || coalesce(j.ocr_check->>'status', '-') || ' · 감사 ' || coalesce((j.ocr_check->'screen_audit')::text, '-')
  from public.local_jobs j where j.created_at >= '2026-12-14T04:40Z' order by j.id;
select '핀 ' || w.job_id || ' · ' || left((to_jsonb(w) - 'id' - 'job_id')::text, 700)
  from public.job_work_locations w join public.local_jobs j on j.id = w.job_id where j.created_at >= '2026-12-14T04:40Z' order by w.job_id;
