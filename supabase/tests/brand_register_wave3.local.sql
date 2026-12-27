-- 적용 후(시험 DB 전용): 16개 브랜드가 공식 domain·로고·지점 3곳 이상·공고 이미지 적용과 별칭을 갖고 들어갔다.
do $t$
begin
  if (select count(*) from public.job_brands where slug in ('mykingdom','30shine','the-gioi-skinfood','apollo-english','hacom','bad-rabbit','couple-tx','degrey','dottie','vascara','jysk','nha-khoa-paris','al-frescos','bao-tin-manh-hai','nhat-tin-logistics','tokyo-deli') and active and verified_branches >= 3
      and domain is not null and logo_url = '/brand-logos/' || slug || '.png' and logo_sha256 ~ '^[0-9a-f]{64}$' and apply_logo_to_jobs) <> 16 then
    raise exception '3차 등록 브랜드 조건 위반';
  end if;
  if exists (select 1 from public.job_brands b where b.slug in ('mykingdom','30shine','the-gioi-skinfood','apollo-english','hacom','bad-rabbit','couple-tx','degrey','dottie','vascara','jysk','nha-khoa-paris','al-frescos','bao-tin-manh-hai','nhat-tin-logistics','tokyo-deli') and not exists (select 1 from public.job_brand_aliases a where a.brand_id = b.id and a.is_primary)) then
    raise exception '3차 등록 브랜드 대표 별칭 없음';
  end if;
end $t$;
