-- Zalo 보관 원문의 이름 순 자리 확인 — 읽기 전용(대표 2026-12-24 "4곳 정보 찾기": 위치를 찾은 회사 글을 저장 없는 다시 판정에 넣기 위해 묶음·번호가 필요).
-- 개인정보: 원문 글자·연락처·주소·사진 주소는 찍지 않는다(자리·지문 앞자리·사유 종류만). 데이터 변경 없음.
set transaction read only;
\pset tuples_only on
\pset format unaligned
with z as (
  select row_number() over (order by a.name) as pos, a.name, a.meta->>'text_sha256' as sha,
         coalesce(a.meta#>>'{history,-1,reason}', '-') as reason
    from public.research_artifacts a where a.kind = 'crawl-source' and a.payload->>'source' = 'zalo' and btrim(coalesce(a.payload->>'branch_location', '')) = ''
)
select '자리 ' || pos || ' · ' || left(name, 8) || ' · 지문 ' || left(coalesce(sha, '-'), 6) || ' · 사유 ' || left(regexp_replace(reason, '[0-9]{8,}', '#', 'g'), 40) from z order by pos;
