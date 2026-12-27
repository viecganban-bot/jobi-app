-- 20261201120000_job_judgment_write_fill_benefits.sql 실제 PostgreSQL 시험(폐기용 DB)
do $test$
declare n int;
begin
  insert into public.local_jobs (id, title, description, active, ocr_check) values (9401, 'A', 'cũ', true, '{"keep":1}');
  -- ① 상세요강 다시 만들기: 글·근무시간·교대와 detail_fill 기록을 한 문장으로, 다른 판정 기록은 그대로
  n := public.job_judgment_write(9401, '{"description":"mới","hours":"8h-17h","shift_type":"rotating","rotating_shifts":2,"merge":{"detail_fill":{"hash":"h1"}}}');
  if n <> 1 or (select description <> 'mới' or hours <> '8h-17h' or shift_type <> 'rotating' or rotating_shifts <> 2
                  or ocr_check <> '{"keep":1,"detail_fill":{"hash":"h1"}}'::jsonb from public.local_jobs where id = 9401) then raise exception '① 상세요강 쓰기 다름'; end if;
  -- ② 관리자가 고른 복리후생 반영: benefit_tags(글자 배열)와 lee_benefits 기록
  perform public.job_judgment_write(9401, '{"benefit_tags":["Xăng xe","Chuyên cần"],"merge":{"lee_benefits":[{"line":"x","code":"fuel","decided_by":"lee"}]}}');
  if (select benefit_tags <> array['Xăng xe','Chuyên cần'] or ocr_check->'lee_benefits'->0->>'code' <> 'fuel' from public.local_jobs where id = 9401) then raise exception '② 복리후생 반영 다름'; end if;
  -- ③ 모양이 틀리면 거부: 글자가 아닌 배열 원소, 숫자 아닌 교대 수, 원문(내용 칸)은 받지 않음
  begin perform public.job_judgment_write(9401, '{"benefit_tags":[1]}'); raise exception '③ 숫자 배열을 받음'; exception when check_violation then null; end;
  begin perform public.job_judgment_write(9401, '{"rotating_shifts":"2"}'); raise exception '③ 글자 교대 수를 받음'; exception when check_violation then null; end;
  begin perform public.job_judgment_write(9401, '{"source_text":"x"}'); raise exception '③ 원문 칸을 받음'; exception when check_violation then null; end;
  -- ④ 앞선 동작 그대로: 대표 사진은 비어 있을 때만, 빈 배열은 빈 태그
  if public.job_judgment_write(9401, '{"representative_image_id":"i","only_if_no_image":true}') <> 1
     or public.job_judgment_write(9401, '{"representative_image_id":"j","only_if_no_image":true}') <> 0 then raise exception '④ 대표 사진 조건 다름'; end if;
  perform public.job_judgment_write(9401, '{"benefit_tags":[]}');
  if (select cardinality(benefit_tags) <> 0 from public.local_jobs where id = 9401) then raise exception '④ 빈 배열 다름'; end if;
  -- ⑤ 실행 권한 그대로
  if has_function_privilege('anon', 'public.job_judgment_write(bigint, jsonb)', 'execute') or has_function_privilege('authenticated', 'public.job_judgment_write(bigint, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.job_judgment_write(bigint, jsonb)', 'execute') then raise exception '⑤ 실행 권한 다름'; end if;
  delete from public.local_jobs where id = 9401;
  raise notice 'job_judgment_write_fill_benefits local test: 5개 경우 통과';
end $test$;
