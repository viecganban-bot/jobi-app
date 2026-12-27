-- 시험 DB 준비(폐기용): 운영과 같은 user_profiles(0006 표·권한 + 0009 본인·활성 계정 정책). 운영에는 이미 있다.
do $r$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
end $r$;
create schema if not exists auth;
create table if not exists auth.users (id uuid primary key);
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema auth, public to anon, authenticated;
grant execute on function auth.uid() to anon, authenticated;
\i supabase/migrations/0006_user_profiles.sql
create or replace function public.is_account_active(user_id uuid) returns boolean language sql as $f$ select true $f$;
grant execute on function public.is_account_active(uuid) to authenticated;
drop policy user_profiles_select_own on public.user_profiles;
drop policy user_profiles_insert_own on public.user_profiles;
drop policy user_profiles_update_own on public.user_profiles;
create policy user_profiles_select_own on public.user_profiles for select to authenticated using (public.is_account_active(auth.uid()) and user_id = auth.uid());
create policy user_profiles_insert_own on public.user_profiles for insert to authenticated with check (public.is_account_active(auth.uid()) and user_id = auth.uid());
create policy user_profiles_update_own on public.user_profiles for update to authenticated using (public.is_account_active(auth.uid()) and user_id = auth.uid()) with check (public.is_account_active(auth.uid()) and user_id = auth.uid());
insert into auth.users (id) values ('00000000-0000-4000-8000-0000000000a1'), ('00000000-0000-4000-8000-0000000000a2') on conflict do nothing;
insert into public.user_profiles (user_id, full_name) values ('00000000-0000-4000-8000-0000000000a1', 'Map region A') on conflict do nothing;
