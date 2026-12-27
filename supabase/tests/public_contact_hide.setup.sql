-- 시험 DB 준비(폐기용, 운영 접근 없음): 공용 위치 대역 local_jobs에 이번 migration이 쓰는 칸·공개 판정 함수와
-- 운영과 같은 비로그인 열 조회 권한(20261014100000 열 단위 grant의 해당 칸)을 만든다.
\set ON_ERROR_STOP 1
alter table public.local_jobs add column if not exists title text,
  add column if not exists active boolean not null default true,
  add column if not exists admin_hidden boolean not null default false,
  add column if not exists employer_id uuid,
  add column if not exists employer_phone text, add column if not exists contact_zalo text,
  add column if not exists contact_name text, add column if not exists description text,
  add column if not exists description_html text;
create schema if not exists auth;
create or replace function auth.uid() returns uuid language sql stable as $f$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $f$;
create or replace function public.is_admin() returns boolean language sql stable as $f$ select coalesce(current_setting('t.admin', true), '') = '1' $f$;
grant usage on schema auth to anon, authenticated;
create table if not exists public.job_translations (job_id bigint, lang text, title text, card jsonb, pairs jsonb);
grant select (job_id, lang, title, card, pairs) on public.job_translations to anon, authenticated;
create or replace function public.local_job_is_visible(p_active boolean, p_admin_hidden boolean, p_employer_id uuid)
returns boolean language sql stable as $f$ select p_active and not p_admin_hidden $f$;
grant select (id, title, active, admin_hidden, employer_phone, contact_zalo, contact_name, description, description_html)
  on public.local_jobs to anon, authenticated;
delete from public.local_jobs where id in (990001, 990002, 990003);
insert into public.local_jobs (id, company, location, title, active, admin_hidden, employer_phone, contact_zalo, description) values
  (990001, 'Synthetic A', 'Bắc Ninh', 'Công nhân', true, false, '0912 345 678', null,
   E'Làm ca ngày\nLiên hệ: 0912 345 678\nĐịa chỉ KCN Quế Võ, gọi 0912.345.678 gặp chị Lan'),
  (990002, 'Synthetic B', 'Bắc Ninh', 'Phục vụ', true, true, '0987654321', null, 'Hotline 0987654321'),
  (990003, 'Synthetic C', 'Bắc Ninh', 'Bán hàng', false, false, null, '0911111111', 'Zalo 0911111111');
