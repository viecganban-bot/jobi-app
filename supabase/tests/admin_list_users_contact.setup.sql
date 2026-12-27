-- 시험 DB 준비(폐기용): 빈 시험 DB에 관리자 사용자 목록(0009 admin_list_users)이 읽는 표·함수와 시험 계정을 만든다. 운영에는 이미 있다.
do $r$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $r$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);
alter table auth.users add column if not exists email varchar(255), add column if not exists phone text,
  add column if not exists created_at timestamptz default now(), add column if not exists last_sign_in_at timestamptz,
  add column if not exists raw_app_meta_data jsonb default '{}'::jsonb;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create table if not exists public.account_roles (user_id uuid primary key, role text);
create table if not exists public.account_statuses (user_id uuid primary key, status text not null default 'active');
create table if not exists public.user_profiles (user_id uuid primary key, full_name text);
create table if not exists public.local_jobs (id bigint primary key);
alter table public.local_jobs add column if not exists employer_id uuid;
create table if not exists public.applications (id bigserial primary key);
alter table public.applications add column if not exists seeker_id uuid;
create or replace function public.require_admin() returns uuid language plpgsql stable security invoker set search_path = pg_catalog, public as $$
declare caller uuid := auth.uid();
begin
  if caller is null or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then
    raise exception 'admin access required' using errcode = '42501';
  end if;
  return caller;
end $$;
-- 운영과 같은 시작 상태: 예전 7칸 함수(0009)
create or replace function public.admin_list_users()
returns table (user_id uuid, role text, status text, joined_at timestamptz, display_name text, job_count bigint, application_count bigint)
language plpgsql stable security definer set search_path = pg_catalog, public as $$
begin
  perform public.require_admin();
  return query select u.id, ar.role, s.status, u.created_at, coalesce(p.full_name, ''), 0::bigint, 0::bigint
  from auth.users u left join public.account_roles ar on ar.user_id = u.id join public.account_statuses s on s.user_id = u.id
  left join public.user_profiles p on p.user_id = u.id where coalesce(u.raw_app_meta_data ->> 'role', '') <> 'admin';
end $$;
-- 시험 계정: 관리자 1, 실제 구직자 1(이름 없음), 실제 고용주 1(상태 줄 없음), 시험 스크립트 계정 2
insert into auth.users (id, email, phone, raw_app_meta_data, last_sign_in_at) values
  ('00000000-0000-0000-0000-0000000000a1', 'boss@gmail.com', null, '{"role":"admin"}', now()),
  ('00000000-0000-0000-0000-0000000000b1', 'nguyen.van.a@gmail.com', '84912345678', '{}', now()),
  ('00000000-0000-0000-0000-0000000000b2', 'hr@cong-ty-abc.vn', null, '{}', null),
  ('00000000-0000-0000-0000-0000000000c1', 'vgb-admin-e2e-1@example.invalid', null, '{}', null),
  ('00000000-0000-0000-0000-0000000000c2', 'seeker@sub.example.com', null, '{}', null)
on conflict (id) do nothing;
insert into public.account_statuses (user_id, status) values
  ('00000000-0000-0000-0000-0000000000a1', 'active'), ('00000000-0000-0000-0000-0000000000b1', 'active'),
  ('00000000-0000-0000-0000-0000000000c1', 'active'), ('00000000-0000-0000-0000-0000000000c2', 'suspended')
on conflict (user_id) do nothing;
insert into public.account_roles (user_id, role) values ('00000000-0000-0000-0000-0000000000b1', 'seeker'), ('00000000-0000-0000-0000-0000000000b2', 'employer')
on conflict (user_id) do nothing;
insert into public.local_jobs (id, employer_id) values (990001, '00000000-0000-0000-0000-0000000000b2') on conflict (id) do nothing;
insert into public.applications (seeker_id) values ('00000000-0000-0000-0000-0000000000b1');
