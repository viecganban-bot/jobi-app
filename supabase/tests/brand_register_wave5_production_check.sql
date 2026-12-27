-- Read-only: 5차 등록 브랜드 7곳이 지점 3곳 이상·로고·공식 domain·공고 이미지 적용·대표 별칭과 함께 등록돼 있다.
do $$
begin
  if (select count(*) from public.job_brands where slug in ('24hstore','an-phat-pc','ivy-moda','pantio','sixdo','aristino','owen') and active and verified_branches >= 3
      and domain is not null and logo_url = '/brand-logos/' || slug || '.png' and apply_logo_to_jobs) <> 7 then raise exception 'wave5 brands incomplete'; end if;
  if exists (select 1 from public.job_brands b where b.slug in ('24hstore','an-phat-pc','ivy-moda','pantio','sixdo','aristino','owen') and not exists (select 1 from public.job_brand_aliases a where a.brand_id = b.id and a.is_primary)) then
    raise exception 'wave5 primary alias missing';
  end if;
  raise notice 'brand_register_wave5 production check passed';
end $$;
