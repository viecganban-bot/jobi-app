-- 20261203160000_brand_register_wave1.sql 시험 DB 준비: 브랜드 표(업종 칸 포함)·로고 칸·업종 28개 허용까지 이미 적용된 상태를 만든다.
-- 같은 시험 DB에서 앞선 migration(20261203150000)이 이미 적용돼 있을 수 있어 각 단계는 없을 때만 한다.
select to_regclass('public.job_brands') is null as need_brands \gset
\if :need_brands
\i supabase/tests/brand_industry_admin.setup.sql
\endif
select not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'logo_url') as need_logo \gset
\if :need_logo
\i supabase/migrations/20261107180000_brand_logo_image.sql
\endif
select to_regprocedure('public.admin_upsert_brand(bigint,text,text,text,text,text,text,boolean,boolean,text[],text[],text)') is null as need_admin \gset
\if :need_admin
\i supabase/migrations/20261203150000_brand_industry_admin.sql
\endif
do $t$ begin
  if exists (select 1 from public.job_brands where slug in ('starbucks', 'pharmacity', 'vua-nem')) then raise exception '적용 전인데 1차 브랜드가 이미 있음'; end if;
  if (select count(*) from public.job_brands) < 5 then raise exception '시험 준비: 기존 브랜드가 부족함'; end if;
end $t$;
