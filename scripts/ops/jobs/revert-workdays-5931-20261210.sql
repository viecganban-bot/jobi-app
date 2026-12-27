-- 근무일 AI(read-workdays-ai, PR #1487)가 급여·우대 줄을 근무일로 잘못 넣은 값을 비운다(Lee 승인 뒤 ops-run-sql 수동 실행).
-- 입구 ingest_job의 기존 공고 고치기(job_id + update_fields ["work_days"])로만 — 다른 칸·공개 판정 그대로.
-- 아래 확인 줄: 근무일 말고 공개 상태·직업분류가 원복 전(2026-12-10 공개 API 확인 값)과 달라지면 0으로 나눠 오류 → 한 트랜잭션이라 입구 호출까지 전부 취소.
select public.ingest_job($ingest${"job_id": 5931, "update_fields": ["work_days"], "work_days": null, "channel": "sql_file", "source_text": "근무일 원복: 2026-12-10 근무일 AI 판독이 급여·우대 조건 줄을 근무일로 잘못 넣은 값을 비움(공고 5931)"}$ingest$::jsonb) as job_id \gset
select step, outcome from public.job_ingest_log where raw_id = (select max(id) from public.job_ingest_raw where job_id = :job_id) order by array_position(array['preserve','dedup','occupation','location','publication'], step);
select id, work_days, active, admin_hidden, occupation_code, category, publish_gate_reason, 1 / (case when work_days is null and active and not admin_hidden and occupation_code = '82022' and category = 'san_xuat_xay_dung' then 1 else 0 end) as unchanged_ok from public.local_jobs where id = :job_id;
