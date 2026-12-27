-- Read-only: 4차 등록 브랜드 8곳이 지점 3곳 이상·로고·공식 domain·공고 이미지 적용·대표 별칭과 함께 등록돼 있다.
do $$
begin
  if (select count(*) from public.job_brands where slug in ('kids-plaza','katinat','juno','burger-king','texas-chicken','winmart','com-tam-cali','pet-mart') and active and verified_branches >= 3
      and domain is not null and logo_url = '/brand-logos/' || slug || '.png' and apply_logo_to_jobs) <> 8 then raise exception 'wave4 brands incomplete'; end if;
  if exists (select 1 from public.job_brands b where b.slug in ('kids-plaza','katinat','juno','burger-king','texas-chicken','winmart','com-tam-cali','pet-mart') and not exists (select 1 from public.job_brand_aliases a where a.brand_id = b.id and a.is_primary)) then
    raise exception 'wave4 primary alias missing';
  end if;
  raise notice 'brand_register_wave4 production check passed';
end $$;
