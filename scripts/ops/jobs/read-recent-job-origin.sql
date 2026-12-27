-- 2026-12-10 대표 지시: 자동 크롤링이 꺼진 상태에서 들어온 신규 공고(#7579 05:14·#7580 05:47 UTC 등)의 등록 경로·등록 주체 확인.
-- 같은 시간대 GitHub 작업(크롤링·ops-insert-job)은 없었다 → 웹(고용주·관리자)·서버 API 경로인지 DB 원문 기록으로만 가릴 수 있다.
-- 읽기 전용(데이터 변경 없음). 실행: ops-run-sql.yml(master, Lee 계정 수동, name=read-recent-job-origin). 원문·연락처·원본 주소는 찍지 않는다.
-- 대상: 최근 24시간에 만든 공고 — 공고 번호를 고정하지 않는다(read-job-7579-origin을 대체).
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '공고 #' || id || ': origin ' || coalesce(origin, '없음') || ' · source ' || coalesce(source, '없음') || ' · 고용주 계정 ' || (employer_id is not null) || ' · active ' || coalesce(active::text, '없음') || ' · admin_hidden ' || coalesce(admin_hidden::text, '없음') || ' · publish_gate_reason ' || coalesce(publish_gate_reason, '없음') || ' · created_at ' || created_at from public.local_jobs where created_at >= now() - interval '24 hours' order by id;
select '원문 기록: 공고 #' || r.job_id || ' · raw ' || r.id || ' · channel ' || r.channel || ' · source ' || coalesce(r.source, '없음') || ' · received_at ' || r.received_at || ' · 원본 주소 있음 ' || (r.source_url is not null) from public.job_ingest_raw r where r.received_at >= now() - interval '24 hours' order by r.id;
select '입구 단계: raw ' || l.raw_id || ' · ' || l.step || ' · ' || l.outcome from public.job_ingest_log l where l.raw_id in (select id from public.job_ingest_raw where received_at >= now() - interval '24 hours') order by l.raw_id, l.at;
select '관리자 감사 기록: ' || coalesce(action, '') || ' · 대상 ' || coalesce(target_id::text, '') || ' · ' || created_at from public.admin_audit_logs where created_at >= now() - interval '24 hours' order by created_at;
