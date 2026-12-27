-- 시험 DB 전용(되돌림): 관리자만 지정·해제, 비로그인·일반 사용자는 읽기만, 다시 지정하면 맨 앞, 공고 삭제 때 같이 삭제.
\set ON_ERROR_STOP 1
begin;
insert into public.local_jobs(id, company, location) values (990001, 'Premium A', 'Bắc Ninh'), (990002, 'Premium B', 'Bắc Ninh');
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a1', true);
do $$
declare r text;
begin
  foreach r in array array['anon', 'authenticated'] loop
    execute format('set local role %I', r);
    begin perform public.admin_set_job_premium(990001, true); raise exception '% 이 유료 지정함', r; exception when insufficient_privilege then null; end;
    begin insert into public.job_premium(job_id) values (990001); raise exception '% 이 직접 씀', r; exception when insufficient_privilege then null; end;
    perform count(*) from public.job_premium;
    reset role;
  end loop;
  perform set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', true);
  set local role authenticated;
  perform public.admin_set_job_premium(990001, true);
  perform public.admin_set_job_premium(990001, true);
  begin perform public.admin_set_job_premium(999999999, true); raise exception '없는 공고가 지정됨' using errcode = 'ZZ001'; exception when raise_exception then null; end;
  begin insert into public.job_premium(job_id) values (990002); raise exception '관리자가 함수 밖에서 직접 씀'; exception when insufficient_privilege then null; end;
  reset role;
  if (select count(*) from public.job_premium) <> 1 then raise exception '지정 줄 수가 다름'; end if;
  if (select count(*) from public.admin_audit_logs where action = 'job.premium_on' and target_id = '990001') <> 1 then raise exception '기록이 한 번이 아님'; end if;
  perform public.admin_set_job_premium(990001, false);
  if (select count(*) from public.job_premium where ended_at is not null) <> 1 then raise exception '해제 안 됨(줄은 남고 끝난 시각이 있어야 함)'; end if;
  update public.job_premium set started_at = '2026-01-01';
  perform public.admin_set_job_premium(990001, true);
  if (select count(*) from public.job_premium where ended_at is null and started_at > '2026-01-02') <> 1 then raise exception '다시 지정하면 맨 앞이 되지 않음'; end if;
  perform public.admin_set_job_premium(990002, true);
  delete from public.local_jobs where id = 990002;
  if exists (select 1 from public.job_premium where job_id = 990002) then raise exception '지운 공고의 지정이 남음'; end if;
end $$;
rollback;
select 'PASS: job_premium local' as result;
