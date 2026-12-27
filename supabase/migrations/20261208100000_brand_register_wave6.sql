-- 2026-12-08 대표 "프랜차이즈 브랜드 로고 일괄 등록 및 자동 배정" 6차: 대표가 준 공식 로고 그림으로 Vinamilk(Giấc Mơ Sữa Việt) 1곳 등록.
-- 근거: 언론 보도(plo.vn 등)로 Giấc Mơ Sữa Việt 매장 500곳 이상 확인. 공식 매장 목록은 자동 접속이 403이라 직접 집계하지 못함. 로고는 대표가 제공한 공식 사이트 로고 그림.
-- 공고 대표 이미지에도 쓴다(apply_logo_to_jobs=true, 대표 2026-12-09 "기존 공고가 있다는 이유로 로고 적용을 차단하지 마라"): 브랜드 로고 등록의 목적은 실제 공고에 로고를 보이는 것이다. 현재 공개 공고 35건과 별칭을 대조해 맞는 공고는 회사 이름이 Vinamilk인 1건(#7513)뿐, 이중 매칭 0.
-- insert만(같은 slug가 있으면 건너뜀). 기존 브랜드·공고·카테고리는 바꾸지 않는다.
begin;
insert into public.job_brands (name, slug, category, industry, domain, initial, color, active, featured, verified_branches, evidence_url, evidence_note, verified_on, logo_url, logo_source_url, logo_sha256, apply_logo_to_jobs) values
  ('Vinamilk (Giấc Mơ Sữa Việt)', 'vinamilk', 'retail', 'retail', 'vinamilk.com.vn', 'V', '#0a14a8', true, false, 500,
   'https://plo.vn/giac-mo-sua-viet-cua-vinamilk-vuot-moc-500-cua-hang-post620694.html',
   'Giấc Mơ Sữa Việt 매장 500곳 돌파(언론 보도 plo.vn·sggp.org.vn·baophapluat.vn, 2021). 공식 매장 목록 vinamilk.com.vn은 자동 접속 403이라 직접 집계 못 함. 로고는 대표 제공 공식 사이트 로고 그림', '2026-12-08',
   '/brand-logos/vinamilk.png', 'https://www.vinamilk.com.vn/', 'e2c2bf20145aede7b9d0e2c1978eaed9171ffa0693e7e069fbee1c1ea6a55940', true)
on conflict (slug) do nothing;

insert into public.job_brand_aliases (brand_id, alias, is_primary)
select b.id, v.alias, v.is_primary from public.job_brands b
join (values
  ('vinamilk', 'Vinamilk', true),
  ('vinamilk', 'Giấc Mơ Sữa Việt', false),
  ('vinamilk', 'Giac Mo Sua Viet', false)
) as v(slug, alias, is_primary) on v.slug = b.slug
on conflict (brand_id, alias) do nothing;
commit;
