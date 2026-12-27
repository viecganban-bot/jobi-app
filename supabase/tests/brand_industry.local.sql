-- 적용 후(시험 DB 전용): 기존 브랜드는 기존 분류와 같은 업종, 27개 값만 허용, 기존 분류 허용 목록은 그대로.
do $t$
declare n int; bad boolean := false;
begin
  select count(*) into n from public.job_brands where industry is distinct from category;
  if n <> 0 then raise exception '기존 브랜드 % 건의 업종이 기존 분류와 다름', n; end if;
  insert into public.job_brands(name, slug, category, industry, initial, color) values ('시험 약국 브랜드', 'ci-industry-pharmacy', 'retail', 'pharmacy', 'T', '#000');
  begin
    insert into public.job_brands(name, slug, category, industry, initial, color) values ('시험 잘못된 업종', 'ci-industry-bad', 'retail', 'factory', 'T', '#000');
    bad := true;
  exception when check_violation then null;
  end;
  if bad then raise exception '27업종 밖의 값이 들어감'; end if;
  begin
    insert into public.job_brands(name, slug, category, initial, color) values ('시험 새 분류', 'ci-industry-newcat', 'pharmacy', 'T', '#000');
    raise exception '기존 7분류 허용 목록이 넓어짐(이 migration은 category를 바꾸지 않는다)';
  exception when check_violation then null;
  end;
  delete from public.job_brands where slug in ('ci-industry-pharmacy');
end $t$;
\i supabase/tests/brand_industry_production_check.sql
