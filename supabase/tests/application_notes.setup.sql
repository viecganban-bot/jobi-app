-- 시험 DB 준비(폐기용): application_notes가 읽는 표·함수 대역(실제 접근 제어 동작은 application_notes.pglite.test.mjs가 시험).
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table if not exists public.applications (id uuid primary key default gen_random_uuid(), employer_id uuid);
