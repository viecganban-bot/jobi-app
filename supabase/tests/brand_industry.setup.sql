-- 20261203140000_brand_industry.sql 시험 DB 준비(빈 DB에 브랜드 표와 기존 브랜드를 만든다).
create schema if not exists auth;
create table if not exists auth.users(id uuid primary key);
create or replace function public.is_admin() returns boolean language sql stable as $$ select false $$;
create or replace function public.require_admin() returns uuid language plpgsql as $$ begin raise exception 'not admin'; end $$;
select to_regclass('public.job_brands') is null as need_brands \gset
\if :need_brands
\i supabase/migrations/20260910120000_job_brands_master.sql
\i supabase/migrations/20261101210000_brands_verified_chains.sql
\i supabase/migrations/20261101230000_brand_logo_domains.sql
\i supabase/migrations/20261103190000_brand_categories_restaurant_retail.sql
\endif
do $t$ begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'industry') then
    raise exception '적용 전인데 industry 칸이 이미 있음';
  end if;
  if (select count(*) from public.job_brands) < 5 then raise exception '시험 준비: 기존 브랜드가 부족함'; end if;
end $t$;
