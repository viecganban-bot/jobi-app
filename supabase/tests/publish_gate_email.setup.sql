-- 시험 DB 준비(폐기용): 빈 시험 DB에는 없는 칸·표를 만들고 앞선 공개 판정 migration(이메일 기준이 없던 20261101190000)을 먼저 적용한다.
alter table public.local_jobs add column if not exists title text;
alter table public.local_jobs add column if not exists origin text;
alter table public.local_jobs add column if not exists employer_phone text;
alter table public.local_jobs add column if not exists contact_zalo text;
alter table public.local_jobs add column if not exists description text;
alter table public.local_jobs add column if not exists source_text text;
alter table public.local_jobs add column if not exists active boolean not null default true;
alter table public.local_jobs add column if not exists recruitment_regions jsonb;
alter table public.local_jobs add column if not exists publish_gate_reason text;
create table if not exists public.job_work_locations (id bigint generated always as identity primary key, job_id bigint);
create table if not exists public.job_posting_rules (rule_key text primary key, content text, check_ref text[], block_mode text, machine_checkable text, implementation text);
insert into public.job_posting_rules (rule_key) values ('R2b_publish_gate_reason_code_only') on conflict do nothing;
\i supabase/migrations/20261101190000_db_publish_gate.sql
