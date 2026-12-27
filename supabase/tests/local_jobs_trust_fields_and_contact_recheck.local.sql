-- 로컬 폐기용 PostgreSQL 전용(운영 접근 없음). 20261128120000 적용 뒤 실행 — 트리거·함수가 들어갔고 켜져 있는지만 확인.
-- 실제 동작(고객 권한 되돌림·관리자·서버 경로 그대로·정상 수정은 공개 유지)은 .pglite.test.mjs가 시험한다.
\set ON_ERROR_STOP 1
do $$
begin
  if not exists (select 1 from pg_trigger t where t.tgrelid = 'public.local_jobs'::regclass and t.tgname = 'trg_00_trust_fields_guard' and t.tgenabled = 'O' and not t.tgisinternal) then raise exception 'trust guard: 트리거가 없거나 꺼져 있음'; end if;
  if position('company_verified' in pg_get_functiondef('public.local_jobs_trust_fields_guard()'::regprocedure)) = 0 or position('is_admin' in pg_get_functiondef('public.local_jobs_trust_fields_guard()'::regprocedure)) = 0 then raise exception 'trust guard: 함수 본문이 기대와 다름'; end if;
  if position('job_contact_tokens' in pg_get_functiondef('public.enforce_job_inspect_current()'::regprocedure)) = 0 or position('inspect_hold' in pg_get_functiondef('public.enforce_job_inspect_current()'::regprocedure)) = 0 then raise exception 'inspect gate: 공개 후 중요 정보 변경 판정이 없음'; end if;
  if not (select p.prosecdef from pg_proc p where p.oid = 'public.enforce_job_inspect_current()'::regprocedure) then raise exception 'inspect gate: security definer가 아님(기존 성질 유지 실패)'; end if;
  if has_function_privilege('anon', 'public.job_contact_tokens(text)', 'execute') or has_function_privilege('anon', 'public.enforce_job_inspect_current()', 'execute') then raise exception '새·바뀐 함수를 anon이 실행할 수 있음'; end if;
end $$;
select 'PASS: local_jobs_trust_fields_and_contact_recheck local' as result;
