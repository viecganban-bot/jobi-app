-- 운영 점검(읽기 전용, 데이터 쓰기 없음): 받는 곳 공개 입구가 있고, 소유자 권한 함수이며, 서버 열쇠만 실행할 수 있다.
do $check$
declare f regprocedure := 'public.job_intake_publish(bigint, jsonb)'::regprocedure; src text; cfg text[]; def boolean;
begin
  select prosrc, proconfig, prosecdef into src, cfg, def from pg_proc where oid = f;
  if not def then raise exception 'job_intake_publish가 security definer가 아님(서버 열쇠로는 검사 기록을 못 씀)'; end if;
  if not coalesce(cfg, '{}') @> array['search_path=pg_catalog, public'] then raise exception 'job_intake_publish search_path 고정이 다름: %', cfg; end if;
  if has_function_privilege('anon', f, 'execute') or has_function_privilege('authenticated', f, 'execute') or has_function_privilege('public', f, 'execute')
  then raise exception 'anon·authenticated·public이 실행할 수 있음'; end if;
  if not has_function_privilege('service_role', f, 'execute') then raise exception 'service_role 실행 권한 없음'; end if;
  -- 좁힌 범위가 본문에 그대로 있는가(수집 공고·10분·검사 기록 없음·읽은 뒤 바뀜·핀·사진 대조)
  if src not like '%origin is distinct from ''crawler''%' or src not like '%interval ''10 minutes''%' or src not like '%? ''inspect''%'
     or src not like '%expect_updated_at%' or src not like '%job_work_locations%' or src not like '%ocr_required%'
     -- 2026-12-14(20261214130000): 공개 못 한 줄도 읽은 기록만 남김 — 불일치 대조는 기록하지 않음
     or src not like '%''recorded'', true%' or src not like '%is distinct from ''mismatch''%'
  then raise exception 'job_intake_publish 본문에 좁힌 범위 조건이 빠짐'; end if;
  raise notice 'job_intake_publish production check passed';
end $check$;
