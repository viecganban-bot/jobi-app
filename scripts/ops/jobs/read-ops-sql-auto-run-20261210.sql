-- 2026-12-10 승인 구조 개선 운영 검증 2차(PR #1494 뒤): 봇 병합 직후 읽기 전용 지정 SQL이 대표 개입 없이 자동 실행되는지 확인한다.
-- 내용: 근무일 원복 6건(revert-workdays-*-20261210)의 현재 근무일·공개 상태·직업분류를 읽기만 한다(데이터 변경 없음, 원문·연락처는 찍지 않음).
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '공고 #' || id || ': work_days ' || coalesce(work_days::text, '없음') || ' · active ' || coalesce(active::text, '없음') || ' · admin_hidden ' || coalesce(admin_hidden::text, '없음') || ' · occupation_code ' || coalesce(occupation_code, '없음') || ' · publish_gate_reason ' || coalesce(publish_gate_reason, '없음') from public.local_jobs where id in (5595, 5931, 7444, 7543, 7544, 7545) order by id;
