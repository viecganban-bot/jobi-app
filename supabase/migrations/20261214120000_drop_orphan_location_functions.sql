-- 쓰지 않는 옛 위치 함수 정리(함수 정의만 지움 — 표·데이터·권한 줄 변경 없음).
-- 근거(저장소 전체 grep: api/·src/·scripts/·crawler/·supabase/tests/·.github/·다른 migration 함수 본문·트리거에 호출 없음):
--  ① admin_remember_confirmed_location / admin_apply_remembered_to_new_job / admin_apply_remembered_to_work_location / admin_forget_confirmed_location
--     — 트리거 전용 함수. 트리거는 20261026231445_location_single_source.sql에서 지웠다(위치 원본 = job_work_locations 쓰기 함수 하나).
--  ② map_r1_block_unlocated_publish — 트리거 전용. 트리거는 20261028160000_ingest_gateway.sql에서 지웠다.
--  ③ map_r1_claim_job(bigint,uuid) — 옛 Vercel 코드용으로 남겼던 1판(20261020070000 주석). 지금 코드는 map_r1_claim_job_v2만 부른다.
--  ④ map_r1_rejudge_once — 한 번만 도는 다시 판정 예약용(끝나면 스스로 예약을 지움). 예약이 남아 있으면 같이 지운다. 표 map_r1_rejudge_marker는 그대로 둔다.
-- CASCADE를 쓰지 않는다: 아직 어떤 트리거·함수가 기대고 있으면 PostgreSQL이 거절해 전체가 취소된다.
begin;
do $$begin
 if to_regclass('cron.job') is not null then
  execute 'select cron.unschedule(jobid) from cron.job where jobname = ''map-r1-rejudge-once''';
 end if;
end$$;
drop function if exists public.admin_remember_confirmed_location();
drop function if exists public.admin_apply_remembered_to_new_job();
drop function if exists public.admin_apply_remembered_to_work_location();
drop function if exists public.admin_forget_confirmed_location();
drop function if exists public.map_r1_block_unlocated_publish();
drop function if exists public.map_r1_claim_job(bigint, uuid);
drop function if exists public.map_r1_rejudge_once();
commit;
