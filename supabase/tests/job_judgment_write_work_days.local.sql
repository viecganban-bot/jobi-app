-- 20261210100000_job_judgment_write_work_days.sql 실제 PostgreSQL 시험(폐기용 DB)
do $test$
declare n int;
begin
  insert into public.local_jobs (id, title, description, active, ocr_check) values (9402, 'A', 'cũ', true, '{"keep":1}');
  -- ① 근무일은 글자로 쓰고 다른 칸·기록은 그대로
  n := public.job_judgment_write(9402, '{"work_days":"làm 6 ngày/tuần","hours":"8h-17h"}');
  if n <> 1 or (select work_days <> 'làm 6 ngày/tuần' or hours <> '8h-17h' or description <> 'cũ' or ocr_check <> '{"keep":1}'::jsonb from public.local_jobs where id = 9402) then raise exception '① 근무일 쓰기 다름'; end if;
  -- ② 글자가 아니면 거부, 앞선 칸(복리후생 배열)은 그대로 받음
  begin perform public.job_judgment_write(9402, '{"work_days":6}'); raise exception '② 숫자 근무일을 받음'; exception when check_violation then null; end;
  perform public.job_judgment_write(9402, '{"benefit_tags":["Xăng xe"]}');
  if (select benefit_tags <> array['Xăng xe'] from public.local_jobs where id = 9402) then raise exception '② 앞선 칸 다름'; end if;
  -- ③ 실행 권한 그대로
  if has_function_privilege('anon', 'public.job_judgment_write(bigint, jsonb)', 'execute') or has_function_privilege('authenticated', 'public.job_judgment_write(bigint, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.job_judgment_write(bigint, jsonb)', 'execute') then raise exception '③ 실행 권한 다름'; end if;
  delete from public.local_jobs where id = 9402;
  raise notice 'job_judgment_write_work_days local test: 3개 경우 통과';
end $test$;
