-- 번역 기능 설계용 분량 조회 — 읽기 전용(대표 2026-12-13 "번역 비용 월 $100 이내 추정은 실제 근거로 확인하라"). 구현 없음.
-- 공고 수(공개 중·월별 신규)와 자유 서술 칸(제목·상세 설명) 글자 수만 센다. 원문 글·연락처·원본 주소는 찍지 않는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '공개 중 공고 ' || count(*) || '건 · 제목 평균 ' || round(avg(char_length(coalesce(title, '')))) || '자 · 설명 평균 ' || round(avg(char_length(coalesce(description, '')))) || '자 · 설명 90% ' || coalesce(percentile_cont(0.9) within group (order by char_length(coalesce(description, '')))::int, 0) || '자 · 설명 최대 ' || coalesce(max(char_length(coalesce(description, ''))), 0) || '자 · 제목+설명 합계 ' || coalesce(sum(char_length(coalesce(title, '')) + char_length(coalesce(description, ''))), 0) || '자'
  from public.local_jobs where active is true and coalesce(admin_hidden, false) = false;
select '월별 신규 ' || to_char(date_trunc('month', created_at), 'YYYY-MM') || ': 전체 ' || count(*) || '건 · 공개 중 ' || count(*) filter (where active is true) || '건 · 제목+설명 평균 ' || round(avg(char_length(coalesce(title, '')) + char_length(coalesce(description, '')))) || '자'
  from public.local_jobs where created_at >= date_trunc('month', now()) - interval '3 months' group by 1 order by 1;
