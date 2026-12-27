-- Read-only: 공고 대표 이미지 적용 칸이 있고(not null), migration으로 domain이 정해진 기존 브랜드는 현재 표시를 보존(true)한다.
do $$
declare col record; missing text;
begin
  select data_type, is_nullable, column_default into col from information_schema.columns
   where table_schema = 'public' and table_name = 'job_brands' and column_name = 'apply_logo_to_jobs';
  if col.data_type is distinct from 'boolean' or col.is_nullable <> 'NO' then
    raise exception 'job_brands.apply_logo_to_jobs missing or wrong shape: %', row(col.data_type, col.is_nullable, col.column_default);
  end if;
  select string_agg(s.slug, ',') into missing
    from (values ('jollibee'), ('mcdonalds'), ('shopee'), ('highlands-coffee'), ('trung-nguyen-legend'), ('wallace'), ('xanh-sm-gsm'), ('joythai')) as s(slug)
   where not exists (select 1 from public.job_brands b where b.slug = s.slug and b.domain is not null and b.apply_logo_to_jobs);
  if missing is not null then
    raise exception 'existing domain brands lost their job logo display: %', missing;
  end if;
  raise notice 'brand_apply_logo_to_jobs production check passed';
end $$;
