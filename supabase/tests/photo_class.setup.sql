-- 시험 DB 준비(폐기용): 앞선 판정 칸 입구(work_days까지)를 그대로 적용한다. photo_class 칸은 이 migration이 만든다.
\i supabase/tests/job_judgment_write_work_days.setup.sql
\i supabase/migrations/20261210100000_job_judgment_write_work_days.sql
