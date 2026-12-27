-- 연락처 없음으로 보류된 Zalo 글에서 연락 낱말이 든 줄의 글자 모양 확인 — 읽기 전용(대표 2026-12-23 "잘로 크롤링 열어 다시"). 번호가 특수 글자로 적혀 놓쳤는지 본다.
-- 실행: ops-run-sql.yml(병합 즉시 자동). 데이터 변경 없음.
-- 개인정보: 이름·번호를 찍지 않는다. 연락 낱말만 그대로 두고 다른 글자는 a, 숫자는 9, 그 밖의 특수 글자는 문자 번호 앞부분(U+종류)만 찍는다(특수 숫자의 값은 드러나지 않게 16으로 나눈 값).
set transaction read only;
\pset tuples_only on
\pset format unaligned
with src as (
  select a.name, a.payload->>'source_text' as txt from public.research_artifacts a
   where a.kind = 'crawl-source' and a.payload->>'source' = 'zalo' and a.meta#>>'{history,-1,reason}' = 'no_contact'
), line as (
  select s.name, l.n, btrim(l.v) as v from src s, lateral regexp_split_to_table(s.txt, chr(10)) with ordinality l(v, n)
   where l.v ~* '(zalo|liên hệ|hotline|email|sđt|inbox)'
), tok as (
  select name, n, t.k, t.w from line, lateral regexp_split_to_table(v, '[[:space:]]+') with ordinality t(w, k)
), shape as (
  select name, n, k, case when lower(btrim(w, ' :.,-–()!/')) in ('zalo','liên','hệ','hotline','email','sđt','inbox','ib','qua','số','kết','bạn','link','cv','gửi') then lower(w)
    else (select string_agg(case when c between '0' and '9' and ascii(c) < 128 then '9' when c ~ '[A-Za-zÀ-ỹĐđ]' then 'a' when ascii(c) < 128 then c else '<U' || to_hex(ascii(c) / 16) || '>' end, '' order by i)
            from regexp_split_to_table(w, '') with ordinality x(c, i)) end as s from tok
)
select left(name, 8) || ' · ' || n || ': ' || left(string_agg(s, ' ' order by k), 260) from shape group by name, n order by name, n;
