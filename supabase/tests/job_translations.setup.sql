-- 시험 DB 준비(폐기용): 빈 시험 DB에 공고 공개 판정(0019 local_job_is_visible)과 그 칸·역할을 만든다. 운영에는 이미 있다.
do $r$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $r$;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
create table if not exists public.local_jobs (id bigint primary key);
alter table public.local_jobs add column if not exists active boolean default true, add column if not exists admin_hidden boolean default false,
  add column if not exists employer_id uuid, add column if not exists title text;
do $f$ begin
  if to_regprocedure('public.is_admin()') is null then
    execute 'create function public.is_admin() returns boolean language sql stable as $b$ select false $b$';
  end if;
end $f$;
grant execute on function public.is_admin() to anon, authenticated;
create or replace function public.local_job_is_visible(p_active boolean, p_admin_hidden boolean, p_employer_id uuid)
returns boolean language sql stable security invoker set search_path = public as $$
  select (p_active is true and p_admin_hidden is false)
    or (auth.uid() is not null and p_employer_id is not null and p_employer_id = auth.uid())
    or public.is_admin();
$$;
grant execute on function public.local_job_is_visible(boolean, boolean, uuid) to anon, authenticated;
grant usage on schema public to anon, authenticated;
alter table public.local_jobs enable row level security;
grant select (id, active, admin_hidden, employer_id) on public.local_jobs to anon, authenticated;
drop policy if exists local_jobs_public_select on public.local_jobs;
create policy local_jobs_public_select on public.local_jobs for select to anon, authenticated
  using (public.local_job_is_visible(active, admin_hidden, employer_id));
