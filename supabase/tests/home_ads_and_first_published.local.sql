-- 시험 DB 전용(되돌림): 등급 지정·변경·해제, 예전 지정 유지, 처음 공개된 시각은 한 번만.
\set ON_ERROR_STOP 1
begin;
insert into public.local_jobs(id, company, location, active) values (980003, 'New draft', 'Bắc Ninh', false), (980004, 'New live', 'Bắc Ninh', true);
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-0000000000a1', true);
do $$
declare r text; before timestamptz;
begin
  if (select tier from public.job_premium where job_id = 980001) <> 'A' then raise exception '예전 지정이 A가 아님'; end if;
  if (select started_at from public.job_premium where job_id = 980001) <> '2026-12-22' then raise exception '예전 시작 시각이 바뀜'; end if;
  foreach r in array array['anon', 'authenticated'] loop
    execute format('set local role %I', r);
    begin perform public.admin_set_job_premium_tier(980001, 'B'); raise exception '% 이 등급 지정함', r; exception when insufficient_privilege then null; end;
    begin insert into public.job_first_published(job_id) values (980003); raise exception '% 이 공개 시각을 씀', r; exception when insufficient_privilege then null; end;
    begin update public.job_first_published set published_at = now(); raise exception '% 이 공개 시각을 고침', r; exception when insufficient_privilege then null; end;
    perform count(*) from public.job_first_published;
    reset role;
  end loop;
  perform set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', true);
  set local role authenticated;
  perform public.admin_set_job_premium_tier(980001, 'B');
  perform public.admin_set_job_premium_tier(980001, 'B');
  begin perform public.admin_set_job_premium_tier(980001, 'D'); raise exception '없는 등급이 지정됨' using errcode = 'ZZ001'; exception when raise_exception then null; end;
  begin perform public.admin_set_job_premium_tier(999999999, 'C'); raise exception '없는 공고가 지정됨' using errcode = 'ZZ001'; exception when raise_exception then null; end;
  perform public.admin_set_job_premium_tier(980004, 'C');
  perform public.admin_set_job_premium(980002, true);
  reset role;
  if (select tier || started_at::date from public.job_premium where job_id = 980001) <> 'B2026-12-22' then raise exception '등급만 바꿨는데 기간이 바뀌었거나 등급이 안 바뀜'; end if;
  if (select count(*) from public.admin_audit_logs where target_id = '980001' and metadata = '{"tier": "B"}') <> 1 then raise exception '같은 등급 재지정이 기록됨'; end if;
  if (select tier from public.job_premium where job_id = 980002) <> 'A' then raise exception '예전 함수 지정이 A가 아님'; end if;
  perform public.admin_set_job_premium_tier(980001, null);
  if (select tier from public.job_premium where job_id = 980001 and ended_at is not null) <> 'B' then raise exception '해제 뒤 줄·등급 이력이 안 남음'; end if;
  perform public.admin_set_job_premium(980001, true);
  if (select count(*) from public.job_premium where job_id = 980001 and tier = 'A' and ended_at is null and started_at > '2026-12-22 12:00') <> 1 then raise exception '다시 지정이 새로 시작하지 않음'; end if;

  -- 처음 공개된 시각
  if (select published_at from public.job_first_published where job_id = 980002) <> '2026-12-02' then raise exception '예전 비공개 공고를 등록 시각으로 채우지 않음'; end if;
  if exists (select 1 from public.job_first_published where job_id = 980003) then raise exception '비공개 새 공고가 공개로 기록됨'; end if;
  if not exists (select 1 from public.job_first_published where job_id = 980004 and published_at > now() - interval '1 minute') then raise exception '바로 공개된 공고가 기록 안 됨'; end if;
  update public.local_jobs set admin_hidden = true, active = true where id = 980003;
  if exists (select 1 from public.job_first_published where job_id = 980003) then raise exception '관리자 숨김 공고가 기록됨'; end if;
  update public.local_jobs set admin_hidden = false where id = 980003;
  if not exists (select 1 from public.job_first_published where job_id = 980003) then raise exception '공개되는 순간 기록 안 됨'; end if;
  update public.job_first_published set published_at = '2026-12-03' where job_id = 980003;
  update public.local_jobs set active = false where id = 980003;
  update public.local_jobs set active = true where id = 980003;
  select published_at into before from public.job_first_published where job_id = 980003;
  if before <> '2026-12-03' then raise exception '다시 공개했더니 처음 시각이 바뀜'; end if;
end $$;
rollback;
select 'PASS: home_ads_and_first_published local' as result;
