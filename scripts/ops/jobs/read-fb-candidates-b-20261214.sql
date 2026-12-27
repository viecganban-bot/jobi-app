-- (read-fb-candidates-20261214.sql의 칸 오류 — research_artifacts에 status 칸 없음, meta->>'status' — 를 고친 새 파일)
-- Facebook 실전 검증(대표 2026-12-14) 표본 후보 26건이 이미 등록·보류·수집된 글인지 읽기 전용 조회.
-- 개인정보: 원본 주소·원문은 싣지 않는다 — 게시물 번호의 md5 앞 16자만 넣고, 답에도 그 값과 공고 번호·상태만 찍는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with h(k) as (select unnest(array['88b5ecde22966285','35d1f97b4b803744','e9f777e90c54d80c','006cbffc8d7af5e9','873887280b186fee','3ecdb0b1891a7f7f','52cc4600494f8e88','154e33df7f28c100','4ff08492aeec59bc','b703b432af33d608','5fdab18d211ec21c','1393df8072a03c68','941575becc961f10','32106279773f4ee9','15adbd6b094b8609','c283bac899861f1f','7fee9f4a187fb43e','5c114c3e93a429c1','f46731bffdff3db7','32aea7d90d8985bc','217ad523f0b929bb','7ecff64f9297af5e','1dcdb28a2a2a1b49','357c789d213bf1f1','60abe54961f39cdc','07f92f77becbeb97']::text[]))
select '공고 ' || h.k || ' · ' || j.id || ' · 공개 ' || (j.active and not j.admin_hidden) || ' · 등록 ' || j.created_at
  from h join public.local_jobs j on left(md5((regexp_match(coalesce(j.source_url, ''), '([0-9]{12,})'))[1]), 16) = h.k
 order by h.k;
with h(k) as (select unnest(array['88b5ecde22966285','35d1f97b4b803744','e9f777e90c54d80c','006cbffc8d7af5e9','873887280b186fee','3ecdb0b1891a7f7f','52cc4600494f8e88','154e33df7f28c100','4ff08492aeec59bc','b703b432af33d608','5fdab18d211ec21c','1393df8072a03c68','941575becc961f10','32106279773f4ee9','15adbd6b094b8609','c283bac899861f1f','7fee9f4a187fb43e','5c114c3e93a429c1','f46731bffdff3db7','32aea7d90d8985bc','217ad523f0b929bb','7ecff64f9297af5e','1dcdb28a2a2a1b49','357c789d213bf1f1','60abe54961f39cdc','07f92f77becbeb97']::text[]))
select '보관 ' || h.k || ' · ' || a.kind || ' · ' || coalesce(a.meta->>'status', '-') || ' · 만든 ' || a.created_at
       || ' · 이력 ' || coalesce(jsonb_array_length(case when jsonb_typeof(a.meta->'history') = 'array' then a.meta->'history' else '[]'::jsonb end), 0)
  from h join public.research_artifacts a on left(md5((regexp_match(coalesce(a.payload->>'source_url', ''), '([0-9]{12,})'))[1]), 16) = h.k
 where a.kind in ('location-hold', 'crawl-source')
 order by h.k, a.kind;
