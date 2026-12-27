-- 운영 점검(읽기 전용, 데이터 쓰기 없음): 신호 트리거가 후처리 트랜잭션 표지(jobi.result_writer)로 자기 쓰기를 알아본다(20261210120000).
do $check$
declare src text;
begin
  select prosrc into src from pg_proc where oid = 'public.job_signal_from_job()'::regprocedure;
  if src not like '%jobi.result_writer%job-ocr-check%' then raise exception 'job_signal_from_job에 후처리 표지 조건이 없음(20261210120000 미적용)'; end if;
  if src not like '%job:result_by_other%' or src not like '%job:input%' or src not like '%job:insert%' then raise exception 'job_signal_from_job 신호 출처 기록이 빠짐'; end if;
  raise notice 'job_signal_result_writer_marker production check passed';
end $check$;
