-- 브랜드 로고 그림 교체(대표 2026-12-09 "졸리비 메인 사진이 흐리다, 어제 올린 걸로 교체"): Jollibee 로고를 256px 축소본에서 대표가 준 원본 크기(598px)로 바꾼다.
-- 같은 그림 경로(/brand-logos/jollibee.png)라 정확히 맞는 기존·신규 공고(졸리비 3건 포함)에 그대로 적용된다. 다른 브랜드·공고 데이터는 건드리지 않는다.
do $m$
declare n integer;
begin
  update public.job_brands set logo_url = '/brand-logos/jollibee.png', logo_source_url = 'https://www.jollibee.com.vn/',
         logo_sha256 = '38f0f7cda42ac32fd74142550e3ba3f499dcaefe5fc4edf7770f2a97c04fd065'
   where slug = 'jollibee' and domain = 'jollibee.com.vn';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '브랜드 로고 그림: jollibee 브랜드 없음'; end if;
end $m$;
