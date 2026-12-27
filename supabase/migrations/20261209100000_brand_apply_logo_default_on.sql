-- 공식 로고가 등록된 브랜드는 정확히 맞는 기존·신규 공고 모두에 로고를 자동 적용한다(대표 2026-12-09).
-- 12-04의 '새 브랜드는 기본 꺼짐'을 폐기: 칸 기본값을 true로 바꾸고, domain 있는 브랜드는 모두 true로 맞춘다.
-- 칸은 지우지 않는다(되돌리기 어려운 구조 변경 금지). 코드는 이 칸을 더 읽지 않는다 — 오배정은 별칭 충돌 판정(brandLogo.matchedBrand)이 막는다.
do $$
begin
  if to_regclass('public.job_brands') is null then raise exception 'brand apply default on: job_brands 없음'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'apply_logo_to_jobs') then
    raise exception 'brand apply default on: apply_logo_to_jobs 칸 없음';
  end if;
end $$;

alter table public.job_brands alter column apply_logo_to_jobs set default true;
comment on column public.job_brands.apply_logo_to_jobs is
  '(폐기 예정·코드는 읽지 않음) 공식 로고가 있는 브랜드는 기존·신규 공고 모두에 자동 적용(대표 2026-12-09). 기본 true.';
update public.job_brands set apply_logo_to_jobs = true where domain is not null and not apply_logo_to_jobs;

do $$
begin
  if exists (select 1 from public.job_brands where domain is not null and not apply_logo_to_jobs) then
    raise exception 'brand apply default on: 로고 있는 브랜드가 아직 꺼져 있음';
  end if;
end $$;
