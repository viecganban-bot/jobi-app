-- 시험 DB 준비(폐기용): 20261025160000이 만드는 신호 대기표와 예전 요청 함수만 흉내 낸다(pg_cron·pg_net·vault 없이).
create table if not exists public.job_signal_queue (workflow text primary key, requested_at timestamptz, sent_at timestamptz, last_status integer, last_request_id bigint);
create or replace function public.job_signal_request(p_workflow text) returns void language sql security definer set search_path = pg_catalog, public as $$
  insert into public.job_signal_queue(workflow, requested_at) values (p_workflow, now()) on conflict (workflow) do update set requested_at = now() $$;
