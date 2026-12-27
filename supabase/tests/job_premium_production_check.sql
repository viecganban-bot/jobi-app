-- 읽기 전용 점검(데이터 변경 없음): 유료 지정 표는 누구나 읽기만, 쓰기는 관리자 함수로만.
\set ON_ERROR_STOP 1
do $$
declare r text; p text;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.job_premium'::regclass) then raise exception 'job_premium: RLS 꺼짐'; end if;
  foreach r in array array['anon', 'authenticated'] loop
    if not has_table_privilege(r, 'public.job_premium', 'select') then raise exception 'job_premium: % 읽기 불가', r; end if;
    foreach p in array array['insert', 'update', 'delete', 'truncate'] loop
      if has_table_privilege(r, 'public.job_premium', p) then raise exception 'job_premium: % 이 % 가능', r, p; end if;
    end loop;
  end loop;
  if has_function_privilege('anon', 'public.admin_set_job_premium(bigint,boolean)', 'execute') then raise exception 'job_premium: 비로그인이 지정 함수 실행 가능'; end if;
  if not has_function_privilege('authenticated', 'public.admin_set_job_premium(bigint,boolean)', 'execute') then raise exception 'job_premium: 관리자 화면이 함수를 못 부름'; end if;
  if position('require_admin' in pg_get_functiondef('public.admin_set_job_premium(bigint,boolean)'::regprocedure)) = 0 then raise exception 'job_premium: 관리자 확인이 없음'; end if;
end $$;
select 'PASS: job_premium production check' as result;
