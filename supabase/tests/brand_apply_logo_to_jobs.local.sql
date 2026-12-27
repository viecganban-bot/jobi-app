-- 적용 후(시험 DB 전용): 기존 domain 브랜드는 현재 표시 보존(true), domain 없는 브랜드는 false, 새로 등록하는 브랜드는 기본 false.
do $t$
declare n int;
begin
  select count(*) into n from public.job_brands where (domain is not null) and not apply_logo_to_jobs;
  if n <> 0 then raise exception 'domain 있는 기존 브랜드 % 건이 true가 아님', n; end if;
  select count(*) into n from public.job_brands where domain is null and apply_logo_to_jobs;
  if n <> 0 then raise exception 'domain 없는 기존 브랜드 % 건이 true임', n; end if;
  insert into public.job_brands(name, slug, category, domain, initial, color) values ('시험 새 브랜드', 'ci-apply-new', 'cafe', 'example.com', 'T', '#000');
  if (select apply_logo_to_jobs from public.job_brands where slug = 'ci-apply-new') then
    raise exception '새로 등록한 브랜드가 기본 true임(기존 공고 이미지가 바뀜)';
  end if;
  delete from public.job_brands where slug = 'ci-apply-new';
end $t$;
\i supabase/tests/brand_apply_logo_to_jobs_production_check.sql
