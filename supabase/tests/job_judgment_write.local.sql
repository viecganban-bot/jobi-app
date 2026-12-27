-- 20261201100000_job_judgment_write.sql 실제 PostgreSQL 시험(폐기용 DB)
do $test$
declare n int; h text;
begin
  insert into public.local_jobs (id, title, active, admin_hidden, ocr_check) values (9301, 'A', true, false, '{"keep":1,"ocr_hold":true}');
  insert into public.local_jobs (id, title, active, admin_hidden, ocr_check) values (9302, 'B', false, false, null);
  -- ① 합치기·지우기: 지울 키를 먼저 지우고 합친다, 다른 키는 그대로
  n := public.job_judgment_write(9301, '{"remove":["ocr_hold"],"merge":{"inspect":{"ok":true}}}');
  if n <> 1 or (select ocr_check from public.local_jobs where id = 9301) <> '{"keep":1,"inspect":{"ok":true}}'::jsonb then raise exception '① 합치기·지우기 결과 다름'; end if;
  -- ② 판정 기록이 없을 때 지우기만 하면 null 그대로, 합치기면 새로 만든다
  perform public.job_judgment_write(9302, '{"remove":["x"]}');
  if (select ocr_check from public.local_jobs where id = 9302) is not null then raise exception '② null 판정 기록이 지우기로 바뀜'; end if;
  perform public.job_judgment_write(9302, '{"merge":{"repair":{"n":1}}}');
  if (select ocr_check from public.local_jobs where id = 9302) <> '{"repair":{"n":1}}'::jsonb then raise exception '② null에 합치기 결과 다름'; end if;
  -- ③ 칸 값: ocr_text·active·admin_hidden
  perform public.job_judgment_write(9301, '{"ocr_text":"poster","active":false,"admin_hidden":true}');
  if (select ocr_text <> 'poster' or active or not admin_hidden from public.local_jobs where id = 9301) then raise exception '③ 칸 값 설정 실패'; end if;
  -- ④ 공개 중일 때만: 내려진 공고는 0행
  n := public.job_judgment_write(9302, '{"remove":["repair"],"only_if_active":true}');
  if n <> 0 or (select ocr_check from public.local_jobs where id = 9302) <> '{"repair":{"n":1}}'::jsonb then raise exception '④ 내려진 공고를 고침'; end if;
  -- ⑤ 내용 해시가 다르면 0행, 같으면 고침
  n := public.job_judgment_write(9302, '{"merge":{"screen_audit":1},"expect_content_hash":"not-the-hash"}');
  if n <> 0 then raise exception '⑤ 해시가 달라도 고침'; end if;
  select public.job_inspect_content_hash(j) into h from public.local_jobs j where id = 9302;
  n := public.job_judgment_write(9302, jsonb_build_object('merge', '{"screen_audit":1}'::jsonb, 'expect_content_hash', h));
  if n <> 1 then raise exception '⑤ 해시가 같은데 안 고침'; end if;
  -- ⑥ 받지 않는 키·잘못된 모양은 거부(내용 칸은 ingest_job이 맡는다)
  begin perform public.job_judgment_write(9302, '{"title":"X"}'); raise exception '⑥ 내용 칸 키를 받음'; exception when check_violation then null; end;
  begin perform public.job_judgment_write(9302, '{"merge":[1]}'); raise exception '⑥ merge 배열을 받음'; exception when check_violation then null; end;
  begin perform public.job_judgment_write(9302, '{"active":"yes"}'); raise exception '⑥ active 글자를 받음'; exception when check_violation then null; end;
  -- ⑦ 빈 요청은 0행·변경 없음, 없는 공고는 0행
  if public.job_judgment_write(9302, '{}') <> 0 or public.job_judgment_write(999999, '{"active":true}') <> 0 then raise exception '⑦ 빈 요청·없는 공고 처리 다름'; end if;
  -- ⑩ 기계 배정 칸: 회사 코드·지점·AI 복리후생 판정과 기록을 한 문장으로, 대표 사진은 비어 있을 때만
  perform public.job_judgment_write(9302, '{"company_id":7,"company_branch_id":8,"shuttle_bus":true,"merge":{"benefits_ai":{"hash":"h"}}}');
  if (select company_id <> 7 or company_branch_id <> 8 or not shuttle_bus or ocr_check->'benefits_ai'->>'hash' <> 'h' from public.local_jobs where id = 9302) then raise exception '⑩ 기계 배정 칸 쓰기 실패'; end if;
  if public.job_judgment_write(9302, '{"representative_image_id":"img-1","only_if_no_image":true}') <> 1
     or public.job_judgment_write(9302, '{"representative_image_id":"img-2","only_if_no_image":true}') <> 0
     or (select representative_image_id from public.local_jobs where id = 9302) <> 'img-1' then raise exception '⑩ 대표 사진 비어 있을 때만 쓰기 다름'; end if;
  begin perform public.job_judgment_write(9302, '{"company_id":"7"}'); raise exception '⑩ 회사 코드 글자를 받음'; exception when check_violation then null; end;
  -- ⑨ 기존 공개 보호 트리거는 그대로 돈다: 수집 공고를 검사 기록 없이 공개하라고 해도 비공개 + inspect_hold
  insert into public.local_jobs (id, title, origin, active) values (9303, 'C', 'crawler', false);
  perform public.job_judgment_write(9303, '{"active":true}');
  if (select active or not coalesce((ocr_check->>'inspect_hold')::boolean, false) from public.local_jobs where id = 9303) then raise exception '⑨ 공개 보호 트리거를 우회함'; end if;
  -- ⑧ 실행 권한: 서버 키만(anon·authenticated 없음)
  if has_function_privilege('anon', 'public.job_judgment_write(bigint, jsonb)', 'execute') or has_function_privilege('authenticated', 'public.job_judgment_write(bigint, jsonb)', 'execute')
     or not has_function_privilege('service_role', 'public.job_judgment_write(bigint, jsonb)', 'execute') then raise exception '⑧ 실행 권한 다름'; end if;
  delete from public.local_jobs where id in (9301, 9302, 9303);
  raise notice 'job_judgment_write local test: 10개 경우 통과';
end $test$;
