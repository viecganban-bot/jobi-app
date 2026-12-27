-- Read-only: 1차 11개 브랜드가 등록돼 있고(업종·상위 묶음 규칙·로고 근거·지점 3곳 이상), 공고 대표 이미지 적용은 별도(대표 2026-12-09 이후 apply_logo_to_jobs 기본 true — 이 점검은 값을 보지 않으며), 브랜드 표 전체에서 업종·상위 묶음이 어긋난 줄이 없다.
do $$
declare n int;
begin
  select count(*) into n from public.job_brands where slug in ('abc-bakery','cong-ca-phe','starbucks','tocotoco','circle-k','familymart','ministop','vua-nem','aeon','mm-mega-market','pharmacity')
     and active and verified_branches >= 3 and logo_url is not null and industry is not null;
  if n <> 11 then raise exception 'wave1 brands incomplete: %/11', n; end if;
  select count(*) into n from public.job_brands where industry is not null and industry <> category
     and not ((industry in ('mart','department_mall','fashion','cosmetics','electronics','furniture','books_stationery','pharmacy','baby_products') and category = 'retail')
           or (industry = 'dessert' and category = 'cafe')
           or (industry in ('logistics','cinema','hotel_resort','theme_park','fitness_sports','education','auto_service','beauty_salon','medical','finance','security') and category = 'delivery'));
  if n <> 0 then raise exception 'brands whose category is not the family of their industry: %', n; end if;
  raise notice 'brand_register_wave1 production check passed';
end $$;
