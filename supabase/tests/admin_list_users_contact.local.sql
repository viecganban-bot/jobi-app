-- 로컬 폐기용 PostgreSQL 전용(운영 접근 없음): 관리자 사용자 목록이 실제 가입자를 이메일·전화와 함께 모두 돌려주고
-- 시험용 예약 주소 계정만 시험 계정으로 표시하며, 관리자가 아니면 여전히 거부되는지 확인한다.
\set ON_ERROR_STOP 1
do $$
declare r record; n int;
begin
  perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000a1', true);
  perform set_config('request.jwt.claims', '{"app_metadata":{"role":"admin"}}', true);
  select count(*) into n from public.admin_list_users();
  if n <> 4 then raise exception 'admin_list_users: 관리자 제외 4명이어야 하는데 %명', n; end if;
  select * into r from public.admin_list_users() where user_id = '00000000-0000-0000-0000-0000000000b1';
  if r.email <> 'nguyen.van.a@gmail.com' or r.phone <> '84912345678' or r.is_test or r.last_sign_in_at is null or r.application_count <> 1 then
    raise exception 'admin_list_users: 실제 구직자 정보가 틀림 %', row_to_json(r); end if;
  select * into r from public.admin_list_users() where user_id = '00000000-0000-0000-0000-0000000000b2';
  if r.user_id is null or r.status <> 'active' or r.is_test or r.job_count <> 1 then
    raise exception 'admin_list_users: 상태 줄 없는 실제 고용주가 빠지거나 틀림 %', row_to_json(r); end if;
  select count(*) into n from public.admin_list_users() where is_test;
  if n <> 2 then raise exception 'admin_list_users: 시험 계정 2개여야 하는데 %개', n; end if;
  perform set_config('request.jwt.claims', '{"app_metadata":{}}', true);
  begin
    perform * from public.admin_list_users();
    raise exception 'admin_list_users: 관리자가 아닌데 목록을 받음';
  exception when insufficient_privilege then null;
  end;
end $$;
do $$ begin
  if has_function_privilege('anon', 'public.admin_list_users()', 'execute') then raise exception 'admin_list_users: anon이 실행 가능'; end if;
  if not has_function_privilege('authenticated', 'public.admin_list_users()', 'execute') then raise exception 'admin_list_users: authenticated가 못 씀'; end if;
  if not has_function_privilege('service_role', 'public.admin_list_users()', 'execute') then raise exception 'admin_list_users: service_role이 못 씀'; end if;
end $$;
select 'PASS: admin_list_users_contact local' as result;
