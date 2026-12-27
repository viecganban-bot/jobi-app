-- 20261220140000_brand_register_wave8.sql 시험 DB 준비: 브랜드 표·로고 칸·공고 이미지 적용 칸(기본 켜짐)까지 적용된 상태(앞선 migration은 없을 때만).
\i supabase/tests/brand_register_wave1.setup.sql
select not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'apply_logo_to_jobs') as need_apply \gset
\if :need_apply
\i supabase/migrations/20261203130000_brand_apply_logo_to_jobs.sql
\endif
-- 운영에는 12-09부터 공고 적용 칸 기본값이 켜짐(20261209100000) — 시험 DB도 같은 상태로.
select (select column_default from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'apply_logo_to_jobs') is distinct from 'true' as need_default_on \gset
\if :need_default_on
\i supabase/migrations/20261209100000_brand_apply_logo_default_on.sql
\endif
do $t$ begin
  if exists (select 1 from public.job_brands where slug in ('con-cung')) then raise exception '적용 전인데 8차 등록 브랜드가 이미 있음'; end if;
end $t$;
