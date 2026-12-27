-- 20261206220000_brand_register_wave3.sql 시험 DB 준비: 브랜드 표·로고 칸·공고 이미지 적용 칸까지 적용된 상태(앞선 migration은 없을 때만).
\i supabase/tests/brand_register_wave1.setup.sql
select not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'apply_logo_to_jobs') as need_apply \gset
\if :need_apply
\i supabase/migrations/20261203130000_brand_apply_logo_to_jobs.sql
\endif
do $t$ begin
  if exists (select 1 from public.job_brands where slug in ('mykingdom','30shine','the-gioi-skinfood','apollo-english','hacom','bad-rabbit','couple-tx','degrey','dottie','vascara','jysk','nha-khoa-paris','al-frescos','bao-tin-manh-hai','nhat-tin-logistics','tokyo-deli')) then raise exception '적용 전인데 3차 등록 브랜드가 이미 있음'; end if;
end $t$;
