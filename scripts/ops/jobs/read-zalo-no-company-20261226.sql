-- 회사 이름 없음으로 못 올린 Zalo 글(2026-12-26)에 전화·주소가 있는지, 같은 번호의 다른 글·공고에 회사 이름이 있는지 — 읽기 전용(대표 2026-12-26 "전화 번호나 주소도 없나?").
-- 개인정보: 전화번호·메일·연락처 줄은 찍지 않고 숫자는 가린다. 데이터 변경 없음.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with s as (
  select a.name, a.payload->>'source' as source, coalesce(btrim(a.payload->>'company'), '') as company, coalesce(a.meta#>>'{history,-1,reason}', '') as reason, a.meta->>'first_at' as first_at,
         coalesce(btrim(a.payload->>'source_text'), '') as body, coalesce(p.txt, '') as poster
    from public.research_artifacts a
    left join lateral (select string_agg(e.value, chr(10) order by e.key) as txt
                         from jsonb_each_text(case when jsonb_typeof(a.meta->'poster_reads') = 'object' then a.meta->'poster_reads' else '{}'::jsonb end) e) p on true
   where a.kind = 'crawl-source'
), ph as (
  select distinct s.name, s.company, md5(lower(regexp_replace(s.body || s.poster, '[[:space:]]+', ' ', 'g'))) as same, regexp_replace(regexp_replace(m[1], '[^0-9]', '', 'g'), '^84', '0') as phone
    from s cross join lateral regexp_matches(s.body || chr(10) || s.poster, '((?:[+]?84|0)[ .-]?(?:[1-9])(?:[ .-]?[0-9]){8})', 'g') m
), l as (
  select * from s where source = 'zalo' and reason like '%no_company%' and first_at >= '2026-12-26T00:00'
)
select '글 ' || left(l.name, 8) || ' · ' || left(l.first_at, 16) || ' · ' || l.reason || ' · 본문 ' || length(l.body) || '자 · 사진 글자 ' || length(l.poster) || '자'
       || ' · 전화 ' || (case when exists (select 1 from ph where ph.name = l.name) then '있음' else '없음' end)
       || ' · 같은 번호 다른 글의 회사: ' || coalesce((select string_agg(distinct left(o.company, 60), ' | ') from ph x join ph o on o.phone = x.phone and o.same <> x.same and o.company <> '' where x.name = l.name), '없음')
       || ' · 같은 번호 공고의 회사: ' || coalesce((select string_agg(distinct left(j.company, 60) || ' #' || j.id, ' | ') from ph x join public.local_jobs j on x.phone in (regexp_replace(coalesce(j.employer_phone, ''), '[^0-9]', '', 'g'), regexp_replace(coalesce(j.contact_zalo, ''), '[^0-9]', '', 'g')) where x.name = l.name), '없음')
       || ' · 줄: ' || coalesce((select string_agg(left(regexp_replace(regexp_replace(btrim(t.v), '[^[:space:]]+@[^[:space:]]+', '(메일)', 'g'), '[0-9]', '#', 'g'), 160), ' / ' order by t.n)
             from regexp_split_to_table(l.body || chr(10) || l.poster, chr(10)) with ordinality t(v, n)
            where btrim(t.v) <> '' and t.n <= 60 and t.v !~* '(liên hệ|lh:|zalo|sđt|sdt|đt:|hotline|phone|tel|wechat|contact|mr[. ]|ms[. ]|mrs|miss|联系|电话|微信)' and t.v !~ '([0-9][ .-]?){8,}'), '-')
  from l order by l.first_at;
