-- 시험 DB 준비(폐기용, 운영 아님): CI 기본 틀(reference-location-fixed.sql)은 10-25 시점이라 옛 트리거가 아직 붙어 있다.
-- 운영처럼 20261026231445·20261028160000이 지운 트리거를 지운 상태로 맞추고, 지울 함수와 남길 표의 대역을 둔다.
drop trigger if exists trg_admin_remember_confirmed_location on public.job_location_candidates;
drop trigger if exists trg_admin_forget_confirmed_location_update on public.job_location_candidates;
drop trigger if exists trg_admin_forget_confirmed_location_delete on public.job_location_candidates;
drop trigger if exists trg_admin_remembered_jobs on public.local_jobs;
drop trigger if exists trg_admin_remembered_work_locations on public.job_work_locations;
drop trigger if exists trg_map_r1_block_unlocated on public.local_jobs;
create table if not exists public.map_r1_rejudge_marker (id int primary key default 1, since timestamptz not null default now());
create or replace function public.map_r1_block_unlocated_publish() returns trigger language plpgsql as $$begin return new; end$$;
create or replace function public.map_r1_claim_job(p_id bigint, p_lease uuid) returns setof bigint language sql as $$ select p_id $$;
create or replace function public.map_r1_rejudge_once() returns integer language sql as $$ select 0 $$;
do $$begin
 if to_regprocedure('public.admin_remember_confirmed_location()') is null then raise exception 'setup: fixture function missing'; end if;
end$$;
