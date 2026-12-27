-- 2026-12-04 Lee 브랜드 채용관 확대 설계(docs/design/brand-hall-expansion.md §5): 브랜드 로고와 공고 대표 이미지를 분리한다.
-- 지금은 domain이 있는 브랜드와 공고가 맞으면 그 공고의 대표 이미지가 계산 때마다 브랜드 로고로 바뀐다(lib/brandLogo.brandLogoFor).
-- 브랜드를 늘리면 기존 공고의 이미지가 바뀌므로, "이 브랜드 로고를 공고 대표 이미지에도 쓸지"를 브랜드마다 칸 하나로 구분한다.
--  - 기존 브랜드: 지금 보이는 상태를 그대로 보존 → domain이 있는 행 = true (이 migration이 값을 채움).
--  - 새로 등록하는 브랜드: 기본 false(채용관 격자·메뉴에만 로고). 공고 이미지에 쓰려면 영향 공고를 보고한 뒤 브랜드별로 true.
-- 칸 하나만 더한다(additive): 기존 행·칸·함수·정책은 그대로이고 DROP/DELETE 없음.
begin;
do $pre$
begin
  if to_regclass('public.job_brands') is null then raise exception 'brand apply_logo_to_jobs: job_brands 없음'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_brands' and column_name = 'apply_logo_to_jobs') then
    raise exception 'brand apply_logo_to_jobs: 이미 적용됨';
  end if;
end $pre$;

alter table public.job_brands add column apply_logo_to_jobs boolean not null default false;
comment on column public.job_brands.apply_logo_to_jobs is
  '공고 대표 이미지에도 이 브랜드 로고를 쓸지(domain이 있어도 false이면 채용관 격자·메뉴에서만 로고). 2026-12-04 이전 브랜드는 domain이 있으면 true(현재 표시 보존), 새 브랜드는 false로 시작.';

update public.job_brands set apply_logo_to_jobs = true where domain is not null;

do $post$
begin
  if (select count(*) from public.job_brands where (domain is not null) <> apply_logo_to_jobs) <> 0 then
    raise exception 'brand apply_logo_to_jobs: 기존 domain 브랜드의 현재 표시를 보존하지 못함';
  end if;
end $post$;
commit;
