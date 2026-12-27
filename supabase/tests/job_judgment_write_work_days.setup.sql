-- 시험 DB 준비(폐기용): 앞선 판정 칸 입구 준비·migration을 그대로 적용하고 work_days 칸을 더한다.
\i supabase/tests/job_judgment_write_fill_benefits.setup.sql
\i supabase/migrations/20261201120000_job_judgment_write_fill_benefits.sql
alter table public.local_jobs add column if not exists work_days text;
