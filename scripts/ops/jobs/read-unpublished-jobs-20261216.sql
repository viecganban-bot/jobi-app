-- 관리자 Jobs 목록 미공개 공고(active = false 또는 admin_hidden) 전수 사유 조회(대표 2026-12-16 "조회만"): 마감·관리자 숨김·중복·연락처·위치·AI 판독·검사 기록을 공고별로 읽는다.
-- 개인정보: 전화·원문·메일·원본 주소는 출력하지 않는다(연락처는 8자리 이상 여부만). 8자리 이상 숫자는 가린다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '합계 미공개 ' || count(*) || ' · 숨김 ' || count(*) filter (where j.admin_hidden) || ' · 비활성 ' || count(*) filter (where not j.active)
  from public.local_jobs j where not (j.active and not j.admin_hidden);
select '공고 ' || j.id || ' · 출처 ' || coalesce(j.origin, '-') || ' · 등록 ' || left(j.created_at::text, 16)
       || ' · 활성 ' || j.active || ' · 숨김 ' || j.admin_hidden
       || ' · 마감 ' || coalesce(to_jsonb(j)->>'expires_at', '-') || ' · 마감 지남 ' || coalesce(((to_jsonb(j)->>'expires_at')::timestamptz < now())::text, '-')
       || ' · 마감일 칸 ' || coalesce(to_jsonb(j)->>'deadline', '-')
       || ' · 중복 ' || coalesce(to_jsonb(j)->>'duplicate_status', '-') || '/' || left(coalesce(to_jsonb(j)->>'duplicate_reason', '-'), 80) || '/' || coalesce(to_jsonb(j)->>'duplicate_of', '-')
       || ' · 게이트 ' || coalesce(public.job_publish_gate_reason(j), '-') || ' · 정책 ' || left(coalesce(to_jsonb(j)->>'policy_decision', '-'), 80)
       || ' · 연락처8 ' || (length(regexp_replace(coalesce(to_jsonb(j)->>'employer_phone', ''), '[^0-9]', '', 'g')) >= 8 or length(regexp_replace(coalesce(to_jsonb(j)->>'contact_zalo', ''), '[^0-9]', '', 'g')) >= 8)
       || ' · 직업 ' || coalesce(j.occupation_code, '-') || ' · 근거 ' || (coalesce(j.occupation_evidence, '') <> '')
       || ' · 핀 ' || (select count(*) from public.job_work_locations w where w.job_id = j.id and w.lat is not null)
       || '/' || (select count(*) from public.job_work_locations w where w.job_id = j.id)
       || ' · 포스터 ' || coalesce(j.ocr_check->>'status', '-') || ' · 검사 ok ' || coalesce(j.ocr_check->'inspect'->>'ok', '-') || ' · 검사 보류 ' || left(coalesce(j.ocr_check->>'inspect_hold', '-'), 80)
       || ' · 실패 항목 ' || coalesce((select string_agg(i.v->>'key', ',') from jsonb_array_elements(case when jsonb_typeof(j.ocr_check->'inspect'->'items') = 'array' then j.ocr_check->'inspect'->'items' else '[]'::jsonb end) i(v) where coalesce(i.v->>'ok', 'true') <> 'true' and coalesce(i.v->>'reviewOnly', 'false') <> 'true'), '-')
       || ' · 회사 ' || left(coalesce(j.company, '-'), 50) || ' · 제목 ' || left(regexp_replace(coalesce(j.title, '-'), '[0-9]{8,}', '(숫자)', 'g'), 60)
  from public.local_jobs j where not (j.active and not j.admin_hidden) order by j.id;
select '핀 ' || w.job_id || ' · ' || left(regexp_replace((to_jsonb(w) - 'id' - 'job_id' - 'raw_address' - 'normalized_address' - 'geog' - 'lat' - 'lng')::text, '[0-9]{8,}', '(숫자)', 'g'), 400)
  from public.job_work_locations w join public.local_jobs j on j.id = w.job_id where not (j.active and not j.admin_hidden) order by w.job_id;
select '감사 ' || a.target_id || ' · ' || a.action || ' · ' || left(a.created_at::text, 16) || ' · ' || left(regexp_replace(a.metadata::text, '[0-9]{8,}', '(숫자)', 'g'), 200)
  from public.admin_audit_logs a join public.local_jobs j on a.target_id = j.id::text
 where a.target_type in ('job', 'local_job', 'local_jobs') and not (j.active and not j.admin_hidden)
 order by a.target_id, a.created_at;
