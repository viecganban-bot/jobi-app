-- 2026-12-10 Muaban 단건 저장(공고 7610~7613, Jollibee Bắc Ninh 4개 지점) 뒤 지도 핀이 없어 비공개 — 위치 상태를 읽기만 한다(데이터 변경 없음, 원문·연락처는 찍지 않음).
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '공고 #' || id || ': active ' || coalesce(active::text, '없음') || ' · admin_hidden ' || coalesce(admin_hidden::text, '없음') || ' · publish_gate_reason ' || coalesce(publish_gate_reason, '없음') || ' · location ' || coalesce(location, '없음') from public.local_jobs where id between 7610 and 7613 order by id;
select '근무지 #' || job_id || ': ' || coalesce(raw_address, '없음') || ' · 좌표 ' || (lat is not null)::text from public.job_work_locations where job_id between 7610 and 7613 order by job_id;
select '위치 찾기 #' || job_id || ': state ' || coalesce(state, '없음') || ' · calls ' || coalesce(calls::text, '없음') || ' · failures ' || coalesce(failures::text, '없음') || ' · updated ' || coalesce(updated_at::text, '없음') || ' · result ' || coalesce(left(result::text, 200), '없음') from public.map_r1_location_jobs where job_id between 7610 and 7613 order by job_id;
select '못 찾음 #' || job_id || ': ' || coalesce(reason, '없음') from public.map_r1_unlocated where job_id between 7610 and 7613 order by job_id;
