-- 2026-12-06 대표 "KFC 된 건데 왜 KFC 로고는 없어?": KFC 브랜드 등록(공식 출처 지점 3곳 이상 — Lee 2026-11-01 기준).
-- 근거: 공식 사이트 매장 찾기(kfcvietnam.com.vn/he-thong-nha-hang-kfc)에서 하노이 호안끼엠 주변 18곳·호찌민 벤탄 주변 22곳 주소 확인(2026-12-06, Chrome 직접 확인).
-- 로고: 공식 사이트 머리 로고(static.kfcvietnam.com.vn — KFC 베트남 공식 정적 파일 주소), brand-logo.yml prepare로 맞춤(public/brand-logos/kfc.png).
-- 공고 대표 이미지에도 쓴다(apply_logo_to_jobs=true): 현재 별칭 'KFC'가 맞는 공개 공고는 KFC 공고뿐이라 다른 공고 이미지는 바뀌지 않는다.
-- insert만(같은 slug가 있으면 건너뜀). 기존 브랜드·공고·카테고리는 바꾸지 않는다.
begin;
insert into public.job_brands (name, slug, category, industry, domain, initial, color, active, featured, verified_branches, evidence_url, evidence_note, verified_on, logo_url, logo_source_url, logo_sha256, apply_logo_to_jobs) values
  ('KFC', 'kfc', 'fastfood', 'fastfood', 'kfcvietnam.com.vn', 'K', '#e4002b', true, false, 40,
   'https://kfcvietnam.com.vn/he-thong-nha-hang-kfc',
   '공식 매장 찾기 화면에서 하노이 18곳·호찌민 22곳 주소 확인(2026-12-06), 로고는 공식 사이트 머리 그림', '2026-12-06',
   '/brand-logos/kfc.png', 'https://static.kfcvietnam.com.vn/images/web/kfc-logo.svg', '0d1df897a9f3e57813e870883f3042a4de6e6d188a32f22706840f57777d1803', true)
on conflict (slug) do nothing;

insert into public.job_brand_aliases (brand_id, alias, is_primary)
select b.id, 'KFC', true from public.job_brands b where b.slug = 'kfc'
on conflict (brand_id, alias) do nothing;
commit;
