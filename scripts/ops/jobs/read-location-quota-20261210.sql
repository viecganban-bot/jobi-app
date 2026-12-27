-- 2026-12-10 공고 7610~7613 위치 찾기가 외부 호출 0번으로 보류(deferred) — 외부 지도 월 한도·VietMap 하루 사용량·검색 기록을 읽기만 한다(데이터 변경 없음, 주소·키는 찍지 않음).
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '한도 ' || l.api || ': ' || coalesce(c.calls, 0) || ' / ' || l.monthly_limit from public.external_api_limits l left join public.external_api_calls c on c.api = l.api and c.month = date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh')::date order by l.api;
select '검색 기록 #' || job_id || ': calls ' || coalesce(calls::text, '없음') || ' · updated ' || coalesce(updated_at::text, '없음') from public.map_r1_search_history where job_id between 7610 and 7613 order by job_id;
select '위치 기록 #' || job_id || ': ' || left(coalesce(snapshot::text, '없음'), 300) from public.map_r1_location_jobs where job_id between 7610 and 7613 order by job_id;
