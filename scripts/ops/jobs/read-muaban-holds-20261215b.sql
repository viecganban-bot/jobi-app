-- Muaban 2차 검증 재개(대표 2026-12-15 저녁 지시) 읽기 전용 조회: 오늘 00:43 UTC 이후 새로 만든 보류함 줄의 상태·회사 이름·다음 확인 시각,
-- 같은 회사 이름의 다른 보류함 줄(회사 지정 다시 확인이 다른 줄을 집지 않는지), #7851·#7852의 공개 게이트·중복 판정.
-- 개인정보: 원문·전화·원본 주소 없음. 8자리 이상 숫자는 가린다. 게시물은 원본 주소 md5 앞 16자로만 표시.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '새 보류 ' || left(md5(coalesce(a.payload->>'source_url', '')), 16) || ' · ' || coalesce(a.meta->>'status', '-') || ' · 사유 ' || coalesce(a.meta->>'reason', '-')
       || ' · 회사 [' || regexp_replace(trim(coalesce(a.payload->>'company', '')), '[0-9]{8,}', '(숫자)', 'g') || ']'
       || ' · 다음 ' || coalesce(a.meta->>'next_at', '-') || ' · 시도 ' || coalesce(a.meta->>'attempts', '-') || ' · 공고 ' || coalesce(a.meta->>'job_id', '-')
       || ' · 같은 회사 다른 줄 ' || (select count(*) from public.research_artifacts o
             where o.kind = 'location-hold' and o.name <> a.name and lower(trim(coalesce(o.payload->>'company', ''))) = lower(trim(coalesce(a.payload->>'company', ''))))
       || ' (' || coalesce((select string_agg(coalesce(o.meta->>'status', '-') || '/' || coalesce(o.meta->>'reason', '-') || '/' || coalesce(o.meta->>'next_at', '-'), ', ')
             from public.research_artifacts o
             where o.kind = 'location-hold' and o.name <> a.name and lower(trim(coalesce(o.payload->>'company', ''))) = lower(trim(coalesce(a.payload->>'company', '')))), '') || ')'
  from public.research_artifacts a
 where a.kind = 'location-hold' and a.created_at >= '2026-12-15T00:43Z' order by a.created_at;
select '공고 ' || j.id || ' · 공개 ' || (j.active and not j.admin_hidden) || ' · active ' || j.active || ' · 숨김 ' || j.admin_hidden
       || ' · 게이트 ' || coalesce(public.job_publish_gate_reason(j), '-')
       || ' · 중복 ' || coalesce(to_jsonb(j)->>'duplicate_status', '-') || ' · 중복 대상 ' || coalesce(to_jsonb(j)->>'duplicate_of', '-')
       || ' · 중복 사유 ' || left(regexp_replace(coalesce(to_jsonb(j)->>'duplicate_reason', '-'), '[0-9]{8,}', '(숫자)', 'g'), 300)
       || ' · 회사 ' || coalesce(j.company, '-') || ' · 직업 ' || coalesce(j.occupation_code, '-') || ' · 위치 ' || left(coalesce(j.location, '-'), 120)
       || ' · 급여 ' || coalesce(to_jsonb(j)->>'salary', '-') || ' · 지점 ' || coalesce(to_jsonb(j)->>'company_branch_id', '-')
  from public.local_jobs j where j.id in (7849, 7851, 7852) order by j.id;
select '핀 ' || w.job_id || ' · ' || left(regexp_replace((to_jsonb(w) - 'id' - 'job_id')::text, '[0-9]{8,}', '(숫자)', 'g'), 400)
  from public.job_work_locations w where w.job_id in (7849, 7851, 7852) order by w.job_id;
select '외부 호출 ' || c.api || ' · ' || c.month || ' · ' || c.calls from public.external_api_calls c where c.month >= date '2026-12-01' order by c.api;
