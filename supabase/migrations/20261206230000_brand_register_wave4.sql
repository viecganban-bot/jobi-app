-- 2026-12-06 대표 "프랜차이즈 브랜드 로고 일괄 등록 및 자동 배정" 4차: 공식 사이트 매장 목록·로고가 확인된 8곳 등록.
-- 근거: brand-logo.yml verify(실행 47665780532, 2026-12-06)가 공식 매장 목록 화면에서 지점 주소를 자동 집계했고 공식 사이트 로고 그림을 받음. 로고는 작업자가 눈으로 대조(엉뚱한 그림은 제외).
-- 공고 대표 이미지에도 쓴다(apply_logo_to_jobs=true): 같은 날 공개 공고 회사명·제목 64건과 별칭을 대조해 이 브랜드 별칭이 맞은 공고 0건 — 기존 공고 이미지는 바뀌지 않고 새 공고부터 로고가 붙는다.
-- insert만(같은 slug가 있으면 건너뜀). 기존 브랜드·공고·카테고리는 바꾸지 않는다.
begin;
insert into public.job_brands (name, slug, category, industry, domain, initial, color, active, featured, verified_branches, evidence_url, evidence_note, verified_on, logo_url, logo_source_url, logo_sha256, apply_logo_to_jobs) values
  ('Katinat', 'katinat', 'cafe', 'cafe', 'katinat.vn', 'K', '#ba946f', true, false, 3,
   'https://katinat.vn/cua-hang-2/',
   '공식 매장 목록 화면(https://katinat.vn/cua-hang-2/)에서 지점 주소 78건 자동 집계(brand-logo.yml verify 실행 47665780532), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/katinat.png', 'https://katinat.vn/wp-content/uploads/2023/12/cropped-Kat-Logo-fa-rgb-05__1_-removebg-preview.png', '4f63a47d275278b7fda9e948f1212c5e152dc4427facf897cb4392875d2c1ca6', true),
  ('Burger King', 'burger-king', 'fastfood', 'fastfood', 'burgerking.vn', 'B', '#d21101', true, false, 3,
   'https://www.burgerking.vn/storepickup',
   '공식 매장 목록 화면(https://www.burgerking.vn/storepickup)에서 지점 주소 7건 자동 집계(brand-logo.yml verify 실행 47665780532), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/burger-king.png', 'https://www.burgerking.vn/skin/frontend/bk2/default/images/BK_LOGO_ICON.png', 'cd62bf0bdfbb0d0f304e1ce2e280aea614a9ba44ab13e32dc71cc688fe3e96cf', true),
  ('Texas Chicken', 'texas-chicken', 'fastfood', 'fastfood', 'texaschickenvn.com', 'T', '#efa504', true, false, 3,
   'https://www.haravan.com/?utm_campaign=poweredby&utm_medium=haravan&utm_source=onlinestore',
   '공식 매장 목록 화면(https://www.haravan.com/?utm_campaign=poweredby&utm_medium=haravan&utm_source=onlinestore)에서 지점 주소 4건 자동 집계(brand-logo.yml verify 실행 47665780532), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/texas-chicken.png', 'https://cdn.hstatic.net/themes/200000937899/1001509643/14/favicon.png?v=82', 'ba9a6c4b05bc3b69ec2c1bb82fff3347ebe89c0e2f895711cef7e333adfd62e8', true),
  ('WinMart', 'winmart', 'retail', 'mart', 'winmart.vn', 'W', '#eb0e16', true, false, 3,
   'https://winmart.vn/cua-hang',
   '공식 매장 목록 화면(https://winmart.vn/cua-hang)에서 지점 주소 3건 자동 집계(brand-logo.yml verify 실행 47665780532), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/winmart.png', 'https://winmart.vn/static/icons/apple-icon-152x152.png', 'c62150542a3bfcd55210186a30803467ccfea48953fa297404f02e551d397d20', true),
  ('Cơm Tấm Cali', 'com-tam-cali', 'restaurant', 'restaurant', 'comtamcali.com', 'C', '#672e90', true, false, 3,
   'https://comtamcali.com/uu-dai/eat-1-get-1-free-tai-chi-nhanh-q6',
   '공식 매장 목록 화면(https://comtamcali.com/uu-dai/eat-1-get-1-free-tai-chi-nhanh-q6)에서 지점 주소 6건 자동 집계(brand-logo.yml verify 실행 47665780532), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/com-tam-cali.png', 'https://comtamcali.com/images/logo.png', 'e0054920ca9688fdbcf371a16734d62e38214f2bf96f09bf77933406db823635', true),
  ('Juno', 'juno', 'retail', 'fashion', 'juno.vn', 'J', '#eba324', true, false, 3,
   'https://juno.vn/store',
   '공식 매장 목록 화면(https://juno.vn/store)에서 지점 주소 102건 자동 집계(brand-logo.yml verify 실행 47665780532), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/juno.png', 'https://juno.vn/images/logo/juno-new-logo.svg', '480a3a3bf851fe6c36e6e1cc96930a5643a3beaa778c1f087886d146165a1986', true),
  ('KidsPlaza', 'kids-plaza', 'retail', 'baby_products', 'kidsplaza.vn', 'K', '#00bdf8', true, false, 3,
   'https://www.kidsplaza.vn/he-thong-cua-hang.html',
   '공식 매장 목록 화면(https://www.kidsplaza.vn/he-thong-cua-hang.html)에서 지점 주소 494건 자동 집계(brand-logo.yml verify 실행 47665780532), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/kids-plaza.png', 'https://static.kidsplaza.vn/assets/logos/logo.png', 'e40f52c8942015b0079eb1bd21dffa787e154daf0d0bafec80ab9ef1cd43b433', true),
  ('Pet Mart Vietnam', 'pet-mart', 'retail', 'retail', 'petmart.vn', 'P', '#d91f24', true, false, 3,
   'https://www.petmart.vn/chi-nhanh',
   '공식 매장 목록 화면(https://www.petmart.vn/chi-nhanh)에서 지점 주소 61건 자동 집계(brand-logo.yml verify 실행 47665780532), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/pet-mart.png', 'https://www.petmart.vn/apple-touch-icon.png?v=20260619', 'afbbe242f2455c3629e75012f6ebb5feab5cbbd031dc6026cfd5dd32b433b23e', true)
on conflict (slug) do nothing;

insert into public.job_brand_aliases (brand_id, alias, is_primary)
select b.id, v.alias, v.is_primary from public.job_brands b
join (values
  ('katinat', 'Katinat', true),
  ('burger-king', 'Burger King', true),
  ('texas-chicken', 'Texas Chicken', true),
  ('winmart', 'WinMart', true),
  ('com-tam-cali', 'Cơm Tấm Cali', true),
  ('juno', 'Juno', true),
  ('juno', 'Giày Juno', false),
  ('kids-plaza', 'KidsPlaza', true),
  ('kids-plaza', 'Kids Plaza', false),
  ('pet-mart', 'Pet Mart Vietnam', true),
  ('pet-mart', 'Pet Mart', false),
  ('pet-mart', 'PetMart', false)
) as v(slug, alias, is_primary) on v.slug = b.slug
on conflict (brand_id, alias) do nothing;
commit;
