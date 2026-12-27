-- 2026-12-20 대표가 Con Cưng 공식 로고 그림을 주며 등록 지시(Haidilao 7차와 같은 방식). 8차: Con Cưng 1곳.
-- 근거: 공식 사이트 concung.com 확인·지점 3곳 이상 자동 집계(brand-verify 2026-12-04, data/brand-candidates.json siteCheck), 언론 보도로 전국 매장 수백 곳.
-- 로고는 대표 제공 공식 로고 그림(분홍 바탕 그대로 256px 정사각형). 공고 대표 이미지 적용 칸은 기본값(켜짐, 대표 2026-12-09 20261209100000)에 맡긴다.
-- 현재 공개 공고 중 회사 이름이 CON CƯNG인 공고는 별칭 'Con Cưng'으로 맞는다. 같은 업종(유아용품) Mykingdom·KidsPlaza 별칭과 겹치지 않는다.
-- insert만(같은 slug가 있으면 건너뜀). 기존 브랜드·공고·카테고리는 바꾸지 않는다.
begin;
insert into public.job_brands (name, slug, category, industry, domain, initial, color, active, featured, verified_branches, evidence_url, evidence_note, verified_on, logo_url, logo_source_url, logo_sha256) values
  ('Con Cưng', 'con-cung', 'retail', 'baby_products', 'concung.com', 'C', '#ed3d7d', true, false, 3,
   'https://concung.com/',
   '공식 사이트 concung.com 확인·지점 3곳 이상 자동 집계(2026-12-04). 언론 보도(znews.vn·brandsvietnam.com)로 전국 매장 수백 곳. 로고는 대표 제공 공식 로고 그림', '2026-12-20',
   '/brand-logos/con-cung.png', 'https://concung.com/', '8d4b47f660fe718b3c5e8e93b170ab696efc742b2c0b5da1a54104b7d43c9576')
on conflict (slug) do nothing;

insert into public.job_brand_aliases (brand_id, alias, is_primary)
select b.id, v.alias, v.is_primary from public.job_brands b
join (values
  ('con-cung', 'Con Cưng', true),
  ('con-cung', 'Concung', false),
  ('con-cung', 'Con Cung', false)
) as v(slug, alias, is_primary) on v.slug = b.slug
on conflict (brand_id, alias) do nothing;
commit;
