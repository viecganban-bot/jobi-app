-- 20261203150000_brand_industry_admin.sql 시험 DB 준비(브랜드 표·industry 칸·예전 admin_upsert_brand까지 만든다).
create schema if not exists auth;
create table if not exists auth.users(id uuid primary key);
create or replace function public.is_admin() returns boolean language sql stable as $$ select true $$;
-- 시험용 관리자: 함수가 호출자 번호를 받는다(실제 require_admin은 로그인 관리자 확인).
create or replace function public.require_admin() returns uuid language sql as $$ select '00000000-0000-0000-0000-0000000000aa'::uuid $$;
create table if not exists public.admin_audit_logs(
  id bigserial primary key, admin_user_id uuid, action text, target_type text, target_id text, metadata jsonb, created_at timestamptz default now());
select to_regclass('public.job_brands') is null as need_brands \gset
\if :need_brands
\i supabase/migrations/20260910120000_job_brands_master.sql
\i supabase/migrations/20261101210000_brands_verified_chains.sql
\i supabase/migrations/20261101230000_brand_logo_domains.sql
\i supabase/migrations/20261103190000_brand_categories_restaurant_retail.sql
\i supabase/migrations/20261203130000_brand_apply_logo_to_jobs.sql
\i supabase/migrations/20261203140000_brand_industry.sql
\endif
do $t$ begin
  if to_regprocedure('public.admin_upsert_brand(bigint,text,text,text,text,text,text,boolean,boolean,text[],text[])') is null then
    raise exception '적용 전인데 예전 admin_upsert_brand가 없음';
  end if;
  if exists (select 1 from pg_constraint where conname = 'job_brands_industry_check' and pg_get_constraintdef(oid) like '%baby_products%') then
    raise exception '적용 전인데 업종 허용 값에 baby_products가 이미 있음';
  end if;
  if (select count(*) from public.job_brands) < 5 then raise exception '시험 준비: 기존 브랜드가 부족함'; end if;
end $t$;
