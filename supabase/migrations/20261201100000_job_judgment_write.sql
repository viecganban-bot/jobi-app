-- #1171 B단계(대표 지시 2026-12-01 「04·05·09·11 DB 쓰기 경로 통합」): 공고 판정·기계 배정 칸 쓰기 입구 한 곳.
-- 원문에서 온 공고 내용 칸은 기존 입구 public.ingest_job(update_fields)이 맡는다. 판정 칸(ocr_check·ocr_text·admin_hidden·검사 결과에 따른 active)은
-- ingest_job이 설계상 받지 않고(20261029010000 ③), 기계가 정하는 칸(회사 코드·지점 번호·대표 사진 번호·AI 복리후생 판정)은 원문 없는 직접 등록 공고에도 붙는데
-- ingest_job은 원문(source_text)을 필수로 받는다 — 그래서 서버 도구(검사·OCR·관리자 API·수집기)가 표를 직접 고쳐 왔다. 그 직접 쓰기를 이 함수 하나로 모은다.
-- 새 표·새 트리거·권한 완화·기존 데이터 변경 없음. 호출자 권한으로 실행(security invoker) — 기존 트리거(R4·R7·R8·공개 게이트·검사 지문)가 그대로 돈다.
-- 실행 권한은 서버 키(service_role)와 소유자만. 넘겨받은 칸만 SET에 넣는다(안 넘긴 칸을 자기 값으로 다시 쓰면 'update of 칸' 트리거가 쓸데없이 돌기 때문).
--   p.merge  : ocr_check에 합칠 키들(객체)            p.remove : ocr_check에서 지울 키들(배열, 합치기 전에 지움)
--   칸 값    : ocr_text·representative_image_id(글자) / company_id·company_branch_id(정수) / active·admin_hidden·shuttle_bus·dormitory·meal_provided(참/거짓)
--   p.expect_content_hash : 공고 내용 지문(job_inspect_content_hash)이 같을 때만 고침(대조 중 내용이 바뀌면 0행)
--   p.only_if_active      : 공개 중인 공고만 고침        p.only_if_no_image : 대표 사진 번호가 비어 있을 때만 고침
-- 돌려주는 값 = 고친 행 수(0 또는 1).
create or replace function public.job_judgment_write(p_job bigint, p jsonb)
returns integer
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  cols constant jsonb := '{"ocr_text":"string","representative_image_id":"string","company_id":"number","company_branch_id":"number",
    "active":"boolean","admin_hidden":"boolean","shuttle_bus":"boolean","dormitory":"boolean","meal_provided":"boolean"}';
  bad text;
  k text;
  sets text[] := '{}';
  n integer;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'job_judgment_write: 객체가 필요함' using errcode = 'check_violation'; end if;
  select string_agg(x, ', ') into bad from jsonb_object_keys(p) x
   where not cols ? x and x not in ('merge', 'remove', 'expect_content_hash', 'only_if_active', 'only_if_no_image');
  if bad is not null then raise exception 'job_judgment_write: 받지 않는 키 %', bad using errcode = 'check_violation'; end if;
  if p ? 'merge' and jsonb_typeof(p->'merge') <> 'object' then raise exception 'job_judgment_write: merge는 객체' using errcode = 'check_violation'; end if;
  if p ? 'remove' and jsonb_typeof(p->'remove') <> 'array' then raise exception 'job_judgment_write: remove는 배열' using errcode = 'check_violation'; end if;

  if p ? 'merge' or p ? 'remove' then
    -- 지울 키만 있고 판정 기록이 아직 없으면(null) 그대로 둔다(예전 'ocr_check - 키'와 같음)
    sets := array_append(sets, 'ocr_check = case when j.ocr_check is null and not ($2 ? ''merge'') then null else (coalesce(j.ocr_check, ''{}''::jsonb) - coalesce(array(select jsonb_array_elements_text($2->''remove'')), ''{}''::text[])) || coalesce($2->''merge'', ''{}''::jsonb) end'::text);
  end if;
  foreach k in array array['active', 'admin_hidden', 'company_branch_id', 'company_id', 'dormitory', 'meal_provided', 'ocr_text', 'representative_image_id', 'shuttle_bus'] loop   -- cols의 키(정렬)
    continue when not p ? k;
    if jsonb_typeof(p->k) <> cols->>k then raise exception 'job_judgment_write: % 값 모양이 %이 아님', k, cols->>k using errcode = 'check_violation'; end if;
    sets := array_append(sets, format('%I = ($2->>%L)::%s', k, k,
      case cols->>k when 'boolean' then 'boolean' when 'number' then 'bigint' else 'text' end));
  end loop;
  if cardinality(sets) = 0 then return 0; end if;

  -- 조건도 넘겨받은 것만 붙인다(조건 칸이 없는 표에서도 다른 쓰기가 되게)
  execute format('update public.local_jobs j set %s where j.id = $1%s%s%s', array_to_string(sets, ', '),
                 case when p ? 'expect_content_hash' then ' and public.job_inspect_content_hash(j) = $2->>''expect_content_hash''' else '' end,
                 case when coalesce((p->>'only_if_active')::boolean, false) then ' and j.active' else '' end,
                 case when coalesce((p->>'only_if_no_image')::boolean, false) then ' and j.representative_image_id is null' else '' end)
    using p_job, p;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.job_judgment_write(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.job_judgment_write(bigint, jsonb) to service_role;
