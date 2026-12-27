-- 시험 DB 준비(폐기용): 이 migration이 읽는 칸만 대역으로 둔다(실제 동작은 local_jobs_trust_fields_and_contact_recheck.pglite.test.mjs가 시험).
alter table public.local_jobs add column if not exists company_verified boolean default false;
alter table public.local_jobs add column if not exists company_founded_year integer;
alter table public.local_jobs add column if not exists hire_count integer;
