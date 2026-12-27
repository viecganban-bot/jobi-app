-- 시험 DB 준비(폐기용): 앞선 판정 칸 입구 준비·migration을 그대로 적용하고, 넓힌 칸을 더한다.
\i supabase/tests/job_judgment_write.setup.sql
\i supabase/migrations/20261201100000_job_judgment_write.sql
alter table public.local_jobs add column if not exists hours text;
alter table public.local_jobs add column if not exists shift_type text;
alter table public.local_jobs add column if not exists rotating_shifts smallint check (rotating_shifts in (2, 3));
alter table public.local_jobs add column if not exists benefit_tags text[];
