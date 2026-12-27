-- 적용 후(시험 DB 전용): KFC 브랜드가 패스트푸드·공식 domain·로고·지점 3곳 이상·공고 이미지 적용(true)·별칭과 함께 들어갔다.
do $t$
begin
  if (select count(*) from public.job_brands where slug = 'kfc' and category = 'fastfood' and industry = 'fastfood' and domain = 'kfcvietnam.com.vn'
      and active and verified_branches >= 3 and logo_url = '/brand-logos/kfc.png' and apply_logo_to_jobs) <> 1 then
    raise exception 'KFC 브랜드 조건 위반';
  end if;
  if not exists (select 1 from public.job_brand_aliases a join public.job_brands b on b.id = a.brand_id where b.slug = 'kfc' and a.alias = 'KFC' and a.is_primary) then
    raise exception 'KFC 별칭 없음';
  end if;
end $t$;
