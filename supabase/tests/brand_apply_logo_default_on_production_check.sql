-- Read-only: 공식 로고(domain)가 있는 브랜드는 모두 공고 적용 true, 칸 기본값 true(대표 2026-12-09).
do $$
declare off_slugs text; dflt text;
begin
  select column_default into dflt from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'apply_logo_to_jobs';
  if dflt is distinct from 'true' then raise exception 'apply_logo_to_jobs 기본값이 true가 아님: %', dflt; end if;
  select string_agg(slug, ',') into off_slugs from public.job_brands where domain is not null and not apply_logo_to_jobs;
  if off_slugs is not null then raise exception '로고 있는 브랜드가 공고 적용 꺼짐: %', off_slugs; end if;
  raise notice 'brand_apply_logo_default_on production check passed';
end $$;
