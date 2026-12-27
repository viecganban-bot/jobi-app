-- 2026-12-06 대표 "프랜차이즈 브랜드 로고 일괄 등록 및 자동 배정" 5차: 공식 사이트 매장 목록·로고가 확인된 7곳 등록.
-- 근거: brand-logo.yml verify(실행 47668660811, 2026-12-06)가 공식 매장 목록 화면에서 지점 주소를 자동 집계했고 공식 사이트 로고 그림을 받음. 로고는 작업자가 눈으로 대조(엉뚱한 그림은 제외).
-- 공고 대표 이미지에도 쓴다(apply_logo_to_jobs=true): 같은 날 공개 공고 회사명·제목 64건과 별칭을 대조해 이 브랜드 별칭이 맞은 공고 0건 — 기존 공고 이미지는 바뀌지 않고 새 공고부터 로고가 붙는다.
-- insert만(같은 slug가 있으면 건너뜀). 기존 브랜드·공고·카테고리는 바꾸지 않는다.
begin;
insert into public.job_brands (name, slug, category, industry, domain, initial, color, active, featured, verified_branches, evidence_url, evidence_note, verified_on, logo_url, logo_source_url, logo_sha256, apply_logo_to_jobs) values
  ('Aristino', 'aristino', 'retail', 'fashion', 'aristino.com', 'A', '#9d9d9d', true, false, 3,
   'https://aristino-2.myharavan.com/pages/he-thong-cua-hang',
   '공식 매장 목록 화면(https://aristino-2.myharavan.com/pages/he-thong-cua-hang)에서 지점 주소 176건 자동 집계(brand-logo.yml verify 실행 47668660811), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/aristino.png', 'https://file.hstatic.net/200000887901/file/uni-logo.png', '68b4211e7bed50b22cdaccff97049c07b5c1812e33b8cdd735ede585ef1b9d4c', true),
  ('OWEN (Công ty CP Thời trang Kowil Việt Nam)', 'owen', 'retail', 'fashion', 'owen.vn', 'O', '#333333', true, false, 3,
   'https://owen.vn/he-thong-cua-hang/',
   '공식 매장 목록 화면(https://owen.vn/he-thong-cua-hang/)에서 지점 주소 196건 자동 집계(brand-logo.yml verify 실행 47668660811), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/owen.png', 'https://owen.cdn.vccloud.vn/media/favicon/stores/1/logo_owen_file_icon.png', 'd32c3afdc287524024815d86c988e43c65f2bbc844d497b35a1f410b6f4a6817', true),
  ('SIXDO', 'sixdo', 'retail', 'fashion', 'sixdo.vn', 'S', '#333333', true, false, 3,
   'https://sixdo.vn/he-thong-cua-hang',
   '공식 매장 목록 화면(https://sixdo.vn/he-thong-cua-hang)에서 지점 주소 140건 자동 집계(brand-logo.yml verify 실행 47668660811), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/sixdo.png', 'https://sixdo.vn/favicon.ico', 'c03861ed26f1802e71a95df4ed83c1c647c403e475ebd854f60544849b0315ae', true),
  ('An Phát Computer', 'an-phat-pc', 'retail', 'electronics', 'anphatpc.com.vn', 'A', '#546cea', true, false, 3,
   'https://www.anphatpc.com.vn/he-thong-showroom.html',
   '공식 매장 목록 화면(https://www.anphatpc.com.vn/he-thong-showroom.html)에서 지점 주소 6건 자동 집계(brand-logo.yml verify 실행 47668660811), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/an-phat-pc.png', 'https://anphat.com.vn/media/lib/01-07-2024/logo-web.png', '7f2d7010bdded95107e0edc30b7718a6896f74030cac8189e6bca61d26ae97f3', true),
  ('24hStore', '24hstore', 'retail', 'electronics', '24hstore.vn', '2', '#8ac439', true, false, 3,
   'https://24hstore.vn/khuyen-mai/voucher-hoc-sinh-sinh-vien-n8914',
   '공식 매장 목록 화면(https://24hstore.vn/khuyen-mai/voucher-hoc-sinh-sinh-vien-n8914)에서 지점 주소 24건 자동 집계(brand-logo.yml verify 실행 47668660811), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/24hstore.png', 'https://cdn.24hstore.vn/images/banners/banner_large/24h-logo_1671700347.png', '9799a6d48e8e92fc849ea841f8918c61132a7ec0150d236f1be2042815316928', true),
  ('IVY moda', 'ivy-moda', 'retail', 'fashion', 'ivymoda.com', 'I', '#afafaf', true, false, 3,
   'https://ivymoda.com/page/cuahang',
   '공식 매장 목록 화면(https://ivymoda.com/page/cuahang)에서 지점 주소 52건 자동 집계(brand-logo.yml verify 실행 47668660811), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/ivy-moda.png', 'https://pubcdn.ivymoda.com/ivy2/images/logo.png', '865ea5326422a8131f1adc520081a9e5ab3ea6c5836ebb76458495afdd137125', true),
  ('Pantio', 'pantio', 'retail', 'fashion', 'pantio.vn', 'P', '#333333', true, false, 3,
   'https://www.pantio.vn/pages/he-thong-showroom',
   '공식 매장 목록 화면(https://www.pantio.vn/pages/he-thong-showroom)에서 지점 주소 27건 자동 집계(brand-logo.yml verify 실행 47668660811), 로고는 공식 사이트 로고 그림', '2026-12-06',
   '/brand-logos/pantio.png', 'https://theme.hstatic.net/1000392326/1000686717/14/logo.png?v=8206', '6b05eeb01f607ca625754dccc0bd6862b17d10bca507584ece64b8206c40803f', true)
on conflict (slug) do nothing;

insert into public.job_brand_aliases (brand_id, alias, is_primary)
select b.id, v.alias, v.is_primary from public.job_brands b
join (values
  ('aristino', 'Aristino', true),
  ('aristino', 'aristino', false),
  ('owen', 'OWEN', true),
  ('owen', 'Owen Fashion', false),
  ('owen', 'Kowil', false),
  ('sixdo', 'SIXDO', true),
  ('sixdo', 'Sixdo Fashion', false),
  ('an-phat-pc', 'An Phát Computer', true),
  ('an-phat-pc', 'Anphat PC', false),
  ('24hstore', '24hStore', true),
  ('24hstore', '24h Store', false),
  ('ivy-moda', 'IVY moda', true),
  ('ivy-moda', 'IVY Fashion', false),
  ('pantio', 'Pantio', true),
  ('pantio', 'Thời trang Pantio', false)
) as v(slug, alias, is_primary) on v.slug = b.slug
on conflict (brand_id, alias) do nothing;
commit;
