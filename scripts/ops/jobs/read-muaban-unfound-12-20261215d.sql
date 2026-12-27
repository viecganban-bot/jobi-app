-- Muaban 2차 위치 못 찾음 12건 공통 원인 확인(대표 2026-12-15 「크롤링 최종 개선 및 실전 검증」 1. 위치 판정 개선) 읽기 전용 조회:
-- 보류함 줄의 회사·제목·지역·사이트 근무지 칸, 원문 중 주소·공단·지점 낱말이 든 줄(전화 모양 숫자 가림), 오늘 14:50 UTC 이후 저장된 지도 검색 결과(장소 이름·주소).
-- 개인정보: 원문 전체·전화·원본 주소 없음. 7자리 넘게 이어진 숫자(띄어쓰기·점·줄표 포함)는 가린다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with h as (
  select a.name, a.payload p, left(md5(coalesce(a.payload->>'source_url', '')), 16) k
    from public.research_artifacts a
   where a.kind = 'location-hold'
     and left(md5(coalesce(a.payload->>'source_url', '')), 16) in ('4d776114630e1ab1','92261034bca2fde3','ceafeb41d9074f11','c3318cf3a2e8a9a4','a8362c2fe20754f0','b3dfdb033a6efeb6',
       'b2ecea1129477360','31f62ef883c788a6','0e97580bc367bfeb','d9a9a5b741bef14a','3864d317893e5362','0dcda23e77996d50')
)
select '줄 ' || h.k || ' · 회사 [' || coalesce(h.p->>'company', '-') || '] · 제목 [' || left(regexp_replace(coalesce(h.p->>'title', '-'), '[0-9][0-9 .-]{6,}[0-9]', '(번호)', 'g'), 140)
       || '] · 지역 [' || coalesce(h.p->>'location', '-') || '] · 칸 [' || left(regexp_replace(coalesce((h.p->'addresses')::text, '-'), '[0-9][0-9 .-]{6,}[0-9]', '(번호)', 'g'), 300)
       || '] · 근무지 [' || coalesce(h.p->>'agency_workplace_key', '-') || '] · 글자 수 ' || length(coalesce(h.p->>'source_text', ''))
  from h order by h.k;
with h as (
  select a.payload p, left(md5(coalesce(a.payload->>'source_url', '')), 16) k
    from public.research_artifacts a
   where a.kind = 'location-hold'
     and left(md5(coalesce(a.payload->>'source_url', '')), 16) in ('4d776114630e1ab1','92261034bca2fde3','ceafeb41d9074f11','c3318cf3a2e8a9a4','a8362c2fe20754f0','b3dfdb033a6efeb6',
       'b2ecea1129477360','31f62ef883c788a6','0e97580bc367bfeb','d9a9a5b741bef14a','3864d317893e5362','0dcda23e77996d50')
)
select '원문줄 ' || h.k || ' · ' || left(regexp_replace(l.v, '[0-9][0-9 .-]{6,}[0-9]', '(번호)', 'g'), 220)
  from h, lateral (select v, n from regexp_split_to_table(coalesce(h.p->>'source_text', ''), chr(10)) with ordinality t(v, n)) l
 where l.v ~* '(kcn|ccn|khu c[oô]ng nghi[eệ]p|c[uụ]m c[oô]ng|qu[eế] v[oõ]|t[uừ] s[oơ]n|y[eê]n phong|vsip|thu[aậ]n th[aà]nh|ti[eê]n du|đ[iị]a ch[iỉ]|l[aà]m vi[eệ]c t[aạ]i|n[oơ]i l[aà]m|đ[iị]a đi[eể]m|l[oô] |đ[uư][oờ]ng|ph[uư][oờ]ng|x[aã] |huy[eệ]n|nh[aà] m[aá]y|x[uư][oở]ng|kho |chi nh[aá]nh|c[oơ] s[oở]|qv|bn)'
   and length(trim(l.v)) > 3
 order by h.k, l.n limit 120;
select '검색결과 ' || left(a.name, 10) || ' · ' || a.created_at || ' · ' ||
       left(regexp_replace(coalesce((select string_agg(coalesce(x->'displayName'->>'text', x->'structured_formatting'->>'main_text', x->>'name', '-') || ' | ' || coalesce(x->>'formattedAddress', x->'structured_formatting'->>'secondary_text', x->>'address', x->>'display', '-'), ' // ')
         from jsonb_array_elements(case when jsonb_typeof(a.payload->'data'->'places') = 'array' then a.payload->'data'->'places'
                                        when jsonb_typeof(a.payload->'data'->'predictions') = 'array' then a.payload->'data'->'predictions'
                                        when jsonb_typeof(a.payload->'data') = 'array' then a.payload->'data' else '[]'::jsonb end) x), '(빈 결과)'), '[0-9][0-9 .-]{6,}[0-9]', '(번호)', 'g'), 1500)
  from public.research_artifacts a
 where a.kind = 'map-r1-query' and a.created_at >= '2026-12-15T14:50Z' order by a.created_at;
