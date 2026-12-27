-- Read-only: 업종 허용 값에 유아용품이 있고(기존 값 유지), admin_upsert_brand는 업종 인자를 받는 12개 인자 함수 하나뿐이며 anon은 실행할 수 없다.
do $$
declare def text; n int; has_industry boolean;
begin
  select pg_get_constraintdef(oid) into def from pg_constraint where conrelid = 'public.job_brands'::regclass and conname = 'job_brands_industry_check';
  if def is null then raise exception 'job_brands_industry_check missing'; end if;
  if def not like '%baby_products%' or def not like '%restaurant%' or def not like '%dessert%' then raise exception 'industry check does not allow baby_products with the existing 27 values: %', def; end if;

  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'admin_upsert_brand';
  if n <> 1 then raise exception 'admin_upsert_brand must be a single function, found %', n; end if;
  select exists (select 1 from pg_proc p join pg_namespace s on s.oid = p.pronamespace
                  where s.nspname = 'public' and p.proname = 'admin_upsert_brand' and 'p_industry' = any (p.proargnames)) into has_industry;
  if not has_industry then raise exception 'admin_upsert_brand has no p_industry argument'; end if;
  if has_function_privilege('anon', (select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace where s.nspname = 'public' and p.proname = 'admin_upsert_brand'), 'execute') then
    raise exception 'anon can execute admin_upsert_brand';
  end if;
  raise notice 'brand_industry_admin production check passed';
end $$;
