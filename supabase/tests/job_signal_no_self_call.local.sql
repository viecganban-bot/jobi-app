-- 20261210110000_job_signal_no_self_call.sql 실제 PostgreSQL 시험(폐기용 DB). 트리거 동작 전체는 job_signal_dispatch.pglite.test.mjs가 본다.
do $test$
begin
  perform public.job_signal_request('job-ocr-check.yml', 'job:insert');
  if (select last_source <> 'job:insert' or requested_at is null from public.job_signal_queue where workflow = 'job-ocr-check.yml') then raise exception '① 출처 기록 다름'; end if;
  perform public.job_signal_request('job-ocr-check.yml');
  if (select last_source is not null from public.job_signal_queue where workflow = 'job-ocr-check.yml') then raise exception '② 출처 없는 요청은 출처를 비움'; end if;
  if (select count(*) from pg_proc where proname = 'job_signal_request' and pronamespace = 'public'::regnamespace) <> 1 then raise exception '③ 요청 함수가 하나가 아님'; end if;
  if has_function_privilege('anon', 'public.job_signal_request(text, text)', 'execute') or has_function_privilege('authenticated', 'public.job_signal_request(text, text)', 'execute') then raise exception '④ 실행 권한 다름'; end if;
  if (select prosrc not like '%application_name%job-ocr-check%' from pg_proc where oid = 'public.job_signal_from_job()'::regprocedure) then raise exception '⑤ 자기 호출 조건 없음'; end if;
  delete from public.job_signal_queue where workflow = 'job-ocr-check.yml';
  raise notice 'job_signal_no_self_call local test: 5개 경우 통과';
end $test$;
