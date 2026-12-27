-- 운영 점검(읽기 전용): 판정 칸 쓰기 입구가 있고, 호출자 권한으로 돌며, 서버 키만 실행할 수 있다.
do $check$
begin
  if to_regprocedure('public.job_judgment_write(bigint, jsonb)') is null then raise exception 'job_judgment_write 없음(20261201100000 미적용)'; end if;
  if (select prosecdef from pg_proc where oid = 'public.job_judgment_write(bigint, jsonb)'::regprocedure) then raise exception 'job_judgment_write가 security definer임(호출자 권한이어야 함)'; end if;
  if has_function_privilege('anon', 'public.job_judgment_write(bigint, jsonb)', 'execute') or has_function_privilege('authenticated', 'public.job_judgment_write(bigint, jsonb)', 'execute')
  then raise exception 'job_judgment_write를 anon·authenticated가 실행할 수 있음'; end if;
  if not has_function_privilege('service_role', 'public.job_judgment_write(bigint, jsonb)', 'execute') then raise exception 'service_role 실행 권한 없음'; end if;
  raise notice 'job_judgment_write production check passed';
end $check$;
