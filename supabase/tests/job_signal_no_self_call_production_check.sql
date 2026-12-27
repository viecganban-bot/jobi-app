-- 운영 점검(읽기 전용, 데이터 쓰기 없음): 신호 트리거가 후처리 연결의 직업코드·분류 변경을 건너뛰고, 신호 출처 칸·하나뿐인 요청 함수가 적용됐다.
do $check$
declare src text;
begin
  select prosrc into src from pg_proc where oid = 'public.job_signal_from_job()'::regprocedure;
  if src not like '%application_name%job-ocr-check%' then raise exception 'job_signal_from_job에 자기 호출 제거가 없음(20261210110000 미적용)'; end if;
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'job_signal_queue' and column_name = 'last_source') then raise exception 'job_signal_queue.last_source 없음'; end if;
  if (select count(*) from pg_proc where proname = 'job_signal_request' and pronamespace = 'public'::regnamespace) <> 1 then raise exception 'job_signal_request가 하나가 아님'; end if;
  if has_function_privilege('anon', 'public.job_signal_request(text, text)', 'execute') or has_function_privilege('authenticated', 'public.job_signal_request(text, text)', 'execute') then raise exception 'anon·authenticated가 요청 함수를 실행할 수 있음'; end if;
  raise notice 'job_signal_no_self_call production check passed';
end $check$;
