-- 시험 DB 준비(폐기용): 앞선 유료 지정 migration과 예전 지정 줄·예전 공고.
\ir job_premium.setup.sql
alter table public.local_jobs add column if not exists created_at timestamptz default now();
alter table public.local_jobs add column if not exists active boolean default false;
alter table public.local_jobs add column if not exists admin_hidden boolean not null default false;
\ir ../migrations/20261222180000_job_premium.sql
insert into public.local_jobs(id, company, location, active, created_at) values (980001, 'Old A', 'Bắc Ninh', true, '2026-12-01'), (980002, 'Old hidden', 'Bắc Ninh', false, '2026-12-02');
insert into public.job_premium(job_id, started_at) values (980001, '2026-12-22');
