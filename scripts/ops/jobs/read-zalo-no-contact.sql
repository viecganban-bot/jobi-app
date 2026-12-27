-- 연락처 없음으로 보류된 최근 Zalo 글이 정말 연락처 없는 글인지 확인 — 읽기 전용(대표 2026-12-23 "잘로 크롤링 열어 다시" 뒤 첫 실행 5건 등록 0).
-- 실행: ops-run-sql.yml(병합 즉시 자동). 데이터 변경 없음.
-- 개인정보: 원문 글자·번호·사진 주소는 찍지 않는다. 글자 수·사진 수·연락 낱말이 있는지·숫자 묶음의 자릿수만 찍는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with src as (
  select a.name, coalesce(a.payload->>'source_text', '') as txt, coalesce(jsonb_array_length(case when jsonb_typeof(a.payload->'images') = 'array' then a.payload->'images' end), 0) as pics,
         a.meta#>>'{history,-1,reason}' as reason, a.meta->>'last_at' as last_at, a.meta->>'first_at' as first_at
    from public.research_artifacts a
   where a.kind = 'crawl-source' and a.payload->>'source' = 'zalo' and a.meta#>>'{history,-1,reason}' = 'no_contact'
)
select left(name, 8) || ' · 처음 ' || left(coalesce(first_at, '-'), 16) || ' · 글자 ' || length(txt) || ' · 줄 ' || (select count(*) from regexp_split_to_table(btrim(txt), chr(10))) || ' · 사진 ' || pics
       || ' · 연락 낱말 ' || coalesce((select string_agg(distinct lower(m[1]), ',') from regexp_matches(txt, '(zalo|liên hệ|lh|sđt|hotline|inbox|ib|cmt|comment|email|gmail|wechat|qr|link|http|联系|微信|电话)', 'gi') m), '-')
       || ' · 긴 숫자 자릿수 ' || coalesce((select string_agg(length(regexp_replace(m[1], '[^0-9]', '', 'g'))::text, ',') from regexp_matches(txt, '([0-9][0-9 .-]{5,}[0-9])', 'g') m), '-')
       || ' · 채용 낱말 ' || case when txt ~* '(tuyển|招聘|招)' then '있음' else '없음' end
  from src order by first_at desc nulls last limit 20;
