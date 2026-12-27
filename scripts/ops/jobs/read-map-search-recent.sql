-- 최근 지도 검색 저장분 확인 — 읽기 전용(대표 2026-12-12 "수집한 5건 전체의 원문과 시스템 처리 결과를 대조해라", 작업 그룹 #1503).
-- read-intake-source-compare 첫 실행(48935910421)에서 지도 검색 저장분이 오래된 것부터 60줄 상한에 걸려 1차 5건 시각대(12-11 23:42 UTC~) 줄이 잘렸다 — 그 부분만 새것부터 다시 읽는다.
-- 읽기 전용(데이터 변경 없음). 실행: ops-run-sql.yml(병합 즉시 자동 + master, Lee 계정 수동, name=read-map-search-recent). run-sql-plan이 읽기 전용 트랜잭션을 건다.
-- 대상: 최근 36시간에 저장된 지도 검색 결과(research_artifacts 종류 map-r1-query) — 날짜를 고정하지 않는다. 저장 열쇠 전체를 찍어 어떤 검색어였는지 코드의 검색어 만들기(해시)와 맞춰 본다.
-- 개인정보: 지도 업체 응답(업체 이름·주소·좌표)뿐이다. 전화 모양 숫자와 인터넷 주소는 가린다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '지도 검색 저장 ' || q.created_at || ' · ' || q.name || ' · '
       || left(regexp_replace(regexp_replace(q.payload::text, '([+]?84|0)[0-9]([ .-]?[0-9]){7,9}', '(번호)', 'g'), 'https?://[^ ]+', '(주소)', 'g'), 900)
  from public.research_artifacts q
 where q.kind = 'map-r1-query' and q.created_at >= now() - interval '36 hours'
 order by q.created_at desc
 limit 200;
select '지도 검색 저장 건수(최근 36시간) ' || count(*) || ' · 가장 최근 ' || coalesce(max(q.created_at)::text, '없음')
  from public.research_artifacts q
 where q.kind = 'map-r1-query' and q.created_at >= now() - interval '36 hours';
select '지도 검색 저장 전체 가장 최근 ' || coalesce(max(q.created_at)::text, '없음') from public.research_artifacts q where q.kind = 'map-r1-query';
