-- Facebook 실제 크롤링 10건 검증(대표 2026-12-14) 결과 일괄 읽기 전용 조회: 10:17 UTC 이후 받는 곳 처리 이력, 그 시각 이후 등록된 공고의 상태·검사 항목·핀, 제외(rejected) 보류함 줄의 판독·검색 기록.
-- 개인정보: 원문·전화·원본 주소 없음. 8자리 이상 숫자는 가린다. 게시물은 번호 md5 앞 16자로만 표시.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '이력 ' || left(md5((regexp_match(coalesce(a.payload->>'source_url', ''), '([0-9]{12,})'))[1]), 16)
       || ' · ' || coalesce(e.v->>'stage', '-') || ' · ' || coalesce(e.v->>'outcome', '-') || ' · 사유 ' || left(regexp_replace(coalesce(e.v->>'reason', '-'), '[0-9]{8,}', '(숫자)', 'g'), 200)
       || ' · 공고 ' || coalesce(e.v->>'job_id', '-') || ' · 읽음 ' || coalesce(e.v->>'read_at', '-') || ' · 받음 ' || coalesce(e.v->>'received_at', '-') || ' · 기록 ' || coalesce(e.v->>'at', '-')
       || ' · 저장 ' || coalesce(e.v->>'saved_at', '-') || ' · 공개 ' || coalesce(e.v->>'published_at', '-') || ' · 공개 조회 ' || coalesce(e.v->>'listed_at', '-')
       || ' · 진단 ' || left(regexp_replace(coalesce((e.v->'publish_diag')::text, '-'), '[0-9]{8,}', '(숫자)', 'g'), 400)
  from public.research_artifacts a,
       jsonb_array_elements(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end) e(v)
 where a.kind = 'crawl-source' and coalesce(e.v->>'at', '') >= '2026-12-14T10:17'
 order by e.v->>'at';
select '공고 ' || j.id || ' · 공개 ' || (j.active and not j.admin_hidden) || ' · 등록 ' || j.created_at || ' · 수정 ' || coalesce(to_jsonb(j)->>'updated_at', '-')
       || ' · 직업 ' || coalesce(j.occupation_code, '-') || ' · 회사 ' || coalesce(j.company, '-') || ' · 위치 ' || left(coalesce(j.location, '-'), 160)
       || ' · 급여 ' || coalesce(to_jsonb(j)->>'salary', '-') || ' · 게이트 ' || coalesce(public.job_publish_gate_reason(j), '-')
       || ' · 검사 ok ' || coalesce(j.ocr_check->'inspect'->>'ok', '-') || ' · 검사 시각 ' || coalesce(j.ocr_check->'inspect'->>'checked_at', j.ocr_check->'inspect'->>'at', '-')
       || ' · 포스터 ' || coalesce(j.ocr_check->>'status', '-') || ' · 업종 ' || left(coalesce((j.ocr_check->'business_type')::text, '-'), 160)
  from public.local_jobs j where j.created_at >= '2026-12-14T10:17Z' order by j.id;
select '항목 ' || j.id || ' · ' || coalesce(i.v->>'key', '-') || ' · ok ' || coalesce(i.v->>'ok', '-') || ' · 검토만 ' || coalesce(i.v->>'reviewOnly', '-')
       || ' · ' || left(regexp_replace(coalesce(i.v->>'detail', '-'), '[0-9]{8,}', '(숫자)', 'g'), 300)
  from public.local_jobs j, jsonb_array_elements(coalesce(j.ocr_check->'inspect'->'items', '[]'::jsonb)) i(v)
 where j.created_at >= '2026-12-14T10:17Z' and coalesce(i.v->>'ok', 'true') <> 'true' order by j.id;
select '핀 ' || w.job_id || ' · ' || left(regexp_replace((to_jsonb(w) - 'id' - 'job_id')::text, '[0-9]{8,}', '(숫자)', 'g'), 600)
  from public.job_work_locations w join public.local_jobs j on j.id = w.job_id where j.created_at >= '2026-12-14T10:17Z' order by w.job_id;
select '보류함 ' || left(md5((regexp_match(coalesce(a.payload->>'source_url', ''), '([0-9]{12,})'))[1]), 16) || ' · ' || coalesce(a.meta->>'status', '-') || ' · 만든 ' || a.created_at
       || ' · ' || left(regexp_replace((a.meta - 'history')::text, '[0-9]{8,}', '(숫자)', 'g'), 1500)
  from public.research_artifacts a
 where a.kind = 'location-hold' and a.created_at >= '2026-12-14T10:17Z' order by a.created_at;
select '외부 호출 ' || c.api || ' · ' || c.month || ' · ' || c.calls from public.external_api_calls c where c.month >= date '2026-12-01' order by c.api;
