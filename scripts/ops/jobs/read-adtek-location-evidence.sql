-- ADTEK 공고 3건의 핀 판정 근거(지도 장소 이름·주소)와 원문 보관 줄의 포스터 글자 보관 여부 확인 — 읽기 전용(대표 2026-12-23 "ADTEK 위치 오류를 공통 규칙으로 수정").
-- 실행: ops-run-sql.yml(병합 즉시 자동). 데이터 변경 없음.
-- 개인정보: 포스터 글자·사진 주소·글 주소·전화번호는 찍지 않는다(글자 수만). 공개된 회사 장소 이름·주소만.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select 'A 핀 · ' || w.job_id || ' · ' || coalesce(w.raw_address, '-') || ' · ' || coalesce(w.point_kind, '-') || ' · ' || coalesce(w.point_authority, '-') || ' · ' || coalesce(w.lat::text, '-') || ',' || coalesce(w.lng::text, '-') || ' · 근거 ' || coalesce(regexp_replace(w.point_evidence::text, '[0-9]{8,}', '#', 'g'), '-')
  from public.job_work_locations w where w.job_id in (8251, 8252, 8253) order by w.job_id;
select 'B 원문 · ' || left(a.name, 8) || ' · 글자 ' || length(coalesce(a.payload->>'source_text', '')) || ' · 사진 ' || coalesce(jsonb_array_length(case when jsonb_typeof(a.payload->'images') = 'array' then a.payload->'images' end), 0)
    || ' · 우리 저장소 사진 ' || (select count(*) from jsonb_array_elements_text(case when jsonb_typeof(a.payload->'images') = 'array' then a.payload->'images' else '[]'::jsonb end) i(v) where i.v like '%/storage/v1/object/%')
    || ' · 포스터 글자 ' || coalesce((select string_agg(length(p.value)::text, ',') from jsonb_each_text(case when jsonb_typeof(a.meta->'poster_reads') = 'object' then a.meta->'poster_reads' else '{}'::jsonb end) p), '없음')
    || ' · 포스터 글자 열쇠가 사진 칸과 같음 ' || (select count(*) from jsonb_object_keys(case when jsonb_typeof(a.meta->'poster_reads') = 'object' then a.meta->'poster_reads' else '{}'::jsonb end) k(v) where a.payload->'images' @> to_jsonb(k.v))
  from public.research_artifacts a
 where a.kind = 'crawl-source' and coalesce(a.payload->>'branch_location', '') = '' and a.payload->>'source_url' = (select j.source_url from public.local_jobs j where j.id = 8251);
select 'C 지도 결과 · ' || left(a.payload::text, 900)
  from public.research_artifacts a where a.kind = 'map-r1-query' and a.payload::text ilike '%adtek%' order by a.name limit 6;
