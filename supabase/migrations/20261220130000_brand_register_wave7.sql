-- 2026-12-20 대표 "하이디라오 브랜드 절차 등록해": 대표가 준 공식 로고 그림으로 Haidilao 1곳 등록(6차 Vinamilk와 같은 방식).
-- 근거: 언론 보도(e.vnexpress.net, 2024년 재무 기준)로 베트남 매장 17곳(호찌민 10·하노이 6·냐짱 1) 확인 — 지점 3곳 이상 기준 충족. 공식 사이트는 자동 접속 확인 못 함.
-- 로고는 대표 제공 공식 로고 그림(빨간 바탕 그대로 256px 정사각형, 흰 테두리 없음). 공고 대표 이미지 적용 칸은 기본값(켜짐, 대표 2026-12-09 20261209100000)에 맡긴다.
-- 현재 공개 공고 중 회사 이름이 HAIDILAO인 공고(#5942 HAIDILAO VINCOM 등)는 별칭 'Haidilao'로 맞는다. 다른 브랜드 별칭과 겹치지 않는다.
-- insert만(같은 slug가 있으면 건너뜀). 기존 브랜드·공고·카테고리는 바꾸지 않는다.
begin;
insert into public.job_brands (name, slug, category, industry, domain, initial, color, active, featured, verified_branches, evidence_url, evidence_note, verified_on, logo_url, logo_source_url, logo_sha256) values
  ('Haidilao', 'haidilao', 'restaurant', 'restaurant', 'haidilao.com', 'H', '#e50014', true, false, 17,
   'https://e.vnexpress.net/news/business/companies/chinese-hotpot-chain-haidilao-fetches-88m-in-vietnam-revenue-4867991.html',
   '베트남 매장 17곳(호찌민 10·하노이 6·냐짱 1, e.vnexpress.net·znews.vn 보도). 공식 사이트 haidilao.com은 자동 접속 확인 못 함. 로고는 대표 제공 공식 로고 그림', '2026-12-20',
   '/brand-logos/haidilao.png', 'https://www.haidilao.com/', '10664d2fa7ddf724d98fe77cbcb668224ce07902abf9a73ddd8b4ad1df823b72')
on conflict (slug) do nothing;

insert into public.job_brand_aliases (brand_id, alias, is_primary)
select b.id, v.alias, v.is_primary from public.job_brands b
join (values
  ('haidilao', 'Haidilao', true),
  ('haidilao', 'Haidilao Vietnam', false),
  ('haidilao', 'Hai Di Lao', false),
  ('haidilao', 'Hải Để Lao', false)
) as v(slug, alias, is_primary) on v.slug = b.slug
on conflict (brand_id, alias) do nothing;
commit;
