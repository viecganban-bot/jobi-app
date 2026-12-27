-- 2026-12-04 Lee 브랜드 채용관 확대 통합 계획: 공식 매장 목록(지점 3곳 이상)·공식 로고·별칭 충돌 확인을 마친 1차 11개 브랜드 등록(data/brand-candidates.json verified, scripts/ops/brand-candidates.mjs --sql 로 생성).
-- 로고는 사이트와 함께 배포하는 public/brand-logos/<slug>.png. 공고 대표 이미지에는 쓰지 않는다(apply_logo_to_jobs 기본 false). 기존 브랜드·공고·카테고리는 바꾸지 않는다(insert만, 같은 slug가 있으면 건너뜀).
begin;
insert into public.job_brands (name, slug, category, industry, domain, initial, color, active, featured, verified_branches, evidence_url, evidence_note, verified_on, logo_url, logo_source_url, logo_sha256) values
  ('Cộng Cà Phê', 'cong-ca-phe', 'cafe', 'cafe', 'congcaphe.com', 'C', '#b51b21', true, false, 52,
   'https://congcaphe.com/stores',
   '공식 매장 목록 페이지(위 주소)에서 주소 52줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/cong-ca-phe.png', 'https://congcaphe.com/_next/static/images/logo-01194a7b394bd852bd787596e3127b1d.png', 'fb71771651c94ed7c358afdd9bb576b6c081107ddbb50d59ffbf85ceee54cd5c'),
  ('Starbucks', 'starbucks', 'cafe', 'cafe', 'starbucks.vn', 'S', '#086646', true, false, 109,
   'https://starbucks.vn/store-locator/',
   '공식 매장 목록 페이지(위 주소)에서 주소 109줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/starbucks.png', 'https://starbucks.vn/media/jlrf0uhs/logo_tcm89-366_w1024_n.png', '2c8446a9cb01265129b5cb6c125508e83599679021d86c4924635c4d117a30e8'),
  ('Tocotoco', 'tocotoco', 'cafe', 'cafe', 'tocotocotea.com', 'T', '#ead6b1', true, false, 48,
   'https://tocotocotea.com/stores/',
   '공식 매장 목록 페이지(위 주소)에서 주소 48줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/tocotoco.png', 'https://tocotocotea.com/wp-content/themes/tocotocotea/assets/images/ft_logo.png', 'b9fc38914ab6780acdbed6205360fe813a0703073d9072d943d90008f3104e17'),
  ('Circle K', 'circle-k', 'convenience', 'convenience', 'circlek.com.vn', 'C', '#ef2930', true, false, 465,
   'https://www.circlek.com.vn/vi/he-thong-circle-k/',
   '공식 매장 목록 페이지(위 주소)에서 주소 465줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/circle-k.png', 'https://www.circlek.com.vn/wp-content/themes/circlek/images/img/logo-pc.svg', '2e42d4ff9a463d47f9f133b32b564a752e9c5a461d634d7f76770b0aa75084dc'),
  ('FamilyMart', 'familymart', 'convenience', 'convenience', 'famima.vn', 'F', '#62afd1', true, false, 5,
   'https://famima.vn/branches',
   '공식 매장 목록 페이지(위 주소)에서 주소 5줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/familymart.png', 'https://famima.vn/_next/image?url=%2FFrame.png&w=640&q=75', 'e9222d70a547333ed04e64210baaf0ac473aebeb5705862e60ebf9d09f7aa6e5'),
  ('Ministop', 'ministop', 'convenience', 'convenience', 'ministop.vn', 'M', '#044b98', true, false, 25,
   'https://ministop.vn/vi/ms',
   '공식 매장 목록 페이지(위 주소)에서 주소 25줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/ministop.png', 'https://ministop.vn/sites/default/files/logo.jpg', '8f5e3d62484c95618f39a665fe189931d4504d24fb04d7c98a4d1222b31e6f2d'),
  ('AEON', 'aeon', 'retail', 'mart', 'aeon.com.vn', 'A', '#e529b3', true, false, 32,
   'https://www.aeon.com.vn/he-thong-aeon-vietnam',
   '공식 매장 목록 페이지(위 주소)에서 주소 32줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/aeon.png', 'https://www.aeon.com.vn/wp-content/themes/aeon/images/logo_vi.svg', 'dbf4ff41ca0d22af5c674021ef47c6f8706217101513d947b00e350f33a78c6b'),
  ('MM Mega Market', 'mm-mega-market', 'retail', 'mart', 'mmvietnam.com', 'M', '#0870af', true, false, 45,
   'https://mmvietnam.com/danh-sach-he-thong/',
   '공식 매장 목록 페이지(위 주소)에서 주소 45줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/mm-mega-market.png', 'https://mmvietnam.com/wp-content/uploads/2020/12/logo.png', 'e0ce175b9a5f3d8b036e711a9f1f8285be2e2546cc6000b9b8a93af593e1f931'),
  ('ABC Bakery', 'abc-bakery', 'bakery', 'bakery', 'abcbakery.vn', 'A', '#5b0224', true, false, 24,
   'https://abcbakery.vn/He-Thong-Cua-Hang.html',
   '공식 매장 목록 페이지(위 주소)에서 주소 24줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/abc-bakery.png', 'https://abcbakery.vn/static/theme/31/abc.jpg', '46ce36b49620e14ab09fbd60e09ca8b5e5733002f9e03946c5a4baf4b1bdd59d'),
  ('Vua Nệm', 'vua-nem', 'retail', 'furniture', 'vuanem.com', 'V', '#602f60', true, false, 201,
   'https://vuanem.com/stores',
   '공식 매장 목록 페이지(위 주소)에서 주소 201줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/vua-nem.png', 'https://vuanem.com/image/header/logo-xanh-vector.svg', '0eb5c7f733c5b9af2062a98dc1fb82db66ab85ffb89328c5e1f33ceb14731222'),
  ('Pharmacity', 'pharmacity', 'retail', 'pharmacy', 'pharmacity.vn', 'P', '#1b51a3', true, false, 10,
   'https://www.pharmacity.vn/he-thong-cua-hang',
   '공식 매장 목록 페이지(위 주소)에서 주소 10줄 확인 — brand-logo.yml verify 2026-12-04, 로고는 공식 사이트 그림', '2026-12-04',
   '/brand-logos/pharmacity.png', 'https://prod-cdn.pharmacity.io/e-com/images/static-website/20240706162028-0-pharmacity-logo.png', '637e00a6a4abb65d59db2ca10ad7f985508a0ffddc55e787919c29447f57b987')
on conflict (slug) do nothing;

insert into public.job_brand_aliases (brand_id, alias, is_primary)
select b.id, v.alias, v.is_primary from public.job_brands b
join (values
  ('cong-ca-phe', 'Cộng Cà Phê', true),
  ('cong-ca-phe', 'Cong Caphe', false),
  ('starbucks', 'Starbucks', true),
  ('tocotoco', 'Tocotoco', true),
  ('tocotoco', 'Toco Toco', false),
  ('circle-k', 'Circle K', true),
  ('familymart', 'FamilyMart', true),
  ('familymart', 'Family Mart', false),
  ('ministop', 'Ministop', true),
  ('aeon', 'AEON', true),
  ('mm-mega-market', 'MM Mega Market', true),
  ('abc-bakery', 'ABC Bakery', true),
  ('vua-nem', 'Vua Nệm', true),
  ('pharmacity', 'Pharmacity', true)
) as v(slug, alias, is_primary) on v.slug = b.slug
on conflict (brand_id, alias) do nothing;
commit;
