-- 20261209100000_brand_apply_logo_default_on.sql 시험 DB 준비: 브랜드 표·로고 칸·공고 적용 칸까지 적용된 상태(앞선 migration은 없을 때만) + 꺼진 브랜드 하나.
\i supabase/tests/brand_register_wave1.setup.sql
select not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'apply_logo_to_jobs') as need_apply \gset
\if :need_apply
\i supabase/migrations/20261203130000_brand_apply_logo_to_jobs.sql
\endif
-- 이전 단계 migration이 이미 기본값을 바꿨을 수 있어 꺼진 상태를 직접 만든다.
alter table public.job_brands alter column apply_logo_to_jobs set default false;
insert into public.job_brands(name, slug, category, domain, initial, color) values ('시험 꺼진 브랜드', 'ci-apply-off', 'cafe', 'example.org', 'T', '#000');
do $t$ begin
  if (select apply_logo_to_jobs from public.job_brands where slug = 'ci-apply-off') then raise exception '준비: 꺼진 브랜드가 이미 true'; end if;
end $t$;
