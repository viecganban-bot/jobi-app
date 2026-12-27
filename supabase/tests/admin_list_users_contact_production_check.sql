-- 읽기 전용 점검(데이터 변경 없음): 관리자 사용자 목록 함수가 이메일·전화·최근 로그인·시험 계정 칸을 돌려주고,
-- 비로그인(anon)은 실행할 수 없으며 로그인 세션(authenticated)·서버(service_role)는 그대로 실행할 수 있는지.
\set ON_ERROR_STOP 1
do $$
declare res text := pg_get_function_result('public.admin_list_users()'::regprocedure);
begin
  if res !~ 'email text' or res !~ 'phone text' or res !~ 'last_sign_in_at timestamp with time zone' or res !~ 'is_test boolean' then
    raise exception 'admin_list_users: 새 칸이 없음 — %', res; end if;
  if has_function_privilege('anon', 'public.admin_list_users()', 'execute') then raise exception 'admin_list_users: anon이 실행 가능'; end if;
  if not has_function_privilege('authenticated', 'public.admin_list_users()', 'execute') then raise exception 'admin_list_users: authenticated가 못 씀'; end if;
  if not has_function_privilege('service_role', 'public.admin_list_users()', 'execute') then raise exception 'admin_list_users: service_role이 못 씀'; end if;
end $$;
select 'PASS: admin_list_users_contact production check' as result;
