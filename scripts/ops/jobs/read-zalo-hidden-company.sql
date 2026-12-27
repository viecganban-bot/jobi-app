-- 회사 이름 없음으로 빠진 Zalo 글: 앞 조회가 가린 줄(연락처 줄)과 사진에 회사 이름이 있는지 — 읽기 전용(대표 2026-12-24 "원문에 아예 진짜 회사 이름이 없어?").
-- 개인정보: 전화·메일·사람 이름·사진 주소는 찍지 않는다. 가린 줄은 회사 낱말부터 60자만, 숫자는 #, 메일은 (메일). 데이터 변경 없음.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with z as (
  select a.name, coalesce(btrim(a.payload->>'source_text'), '') as body, coalesce(p.txt, '') as poster, coalesce(p.n, 0) as reads,
         coalesce(jsonb_array_length(case when jsonb_typeof(a.payload->'images') = 'array' then a.payload->'images' end), 0) as pics,
         coalesce(nullif(btrim(a.payload->>'source_text'), ''), p.txt, a.name) as txt
    from public.research_artifacts a
    left join lateral (select string_agg(e.value, chr(10) order by e.key) as txt, count(*) filter (where btrim(e.value) <> '') as n
                         from jsonb_each_text(case when jsonb_typeof(a.meta->'poster_reads') = 'object' then a.meta->'poster_reads' else '{}'::jsonb end) e) p on true
   where a.kind = 'crawl-source' and a.payload->>'source' = 'zalo' and a.meta->>'first_at' >= '2026-12-24T08' and a.meta#>>'{history,-1,reason}' = 'no_company_text'
), g as (
  select min(name) as name, count(*) as same, max(body) as body, max(poster) as poster, max(pics) as pics, max(reads) as reads from z group by md5(lower(regexp_replace(txt, '[[:space:]]+', ' ', 'g')))
)
select '글 ' || left(g.name, 8) || ' · 횟수 ' || g.same || ' · 사진 ' || g.pics || '장 · 읽은 사진 ' || g.reads || '장 · 가린 줄 ' || coalesce(h.n, 0) || '개 · 가린 줄의 회사 낱말: ' || coalesce(h.v, '없음')
  from g left join lateral (
    select count(*) as n, string_agg(left(regexp_replace(regexp_replace(substring(l.v from '(?i)((?:công ty|cty|tnhh|co[.,]* *ltd|jsc|tập đoàn|vina|việt nam|vietnam|factory|group|công nghệ|technology|electronic|公司|集团|有限|科技).*)'), '[^[:space:]]+@[^[:space:]]+', '(메일)', 'g'), '[0-9]', '#', 'g'), 60), ' / ' order by l.n) as v
      from regexp_split_to_table(g.body || chr(10) || g.poster, chr(10)) with ordinality l(v, n)
     where btrim(l.v) <> '' and (l.n > 60 or l.v ~* '(liên hệ|lh:|zalo|sđt|sdt|đt:|hotline|phone|tel|wechat|contact|mr[. ]|ms[. ]|mrs|miss|联系|电话|微信)' or l.v ~ '([0-9][ .-]?){8,}' or length(btrim(l.v)) > 100)) h on true
 order by g.same desc, g.name;
