-- 20261215120000_photo_class.sql 시험(폐기용 DB): 새 칸은 null로 시작하고, 모양이 틀린 값은 거부되고, 공개 조회만 열려 있으며,
-- 판정 칸 입구가 photo_class(객체)만 받고 only_if_no_photo_class로 덮어쓰기를 막는다.
do $t$
declare ok boolean;
begin
  insert into public.local_jobs (id, title, description, active, ocr_check) values (9403, 'A', 'cũ', true, '{"keep":1}');
  if (select photo_class from public.local_jobs where id = 9403) is not null then raise exception '1: new column must start as null'; end if;
  -- 2) 입구로 쓰기, 다른 칸·기록은 그대로
  if public.job_judgment_write(9403, '{"photo_class":{"env":"nha_may_nhua","product":null,"v":1}}') <> 1 then raise exception '2: write'; end if;
  if (select photo_class->>'env' <> 'nha_may_nhua' or description <> 'cũ' or ocr_check <> '{"keep":1}'::jsonb from public.local_jobs where id = 9403) then raise exception '2b: stored value or other columns differ'; end if;
  -- 3) 이미 분류된 줄은 only_if_no_photo_class로 덮어쓰지 않음
  if public.job_judgment_write(9403, '{"photo_class":{"env":"cafe","product":null,"v":1},"only_if_no_photo_class":true}') <> 0 then raise exception '3: must not overwrite'; end if;
  if (select photo_class->>'env' from public.local_jobs where id = 9403) <> 'nha_may_nhua' then raise exception '3b: value changed'; end if;
  if public.job_judgment_write(9403, '{"photo_class":{"env":"cafe","product":null,"v":1}}') <> 0 then raise exception 'implicit overwrite'; end if;
  -- 모양 검사는 이미 분류된 공고의 쓰기 보호와 별개로 시험한다.
  update public.local_jobs set photo_class = null where id = 9403;
  ok := false; begin update public.local_jobs set photo_class = '{"env":"cafe","product":null,"v":1,"evidence":"private"}' where id = 9403; exception when check_violation then ok := true; end;
  if not ok then raise exception 'raw evidence must not be public'; end if;
  update public.local_jobs set admin_hidden = true where id = 9403;
  if public.job_judgment_write(9403, '{"photo_class":{"env":"cafe","product":null,"v":1}}') <> 0 then raise exception 'admin hidden'; end if;
  update public.local_jobs set admin_hidden = false where id = 9403;
  -- 4) 객체가 아닌 값·모양이 틀린 값은 거부
  ok := false; begin perform public.job_judgment_write(9403, '{"photo_class":"nha_may"}'); exception when check_violation then ok := true; end;
  if not ok then raise exception '4: string must be rejected'; end if;
  ok := false; begin perform public.job_judgment_write(9403, '{"photo_class":{"env":"cafe","v":2}}'); exception when check_violation then ok := true; end;
  if not ok then raise exception '4b: wrong version must be rejected by shape check'; end if;
  -- 5) 공개 조회만
  if not has_column_privilege('anon', 'public.local_jobs', 'photo_class', 'select') or not has_column_privilege('authenticated', 'public.local_jobs', 'photo_class', 'select') then raise exception '5: public read missing'; end if;
  if has_column_privilege('anon', 'public.local_jobs', 'photo_class', 'update') or has_column_privilege('authenticated', 'public.local_jobs', 'photo_class', 'update') then raise exception '5b: public update must not be allowed'; end if;
  -- 6) 실행 권한 그대로
  if has_function_privilege('anon', 'public.job_judgment_write(bigint, jsonb)', 'execute') or not has_function_privilege('service_role', 'public.job_judgment_write(bigint, jsonb)', 'execute') then raise exception '6: execute privilege'; end if;
  delete from public.local_jobs where id = 9403;
  raise notice 'photo_class local test passed';
end $t$;
