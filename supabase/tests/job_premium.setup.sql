-- 시험 DB 준비(폐기용): 운영과 같은 require_admin(로그인 토큰의 관리자 역할 확인). 운영에는 이미 있다.
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema auth, public to anon, authenticated;
grant execute on function auth.uid(), auth.jwt() to anon, authenticated;
create or replace function public.require_admin() returns uuid language plpgsql stable set search_path = pg_catalog, public as $$
declare caller uuid := auth.uid();
begin
  if caller is null or coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' then raise exception 'admin access required' using errcode = '42501'; end if;
  return caller;
end; $$;
-- Supabase 기본 권한(새 표에 자동으로 붙는 쓰기 권한)을 흉내 내 migration이 거둬들이는지 본다.
alter default privileges in schema public grant all on tables to anon, authenticated;
