-- 2026-12-04 Lee 브랜드 27업종 확정(docs/design/brand-hall-expansion.md 「27업종 확정」, src/data/brandIndustries.ts).
-- 27업종은 기존 7분류(job_brands.category) 아래의 세부 업종이다. 칸 하나만 더한다(additive):
--  - industry: 27개 값 중 하나(없으면 null). 기존 브랜드는 기존 분류와 같은 값으로 채운다(재분류 0건, 화면·ID·별칭·공고 연결 불변).
--  - category의 허용 값·기존 행·함수·정책은 바꾸지 않는다(DROP/DELETE 없음). 새 업종 브랜드의 화면 묶음은 대표가 표시 방식을 정한 뒤 별도로 다룬다.
begin;
do $pre$
begin
  if to_regclass('public.job_brands') is null then raise exception 'brand industry: job_brands 없음'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'industry') then
    raise exception 'brand industry: 이미 적용됨';
  end if;
end $pre$;

alter table public.job_brands add column industry text;
alter table public.job_brands add constraint job_brands_industry_check check (industry is null or industry in (
  'restaurant','fastfood','cafe','bakery','convenience','retail','delivery','mart','department_mall','fashion','cosmetics','electronics','furniture',
  'books_stationery','pharmacy','logistics','cinema','hotel_resort','theme_park','fitness_sports','education','auto_service','beauty_salon','medical',
  'finance','security','dessert'));
comment on column public.job_brands.industry is
  '브랜드 세부 업종(27업종, 대표 2026-12-04). category(기존 7분류)는 화면 묶음, industry는 그 아래 세부 업종. 비어 있으면 category와 같은 값으로 본다.';

update public.job_brands set industry = category where industry is null;

do $post$
begin
  if (select count(*) from public.job_brands where industry is distinct from category) <> 0 then
    raise exception 'brand industry: 기존 브랜드의 업종이 기존 분류와 같지 않음';
  end if;
end $post$;
commit;
