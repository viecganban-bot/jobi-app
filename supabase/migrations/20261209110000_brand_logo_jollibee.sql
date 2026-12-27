-- 브랜드 로고 그림 기록(대표 2026-12-09 "졸리비 등록"): Jollibee ← 대표가 준 공식 로고 그림(빨간 바탕 마스코트·Jollibee 글자).
-- Jollibee 브랜드는 20260910 master migration에 이미 있고(domain jollibee.com.vn) 로고 그림만 없었다. 정확히 맞는 기존·신규 공고에 자동 적용(대표 2026-12-09 default-on).
-- 대표가 준 그림 출처는 공식 사이트 도메인으로 기록(자동 비교 대상 아님).
do $m$
declare n integer;
begin
  update public.job_brands set logo_url = '/brand-logos/jollibee.png', logo_source_url = 'https://www.jollibee.com.vn/',
         logo_sha256 = '3326e24ef81dc07c5529cc302a334fa458b42b0a4186e8d87458dff21e08c679'
   where slug = 'jollibee' and domain = 'jollibee.com.vn';
  get diagnostics n = row_count;
  if n <> 1 then raise exception '브랜드 로고 그림: jollibee 브랜드 없음'; end if;
end $m$;
