-- 번역 기능 설계용 월별 신규 공고 분량 — 읽기 전용(대표 2026-12-13). read-translation-volume-20261213.sql의 월별 줄이 묶음 오류로 실행되지 않아 새 파일로 둠(고친 파일은 고치기로 판정).
-- 공고 수와 제목·설명 글자 수만 센다. 원문 글·연락처·원본 주소는 찍지 않는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '월별 신규 ' || m || ': 전체 ' || n || '건 · 공개 중 ' || a || '건 · 제목+설명 평균 ' || c || '자'
  from (select to_char(date_trunc('month', created_at), 'YYYY-MM') as m, count(*) as n, count(*) filter (where active is true) as a,
               round(avg(char_length(coalesce(title, '')) + char_length(coalesce(description, '')))) as c
          from public.local_jobs where created_at >= date_trunc('month', now()) - interval '3 months'
         group by date_trunc('month', created_at)) s
 order by m;
