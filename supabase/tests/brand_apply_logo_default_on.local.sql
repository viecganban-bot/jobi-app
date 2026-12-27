-- 적용 후(시험 DB 전용): 꺼져 있던 domain 브랜드가 켜지고, 새로 등록하는 브랜드도 기본 true.
do $t$ begin
  if not (select apply_logo_to_jobs from public.job_brands where slug = 'ci-apply-off') then raise exception '꺼져 있던 domain 브랜드가 켜지지 않음'; end if;
  insert into public.job_brands(name, slug, category, domain, initial, color) values ('시험 새 브랜드', 'ci-apply-new2', 'cafe', 'example.net', 'T', '#000');
  if not (select apply_logo_to_jobs from public.job_brands where slug = 'ci-apply-new2') then raise exception '새 브랜드가 기본 true가 아님'; end if;
  delete from public.job_brands where slug in ('ci-apply-new2', 'ci-apply-off');
end $t$;
\i supabase/tests/brand_apply_logo_default_on_production_check.sql
