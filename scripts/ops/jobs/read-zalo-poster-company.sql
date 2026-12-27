-- Zalo 포스터에서 읽은 글자에 회사 이름이 있는지 확인 — 읽기 전용(대표 2026-12-23 "포스터에 이름 없는 경우는 거의 없다, 다시 찾아봐").
-- 배경: 첫 실제 저장 25건 중 17건이 회사 이름 없음(no_company_text)으로 빠졌다. 받는 곳은 사진에서 읽은 글자를 원본 이력(crawl-source, meta.poster_reads)에 남긴다.
-- 실행: ops-run-sql.yml(병합 즉시 자동). run-sql-plan이 읽기 전용 트랜잭션을 건다. 데이터 변경 없음.
-- 개인정보: 글 전체·사진 주소·원본 주소는 찍지 않는다. 앞 네 줄과 회사 낱말이 든 줄만, 숫자는 모두 #, 메일은 (메일)로 가린다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with src as (
  select a.name, coalesce(a.meta#>>'{history,-1,reason}', a.meta#>>'{history,-1,outcome}', '-') as reason,
         length(coalesce(a.payload->>'source_text', '')) as body_len, p.ord as photo, p.txt
    from public.research_artifacts a
    left join lateral (select row_number() over () as ord, e.value as txt
                         from jsonb_each_text(case when jsonb_typeof(a.meta->'poster_reads') = 'object' then a.meta->'poster_reads' else '{}'::jsonb end) e) p on true
   where a.kind = 'crawl-source' and a.payload->>'source' = 'zalo'
), line as (
  select s.name, s.photo, l.n, left(regexp_replace(regexp_replace(btrim(l.v), '[^[:space:]]+@[^[:space:]]+', '(메일)', 'g'), '[0-9]', '#', 'g'), 110) as v
    from src s, lateral regexp_split_to_table(coalesce(s.txt, ''), chr(10)) with ordinality l(v, n)
   where btrim(l.v) <> ''
), pick as (
  select name, photo, n, v, row_number() over (partition by name, photo order by n) as k,
         v ~* '(công ty|cty|tnhh|ltd|jsc|corp|group|tập đoàn|nhà máy|vina|technology|electronics|公司|集团|集團|有限|科技|工厂)' as co
    from line
)
select left(s.name, 8) || ' · 사유 ' || left(s.reason, 40) || ' · 본문 ' || s.body_len || '자 · 사진 ' || coalesce(s.photo::text, '없음') || ' · 읽은 글자 ' || length(coalesce(s.txt, ''))
       || '자 · 못 읽음 표시 ' || (length(coalesce(s.txt, '')) - length(replace(coalesce(s.txt, ''), '[?]', ''))) / 3
       || coalesce(' · 앞 줄: ' || (select string_agg(p.v, ' / ' order by p.n) from pick p where p.name = s.name and p.photo = s.photo and p.k <= 4), '')
       || coalesce(' · 회사 낱말 줄: ' || (select string_agg(p.v, ' / ' order by p.n) from pick p where p.name = s.name and p.photo = s.photo and p.k > 4 and p.co), ' · 회사 낱말 줄 없음')
  from src s
 order by s.name, s.photo;
