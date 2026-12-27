-- 적용 후(시험 DB 전용): 1차 11개 브랜드가 업종·상위 묶음·별칭·로고 근거와 함께 들어갔고, 공고 대표 이미지는 건드리지 않으며(apply_logo_to_jobs=false), 기존 브랜드는 그대로다.
do $t$
declare n int;
begin
  select count(*) into n from public.job_brands where slug in ('abc-bakery','cong-ca-phe','starbucks','tocotoco','circle-k','familymart','ministop','vua-nem','aeon','mm-mega-market','pharmacity');
  if n <> 11 then raise exception '1차 브랜드 11개 중 % 개만 들어감', n; end if;
  if (select count(*) from public.job_brands where industry is distinct from category and slug in ('vua-nem','aeon','mm-mega-market','pharmacity')) <> 4 then
    raise exception '새 업종 4개(가구·마트 2·약국)는 업종과 category(상위 묶음)가 달라야 함';
  end if;
  if exists (select 1 from public.job_brands where slug = 'pharmacity' and (industry <> 'pharmacy' or category <> 'retail')) then raise exception 'pharmacity 업종/상위 묶음 오류'; end if;
  if exists (select 1 from public.job_brands where slug = 'vua-nem' and (industry <> 'furniture' or category <> 'retail')) then raise exception 'vua-nem 업종/상위 묶음 오류'; end if;
  if exists (select 1 from public.job_brands where slug in ('aeon','mm-mega-market') and (industry <> 'mart' or category <> 'retail')) then raise exception 'mart 업종/상위 묶음 오류'; end if;
  if exists (select 1 from public.job_brands where slug in ('cong-ca-phe','starbucks','tocotoco') and (industry <> 'cafe' or category <> 'cafe')) then raise exception 'cafe 업종 오류'; end if;
  if exists (select 1 from public.job_brands where slug in ('circle-k','familymart','ministop') and (industry <> 'convenience' or category <> 'convenience')) then raise exception 'convenience 업종 오류'; end if;
  if exists (select 1 from public.job_brands where slug = 'abc-bakery' and (industry <> 'bakery' or category <> 'bakery')) then raise exception 'bakery 업종 오류'; end if;
  if exists (select 1 from public.job_brands where slug in ('abc-bakery','cong-ca-phe','starbucks','tocotoco','circle-k','familymart','ministop','vua-nem','aeon','mm-mega-market','pharmacity')
             and (apply_logo_to_jobs is distinct from false or verified_branches < 3 or logo_url !~ '^/brand-logos/[a-z0-9-]+\.png$' or domain is null or not active)) then
    raise exception '1차 브랜드의 공고 이미지 적용(false)·지점 3곳 이상·로고·domain·active 조건 위반';
  end if;
  if (select count(*) from public.job_brand_aliases a join public.job_brands b on b.id = a.brand_id where b.slug in ('abc-bakery','cong-ca-phe','starbucks','tocotoco','circle-k','familymart','ministop','vua-nem','aeon','mm-mega-market','pharmacity')) < 14 then
    raise exception '1차 브랜드 별칭이 부족함';
  end if;
  if exists (select 1 from public.job_brand_aliases a join public.job_brands b on b.id = a.brand_id where b.slug in ('abc-bakery','starbucks') and not a.is_primary and a.alias = 'Starbucks') then raise exception '대표 별칭 표시 오류'; end if;
end $t$;
\i supabase/tests/brand_register_wave1_production_check.sql
