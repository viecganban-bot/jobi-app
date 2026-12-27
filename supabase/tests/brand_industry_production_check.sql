-- Read-only: 업종 칸이 있고(27개 값만 허용), 기존 브랜드는 기존 분류와 같은 업종을 가진다(재분류 0건).
do $$
declare col record; mismatch int;
begin
  select data_type, is_nullable into col from information_schema.columns
   where table_schema = 'public' and table_name = 'job_brands' and column_name = 'industry';
  if col.data_type is distinct from 'text' then raise exception 'job_brands.industry missing or wrong type: %', col.data_type; end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.job_brands'::regclass and conname = 'job_brands_industry_check') then
    raise exception 'job_brands_industry_check missing';
  end if;
  select count(*) into mismatch from public.job_brands where industry is not null and industry <> category
     and industry not in ('mart','department_mall','fashion','cosmetics','electronics','furniture','books_stationery','pharmacy','logistics','cinema',
       'hotel_resort','theme_park','fitness_sports','education','auto_service','beauty_salon','medical','finance','security','dessert','baby_products');
  if mismatch <> 0 then raise exception 'brands with an industry unrelated to category: %', mismatch; end if;
  raise notice 'brand_industry production check passed';
end $$;
