-- #1171 B단계 2차(대표 지시 2026-12-01 「남은 04·09 블록 실제 구현」): 판정 칸 입구(20261201100000)의 허용 칸을 필요한 만큼만 넓힌다.
-- ① 상세요강 다시 만들기(scripts/ocr/detail-fill.mjs): description·hours·shift_type·rotating_shifts — 원문 없는 직접 등록 공고도 고쳐서
--    원문 필수인 ingest_job에 못 넣던 마지막 직접 쓰기. 원문(source_text)은 받지 않는다(원문은 그대로 보존).
-- ② 관리자가 고른 복리후생(04 → 09): benefit_tags — 관리자 API는 선택만 기존 기록 표(job_ai_suggestions, status 'suggested', model 'lee')에 남기고
--    검사 작업(ai-classify, DB 소유자 계정)이 이 입구로 반영한다. R7(판정 칸은 DB 소유자만)은 그대로다.
-- 나머지(호출자 권한·서버 키만·넘겨받은 칸만 SET·조건)는 20261201100000과 같다. 새 표·트리거·권한 완화·기존 데이터 변경 없음.
create or replace function public.job_judgment_write(p_job bigint, p jsonb)
returns integer
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  cols constant jsonb := '{"ocr_text":"string","representative_image_id":"string","company_id":"number","company_branch_id":"number",
    "active":"boolean","admin_hidden":"boolean","shuttle_bus":"boolean","dormitory":"boolean","meal_provided":"boolean",
    "description":"string","hours":"string","shift_type":"string","rotating_shifts":"number","benefit_tags":"array"}';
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
  foreach k in array array['active', 'admin_hidden', 'benefit_tags', 'company_branch_id', 'company_id', 'description', 'dormitory', 'hours',
                           'meal_provided', 'ocr_text', 'representative_image_id', 'rotating_shifts', 'shift_type', 'shuttle_bus'] loop   -- cols의 키(정렬)
    continue when not p ? k;
    if jsonb_typeof(p->k) <> cols->>k then raise exception 'job_judgment_write: % 값 모양이 %이 아님', k, cols->>k using errcode = 'check_violation'; end if;
    if cols->>k = 'array' then
      if exists (select 1 from jsonb_array_elements(p->k) e where jsonb_typeof(e) <> 'string') then raise exception 'job_judgment_write: % 은 글자 배열', k using errcode = 'check_violation'; end if;
      sets := array_append(sets, format('%I = array(select jsonb_array_elements_text($2->%L))', k, k));
    else
      sets := array_append(sets, format('%I = ($2->>%L)::%s', k, k,
        case cols->>k when 'boolean' then 'boolean' when 'number' then 'bigint' else 'text' end));
    end if;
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
