-- 시험 DB 준비(폐기용, 운영 접근 없음): 공용 위치 대역(local_jobs·job_work_locations 최소 칸)에 중복 판정이 쓰는 칸을 더하고
-- 앞선 회사 코드표·중복 판정·소개소 근무지 migration을 그대로 불러 온다(실제 정의 위에 이번 migration을 적용).
\set ON_ERROR_STOP 1
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
create or replace function auth.role() returns text language sql stable as $f$ select nullif(current_setting('request.jwt.claim.role', true), '') $f$;
create or replace function public.is_admin() returns boolean language sql stable as $f$ select false $f$;
alter table public.local_jobs add column if not exists title text, add column if not exists occupation_code text,
  add column if not exists recruitment_type text, add column if not exists source_url text,
  add column if not exists active boolean not null default true, add column if not exists admin_hidden boolean not null default false,
  add column if not exists created_at timestamptz not null default now();
alter table public.job_work_locations add column if not exists point_kind text not null default 'unresolved',
  add column if not exists point_authority text not null default 'unresolved';
\i supabase/migrations/20261106230000_job_company_codes.sql
\i supabase/migrations/20261107070000_job_duplicate_check.sql
\i supabase/migrations/20261108000000_agency_workplace_dedup.sql
