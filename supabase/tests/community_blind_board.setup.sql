-- 시험 DB 준비(폐기용): 커뮤니티 앞선 migration을 실제 파일로 올리고, 신고 표·로그인·저장소는 필요한 칸만 가진 대역을 둔다.
\set ON_ERROR_STOP 1
do $$ begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
grant usage on schema auth, public to anon, authenticated, service_role;
create schema if not exists storage;
create table if not exists storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text);
alter table storage.objects enable row level security;
create or replace function storage.foldername(name text) returns text[] language sql immutable as $f$ select string_to_array(name, '/') $f$;
create table if not exists public.reports (id uuid primary key default gen_random_uuid(), reporter_id uuid not null, target_type text not null
  constraint reports_target_type_check check (target_type in ('job', 'user', 'community_post')), target_id text not null, category text not null, status text not null default 'pending');
\i supabase/migrations/20260921090000_community_board.sql
\i supabase/migrations/20260923050000_community_views_count.sql
-- 적용 전부터 있던 글(운영과 같은 상태): 전화번호가 들어 있어도 그대로 남아야 한다
insert into auth.users(id) select ('00000000-0000-0000-0000-00000000000' || n)::uuid from generate_series(1, 7) n on conflict do nothing;
insert into public.community_posts(id, author_id, author_name, category, title, body)
  values ('10000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'cu', 'tip', 'Bài cũ', 'gọi 0912 345 678');
