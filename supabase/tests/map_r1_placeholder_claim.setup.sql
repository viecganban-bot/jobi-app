-- 시험 DB 준비(폐기용): 운영 처리권 두 함수의 '미뤄진 줄 1시간 대기' 줄과 같은 모양의 대역.
do $$begin if not exists(select 1 from pg_roles where rolname='anon') then create role anon; end if; if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated; end if; end$$;
drop function if exists public.map_r1_claim_job_v2(bigint,uuid,boolean);
drop function if exists public.map_r1_claim_batch(integer,uuid);
drop table if exists public.map_r1_location_jobs cascade;
create table public.map_r1_location_jobs (job_id bigint primary key, state text, lease uuid, snapshot jsonb, search_key text,
 calls int not null default 0, failures int not null default 0, provider_result jsonb, updated_at timestamptz not null default now());
create or replace function public.map_r1_snapshot(p_id bigint) returns jsonb language sql stable as $$ select jsonb_build_object('location', location) from public.local_jobs where id=p_id $$;
create function public.map_r1_claim_job_v2(p_id bigint, p_lease uuid, p_force boolean) returns table(job_id bigint) language plpgsql as $f$
declare snap jsonb; r public.map_r1_location_jobs;
begin
  snap:=public.map_r1_snapshot(p_id);
  select * into r from public.map_r1_location_jobs s where s.job_id=p_id for update;
  if found then
    if r.snapshot=snap and r.state='done' and not p_force then return; end if;
    if r.snapshot=snap and r.state='deferred' and r.updated_at > now()-interval '1 hour' then return; end if;
  end if;
  return query select p_id;
end $f$;
create function public.map_r1_claim_batch(p_limit integer, p_lease uuid) returns table(job_id bigint) language plpgsql as $f$
declare snap jsonb; r public.map_r1_location_jobs; j record;
begin
  for j in select l.id from public.local_jobs l where l.id between 992001 and 992099 order by l.id loop
    snap:=public.map_r1_snapshot(j.id);
    select * into r from public.map_r1_location_jobs s where s.job_id=j.id for update;
    if found then
     if r.snapshot=snap and r.state='deferred' and r.updated_at > now()-interval '1 hour' then continue; end if;
    end if;
    job_id := j.id; return next;
  end loop;
end $f$;
revoke all on function public.map_r1_claim_job_v2(bigint,uuid,boolean), public.map_r1_claim_batch(integer,uuid) from public, anon, authenticated;
-- 992001 방금 등록된 자리표(찾은 적 없음) / 992002 방금 실제로 미뤄짐(한도) / 992003 두 시간 전 실제로 미뤄짐 / 992004 방금 끝남(done)
insert into public.local_jobs(id, company, location) values (992001,'A','a'),(992002,'B','b'),(992003,'C','c'),(992004,'D','d') on conflict (id) do nothing;
insert into public.map_r1_location_jobs(job_id,state,snapshot,provider_result,updated_at) values
 (992001,'deferred',jsonb_build_object('location','a'),null,now()),
 (992002,'deferred',jsonb_build_object('location','b'),jsonb_build_object('kind','unresolved','deferred',true,'evidence','google:quota'),now()),
 (992003,'deferred',jsonb_build_object('location','c'),jsonb_build_object('kind','unresolved','deferred',true,'evidence','google:quota'),now()-interval '2 hours'),
 (992004,'done',jsonb_build_object('location','d'),jsonb_build_object('kind','unresolved'),now());
