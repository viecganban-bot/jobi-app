-- Read-only: KFC 브랜드가 등록돼 있고(지점 3곳 이상·로고·공식 domain), 공고 대표 이미지에도 쓰며, 별칭 KFC가 있다.
do $$
begin
  if (select count(*) from public.job_brands where slug = 'kfc' and active and verified_branches >= 3 and logo_url = '/brand-logos/kfc.png'
      and domain = 'kfcvietnam.com.vn' and apply_logo_to_jobs) <> 1 then raise exception 'KFC brand incomplete'; end if;
  if not exists (select 1 from public.job_brand_aliases a join public.job_brands b on b.id = a.brand_id where b.slug = 'kfc' and a.alias = 'KFC') then
    raise exception 'KFC alias missing';
  end if;
  raise notice 'brand_register_kfc production check passed';
end $$;
