-- 읽기 전용 운영 점검(데이터 변경 없음): 신뢰 정보 칸 보호 트리거와 공개 후 중요 정보 변경 판정이 적용됐고 기존 공개 게이트 성질(security definer·고객 실행 불가)이 그대로인지.
\set ON_ERROR_STOP 1
do $$
begin
  if not exists (select 1 from pg_trigger t where t.tgrelid = 'public.local_jobs'::regclass and t.tgname = 'trg_00_trust_fields_guard' and t.tgenabled = 'O' and not t.tgisinternal) then raise exception 'trust guard: 트리거가 없거나 꺼져 있음'; end if;
  if position('job_contact_tokens' in pg_get_functiondef('public.enforce_job_inspect_current()'::regprocedure)) = 0 then raise exception 'inspect gate: 공개 후 중요 정보 변경 판정이 없음'; end if;
  if position('job_inspect_content_hash' in pg_get_functiondef('public.enforce_job_inspect_current()'::regprocedure)) = 0 then raise exception 'inspect gate: 기존 공개 시작 검사(지문 대조)가 사라짐'; end if;
  if not (select p.prosecdef from pg_proc p where p.oid = 'public.enforce_job_inspect_current()'::regprocedure) then raise exception 'inspect gate: security definer가 아님'; end if;
  if has_function_privilege('anon', 'public.enforce_job_inspect_current()', 'execute') or has_function_privilege('authenticated', 'public.enforce_job_inspect_current()', 'execute') then raise exception 'inspect gate: 고객 권한이 실행할 수 있음'; end if;
end $$;
select 'PASS: local_jobs_trust_fields_and_contact_recheck production check' as result;
