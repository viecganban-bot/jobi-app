-- 회사 이름이 없어 못 올린 Zalo 글: 같은 전화번호를 쓴 다른 글·공고·회사 코드표에 회사 이름이 있는지 — 읽기 전용(대표 2026-12-24 "전화번호로 회사 못 찾아?").
-- 개인정보: 전화번호·원문·주소는 찍지 않는다(글 지문 앞자리·회사 이름·공고 번호·글 수만). 데이터 변경 없음.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with s as (
  select a.name, a.payload->>'source' as source, coalesce(nullif(btrim(a.payload->>'company'), ''), '') as company, coalesce(a.meta#>>'{history,-1,reason}', '') as reason,
         coalesce(btrim(a.payload->>'source_text'), '') || chr(10) || coalesce(p.txt, '') as txt
    from public.research_artifacts a
    left join lateral (select string_agg(e.value, chr(10) order by e.key) as txt
                         from jsonb_each_text(case when jsonb_typeof(a.meta->'poster_reads') = 'object' then a.meta->'poster_reads' else '{}'::jsonb end) e) p on true
   where a.kind = 'crawl-source'
), ph as (
  select distinct s.name, s.source, s.company, s.reason, md5(lower(regexp_replace(s.txt, '[[:space:]]+', ' ', 'g'))) as same, regexp_replace(regexp_replace(m[1], '[^0-9]', '', 'g'), '^84', '0') as phone
    from s cross join lateral regexp_matches(s.txt, '((?:[+]?84|0)[ .-]?(?:[1-9])(?:[ .-]?[0-9]){8})', 'g') m
), lost as (
  select min(name) as name, same, phone, count(*) as posts from ph where source = 'zalo' and reason = 'no_company_text' group by same, phone
)
select '글 ' || left(l.name, 8) || ' · 횟수 ' || l.posts
       || ' · 같은 번호 다른 글의 회사: ' || coalesce((select string_agg(distinct left(o.company, 60), ' | ') from ph o where o.phone = l.phone and o.same <> l.same and o.company <> ''), '없음')
       || ' · 같은 번호 이름 없는 다른 글: ' || coalesce((select string_agg(distinct left(o.name, 8), ',') from lost o where o.phone = l.phone and o.same <> l.same), '없음')
       || ' · 공고의 회사: ' || coalesce((select string_agg(distinct left(j.company, 60) || ' #' || j.id, ' | ') from public.local_jobs j where l.phone in (regexp_replace(coalesce(j.employer_phone, ''), '[^0-9]', '', 'g'), regexp_replace(coalesce(j.contact_zalo, ''), '[^0-9]', '', 'g'))), '없음')
       || ' · 회사 코드표: ' || coalesce((select string_agg(distinct left(n.raw_name, 60), ' | ') from public.job_company_phones cp join public.job_company_names n on n.company_id = cp.company_id where cp.phone = l.phone), '없음')
  from lost l order by l.posts desc, l.name;
