-- Facebook 보관 원문 47건 정답표(대표 2026-12-17 「기존 보관 원문을 활용한 읽기 전용 조회 1회만 허용」) 읽기 전용 조회.
-- 대상 = 다시 판정 도구(api/_lib/intake-runtime.mjs replaySources)와 같은 줄: crawl-source · 수집원 facebook · 지점 글자 없는 원래 글, 이름 순 번호(1~20 = facebook, 21~40 = facebook:2, 41~ = facebook:3).
-- 개인정보: 전화(0·84로 시작)·메일·링크 주소·숫자 7자리 이상은 가린다. 판정용으로 원문 줄은 그대로 보인다(공개 모집 글).
set transaction read only;
\pset tuples_only on
\pset format unaligned
with s as (select a.name, a.payload, a.meta, row_number() over (order by a.name) as n from public.research_artifacts a where a.kind = 'crawl-source' and a.payload->>'source' = 'facebook' and btrim(coalesce(a.payload->>'branch_location', '')) = '')
select '원문 ' || s.n || ' · ' || left(s.name, 8) || ' · 처음 ' || coalesce(s.meta->>'first_at', '-')
       || ' · 공고 ' || coalesce((select string_agg(distinct e->>'job_id', ',') from jsonb_array_elements(case when jsonb_typeof(s.meta->'history') = 'array' then s.meta->'history' else '[]'::jsonb end) e), '-')
       || ' · 제목 ' || left(regexp_replace(coalesce(s.payload->>'title', '-'), '[0-9]{7,}', '(숫자)', 'g'), 160)
       || ' · 회사 칸 ' || left(coalesce(s.payload->>'company', '-'), 80)
       || ' · 위치 칸 ' || left(regexp_replace(coalesce(s.payload->>'location', '-'), '[0-9]{7,}', '(숫자)', 'g'), 160)
       || ' · 원문 글자 ' || length(coalesce(s.payload->>'source_text', '')) || ' · 설명 글자 ' || length(coalesce(s.payload->>'description', ''))
       || ' · 사진 ' || (case when jsonb_typeof(s.payload->'images') = 'array' then jsonb_array_length(s.payload->'images') else 0 end)
       || ' · 페북 사진 ' || (select count(*) from jsonb_array_elements_text(case when jsonb_typeof(s.payload->'images') = 'array' then s.payload->'images' else '[]'::jsonb end) i where i like '%fbcdn%')
       || ' · 우리 저장소 사진 ' || (select count(*) from jsonb_array_elements_text(case when jsonb_typeof(s.payload->'images') = 'array' then s.payload->'images' else '[]'::jsonb end) i where i like 'facebook/%' or i like '%/storage/v1/%')
       || ' · 원문 칸 ' || coalesce((select string_agg(k, ',' order by k) from jsonb_object_keys(case when jsonb_typeof(s.payload) = 'object' then s.payload else '{}'::jsonb end) k), '-')
       || ' · 기록 칸 ' || coalesce((select string_agg(k, ',' order by k) from jsonb_object_keys(case when jsonb_typeof(s.meta) = 'object' then s.meta else '{}'::jsonb end) k), '-')
  from s order by s.n;
with s as (select a.name, a.payload, row_number() over (order by a.name) as n from public.research_artifacts a where a.kind = 'crawl-source' and a.payload->>'source' = 'facebook' and btrim(coalesce(a.payload->>'branch_location', '')) = ''),
     m as (select s.n, regexp_replace(regexp_replace(regexp_replace(regexp_replace(coalesce(nullif(s.payload->>'source_text', ''), s.payload->>'description', ''), '(?:[+]?84|0)[ .-]?[1-9](?:[ .-]?[0-9]){7,9}', '(번호)', 'g'), '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}', '(메일)', 'g'), 'https?://[^ ]+', '(주소)', 'g'), '[0-9]{7,}', '(숫자)', 'g') as body from s)
select '글 ' || m.n || '.' || l.k || ' ' || left(btrim(l.line), 400)
  from m, regexp_split_to_table(m.body, chr(10)) with ordinality l(line, k)
 where btrim(l.line) <> '' and l.k <= 150
 order by m.n, l.k;
with s as (select a.payload, a.meta, row_number() over (order by a.name) as n from public.research_artifacts a where a.kind = 'crawl-source' and a.payload->>'source' = 'facebook' and btrim(coalesce(a.payload->>'branch_location', '')) = ''),
     ids as (select distinct s.n, (e->>'job_id')::bigint as id from s, jsonb_array_elements(case when jsonb_typeof(s.meta->'history') = 'array' then s.meta->'history' else '[]'::jsonb end) e where coalesce(e->>'job_id', '') <> '' and translate(e->>'job_id', '0123456789', '') = '')
select '공고 ' || ids.n || ' · #' || j.id || ' · 공개 ' || j.active || ' · 숨김 ' || j.admin_hidden
       || ' · 회사 ' || left(coalesce(j.company, '-'), 80) || ' · 위치 ' || left(regexp_replace(coalesce(j.location, '-'), '[0-9]{7,}', '(숫자)', 'g'), 160)
       || ' · 직업 ' || coalesce(j.occupation_code, '-') || ' · 포스터 글자 ' || length(coalesce(j.ocr_text, ''))
       || ' · 대표 사진 ' || (case when coalesce(j.image_url, '') = '' then '-' when j.image_url like '%fbcdn%' then '페북' when j.image_url like '%/storage/v1/%' then '우리 저장소' else '그 밖' end)
  from ids join public.local_jobs j on j.id = ids.id
 order by ids.n, j.id;
with s as (select a.meta, row_number() over (order by a.name) as n from public.research_artifacts a where a.kind = 'crawl-source' and a.payload->>'source' = 'facebook' and btrim(coalesce(a.payload->>'branch_location', '')) = ''),
     ids as (select s.n, min((e->>'job_id')::bigint) as id from s, jsonb_array_elements(case when jsonb_typeof(s.meta->'history') = 'array' then s.meta->'history' else '[]'::jsonb end) e where coalesce(e->>'job_id', '') <> '' and translate(e->>'job_id', '0123456789', '') = '' group by s.n),
     p as (select ids.n, j.id, regexp_replace(regexp_replace(regexp_replace(coalesce(j.ocr_text, ''), '(?:[+]?84|0)[ .-]?[1-9](?:[ .-]?[0-9]){7,9}', '(번호)', 'g'), '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+[.][A-Za-z]{2,}', '(메일)', 'g'), '[0-9]{7,}', '(숫자)', 'g') as body from ids join public.local_jobs j on j.id = ids.id)
select '포스터 ' || p.n || ' · #' || p.id || '.' || l.k || ' ' || left(btrim(l.line), 300)
  from p, regexp_split_to_table(p.body, chr(10)) with ordinality l(line, k)
 where btrim(l.line) <> '' and l.k <= 60
 order by p.n, l.k;
with s as (select a.payload, row_number() over (order by a.name) as n from public.research_artifacts a where a.kind = 'crawl-source' and a.payload->>'source' = 'facebook' and btrim(coalesce(a.payload->>'branch_location', '')) = '')
select '보류함 ' || s.n || ' · ' || coalesce(h.meta->>'status', '-') || ' · 사진 ' || (case when jsonb_typeof(h.payload->'images') = 'array' then jsonb_array_length(h.payload->'images') else 0 end)
       || ' · 페북 사진 ' || (select count(*) from jsonb_array_elements_text(case when jsonb_typeof(h.payload->'images') = 'array' then h.payload->'images' else '[]'::jsonb end) i where i like '%fbcdn%')
       || ' · 원문 칸 ' || coalesce((select string_agg(k, ',' order by k) from jsonb_object_keys(case when jsonb_typeof(h.payload) = 'object' then h.payload else '{}'::jsonb end) k), '-')
       || ' · ' || left(regexp_replace(regexp_replace((h.meta - 'history')::text, '(?:[+]?84|0)[ .-]?[1-9](?:[ .-]?[0-9]){7,9}', '(번호)', 'g'), '[0-9]{7,}', '(숫자)', 'g'), 700)
  from s join public.research_artifacts h on h.kind = 'location-hold' and h.payload->>'source_url' = s.payload->>'source_url'
 order by s.n, h.name;
