-- 회사 이름 없음으로 빠진 최근 Zalo 글에 회사 이름이 정말 없는지 확인 — 읽기 전용(대표 2026-12-23 "잘로 크롤링 열어 다시").
-- 실행: ops-run-sql.yml(병합 즉시 자동). 데이터 변경 없음.
-- 개인정보: 글 전체·사진 주소·원본 주소는 찍지 않는다. 회사·근무지 낱말이 든 줄만 100자까지, 숫자는 모두 #, 메일은 (메일)로 가리고 연락 낱말이 든 줄은 뺀다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with src as (
  select a.name, a.payload->>'source_text' as txt, a.meta->>'last_at' as last_at, coalesce(jsonb_array_length(case when jsonb_typeof(a.payload->'images') = 'array' then a.payload->'images' end), 0) as pics
    from public.research_artifacts a
   where a.kind = 'crawl-source' and a.payload->>'source' = 'zalo' and a.meta#>>'{history,-1,reason}' like 'no_company%' and length(coalesce(a.payload->>'source_text', '')) > 0
), line as (
  select s.name, l.n, left(regexp_replace(regexp_replace(btrim(l.v), '[^[:space:]]+@[^[:space:]]+', '(메일)', 'g'), '[0-9]', '#', 'g'), 100) as v
    from src s, lateral regexp_split_to_table(s.txt, chr(10)) with ordinality l(v, n)
   where l.v ~* '(công ty|cty|tnhh|ltd|jsc|corp|tập đoàn|nhà máy|vina|kcn|địa điểm|địa chỉ|làm việc tại|公司|集团|有限|科技)' and l.v !~* '(zalo|liên hệ|hotline|sđt|email|inbox|mr|ms)'
)
select left(s.name, 8) || ' · ' || left(coalesce(s.last_at, '-'), 16) || ' · 글자 ' || length(s.txt) || ' · 사진 ' || s.pics || ' · ' || coalesce((select string_agg(l.v, ' / ' order by l.n) from line l where l.name = s.name), '회사 낱말 줄 없음')
  from src s order by s.last_at desc nulls last limit 30;
