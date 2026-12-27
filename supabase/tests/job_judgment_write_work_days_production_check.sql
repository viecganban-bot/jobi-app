-- 운영 점검(읽기 전용, 데이터 쓰기 없음): 판정 칸 입구가 work_days를 받고 호출자 권한·서버 키만 그대로다.
do $check$
declare src text;
begin
  select prosrc into src from pg_proc where oid = 'public.job_judgment_write(bigint, jsonb)'::regprocedure;
  if src not like '%"work_days":"string"%' then raise exception 'job_judgment_write가 work_days를 아직 받지 않음(20261210100000 미적용)'; end if;
  if (select prosecdef from pg_proc where oid = 'public.job_judgment_write(bigint, jsonb)'::regprocedure) then raise exception 'security definer임(호출자 권한이어야 함)'; end if;
  if has_function_privilege('anon', 'public.job_judgment_write(bigint, jsonb)', 'execute') or has_function_privilege('authenticated', 'public.job_judgment_write(bigint, jsonb)', 'execute')
  then raise exception 'anon·authenticated가 실행할 수 있음'; end if;
  if not has_function_privilege('service_role', 'public.job_judgment_write(bigint, jsonb)', 'execute') then raise exception 'service_role 실행 권한 없음'; end if;
  raise notice 'job_judgment_write_work_days production check passed';
end $check$;
