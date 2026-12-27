-- 적용 후(시험 DB 전용): 11개 브랜드가 공식 domain·로고·지점 3곳 이상·공고 이미지 적용과 별칭을 갖고 들어갔고, 서로 별칭이 겹치지 않으며 기존 브랜드는 그대로다.
do $t$
begin
  if (select count(*) from public.job_brands where slug in ('gong-cha','doji','muji','nha-xinh','di-dong-viet','dien-may-cho-lon','4men','dirtycoins','marc-fashion','sushi-hokkaido-sachi','paris-baguette') and active and verified_branches >= 3
      and domain is not null and logo_url = '/brand-logos/' || slug || '.png' and logo_sha256 ~ '^[0-9a-f]{64}$' and apply_logo_to_jobs) <> 11 then
    raise exception '2차 등록 브랜드 조건 위반';
  end if;
  if exists (select 1 from public.job_brands b where b.slug in ('gong-cha','doji','muji','nha-xinh','di-dong-viet','dien-may-cho-lon','4men','dirtycoins','marc-fashion','sushi-hokkaido-sachi','paris-baguette') and not exists (select 1 from public.job_brand_aliases a where a.brand_id = b.id and a.is_primary)) then
    raise exception '2차 등록 브랜드 대표 별칭 없음';
  end if;
  if exists (select 1 from public.job_brand_aliases x join public.job_brand_aliases y on x.brand_id <> y.brand_id and (lower(x.alias) = lower(y.alias))) then
    raise exception '브랜드 별칭 중복';
  end if;
end $t$;
