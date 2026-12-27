-- 회사 이름 없음으로 빠진 Zalo 글을 같은 글자끼리 한 번만 모아 나머지 줄까지 확인 — 읽기 전용(대표 2026-12-23 "다시 한번 찾아봐").
-- 배경: read-zalo-poster-company 결과, 포스터 때문에 빠진 15건은 읽은 글자 수가 같은 포스터 4장이 여러 방에 되풀이된 것으로 보인다. 회사 낱말(CÔNG TY 등)이 든 줄은 없었다 — 낱말 없이 이름만 적힌 줄이 있는지 본다.
-- 실행: ops-run-sql.yml(병합 즉시 자동). 데이터 변경 없음.
-- 개인정보: 연락처·담당자 줄과 긴 숫자가 든 줄은 빼고, 남은 줄도 숫자는 #, 메일은 (메일)로 가린다. 사진 주소·원본 주소는 찍지 않는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with src as (
  select a.name, coalesce(nullif(btrim(a.payload->>'source_text'), ''), p.txt) as txt, p.txt is not null as poster
    from public.research_artifacts a
    left join lateral (select string_agg(e.value, chr(10)) as txt
                         from jsonb_each_text(case when jsonb_typeof(a.meta->'poster_reads') = 'object' then a.meta->'poster_reads' else '{}'::jsonb end) e) p on true
   where a.kind = 'crawl-source' and a.payload->>'source' = 'zalo' and a.meta#>>'{history,-1,reason}' = 'no_company_text'
), one as (
  select min(name) as name, count(*) as same, bool_or(poster) as poster, min(txt) as txt from src where txt is not null group by length(txt), left(txt, 60)
)
select left(o.name, 8) || ' · ' || case when o.poster then '포스터' else '글' end || ' · 같은 글 ' || o.same || '건 · '
       || (select string_agg(left(regexp_replace(regexp_replace(btrim(l.v), '[^[:space:]]+@[^[:space:]]+', '(메일)', 'g'), '[0-9]', '#', 'g'), 90), ' / ' order by l.n)
             from regexp_split_to_table(o.txt, chr(10)) with ordinality l(v, n)
            where btrim(l.v) <> '' and l.v !~* '(liên hệ|lh:|zalo|sđt|sdt|đt:|hotline|phone|tel|wechat|contact|mr[. ]|ms[. ]|mrs|miss|联系|电话|微信)' and l.v !~ '([0-9][ .-]?){8,}')
  from one o
 order by o.same desc, o.name;
