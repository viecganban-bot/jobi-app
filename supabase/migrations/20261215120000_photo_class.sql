-- 사진 분류 칸(대표 2026-12-14 "크롤링 시 AI가 근무환경·생산 제품을 분류해 저장, 사진 배정은 저장된 분류만 사용"). 설계·규정: CLAUDE.md 「공고 로고」 사진 분류 문단, src/lib/photoClass.mjs.
-- ① local_jobs.photo_class jsonb 새 칸 — {env, product, brand_id(선택), v:1}. null = 아직 분류 안 함(사진 배정이 환경 한정 사진을 고르지 않음), env·product 둘 다 null = 원문에 근거 없음(미확인).
--    모양 검사(객체이고 v=1)·공개 조회(select)만 열고 수정 권한은 주지 않는다(대표 이미지 칸 representative_image_id와 같은 방식). 기존 공고는 모두 null(바뀌는 데이터 없음).
-- ② 판정 칸 입구 job_judgment_write(20261210100000)에 허용 칸 photo_class(객체) 하나와 조건 only_if_no_photo_class(이미 분류된 줄은 덮어쓰지 않음)만 더한다. 나머지(서버 키만·넘겨받은 칸만 SET·조건)는 그대로.
-- 새 표·새 트리거·권한 완화 없음. 새 공고는 등록 입구(ingest_job)가 칸을 동적으로 받아 쓴다.
do $pre$
begin
  if to_regclass('public.local_jobs') is null then raise exception 'photo_class: local_jobs 없음'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'local_jobs' and column_name = 'photo_class') then
    raise exception 'photo_class: 이미 적용됨';
  end if;
end $pre$;

alter table public.local_jobs add column photo_class jsonb;
alter table public.local_jobs add constraint local_jobs_photo_class_shape
  check (photo_class is null or (jsonb_typeof(photo_class) = 'object'
    and photo_class @> '{"v":1}'::jsonb
    and photo_class ?& array['env','product']
    and photo_class - array['env','product','brand_id','v'] = '{}'::jsonb
    -- 공개 칸에는 원문 근거와 임의 문자열을 넣지 않는다.
    and (photo_class->>'env' is null or photo_class->>'env' in ('ban_hang_sieu_thi','ban_hang_dien_may','ban_hang_dien_thoai','ban_hang_noi_that','ban_hang_thoi_trang','ban_hang_tien_loi','cafe','khach_san','kho_hang','nha_hang','nha_hang_lau','nha_hang_nuong','nha_hang_pho','nha_may','nha_may_dien_tu','nha_may_nhua'))
    and (photo_class->>'product' is null or photo_class->>'product' in ('baobi-in','co-khi','detsoi','food-banhkeo','food-banhmi','food-donggoi','food-douong','food-sua','food-thit','food-thuysan','giay','go-noithat','han','may','oto-phutung'))
    and (not (photo_class ? 'brand_id') or (jsonb_typeof(photo_class->'brand_id') = 'number' and photo_class->>'brand_id' ~ '^[1-9][0-9]{0,15}$'))));
comment on column public.local_jobs.photo_class is '사진 분류(AI가 원문 전체에서 읽은 근무환경·생산 제품): {env, product, brand_id(선택), v:1}. null = 분류 전, env·product null = 미확인. 사진 배정은 이 값만 쓴다(대표 2026-12-14).';
grant select (photo_class) on public.local_jobs to anon, authenticated;

create or replace function public.job_judgment_write(p_job bigint, p jsonb)
returns integer
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  cols constant jsonb := '{"ocr_text":"string","representative_image_id":"string","company_id":"number","company_branch_id":"number",
    "active":"boolean","admin_hidden":"boolean","shuttle_bus":"boolean","dormitory":"boolean","meal_provided":"boolean",
    "description":"string","hours":"string","shift_type":"string","rotating_shifts":"number","benefit_tags":"array","work_days":"string","photo_class":"object"}';
  bad text;
  k text;
  sets text[] := '{}';
  n integer;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'job_judgment_write: 객체가 필요함' using errcode = 'check_violation'; end if;
  select string_agg(x, ', ') into bad from jsonb_object_keys(p) x
   where not cols ? x and x not in ('merge', 'remove', 'expect_content_hash', 'only_if_active', 'only_if_no_image', 'only_if_no_photo_class');
  if bad is not null then raise exception 'job_judgment_write: 받지 않는 키 %', bad using errcode = 'check_violation'; end if;
  if p ? 'merge' and jsonb_typeof(p->'merge') <> 'object' then raise exception 'job_judgment_write: merge는 객체' using errcode = 'check_violation'; end if;
  if p ? 'remove' and jsonb_typeof(p->'remove') <> 'array' then raise exception 'job_judgment_write: remove는 배열' using errcode = 'check_violation'; end if;

  if p ? 'merge' or p ? 'remove' then
    -- 지울 키만 있고 판정 기록이 아직 없으면(null) 그대로 둔다(예전 'ocr_check - 키'와 같음)
    sets := array_append(sets, 'ocr_check = case when j.ocr_check is null and not ($2 ? ''merge'') then null else (coalesce(j.ocr_check, ''{}''::jsonb) - coalesce(array(select jsonb_array_elements_text($2->''remove'')), ''{}''::text[])) || coalesce($2->''merge'', ''{}''::jsonb) end'::text);
  end if;
  foreach k in array array['active', 'admin_hidden', 'benefit_tags', 'company_branch_id', 'company_id', 'description', 'dormitory', 'hours',
                           'meal_provided', 'ocr_text', 'photo_class', 'representative_image_id', 'rotating_shifts', 'shift_type', 'shuttle_bus', 'work_days'] loop   -- cols의 키(정렬)
    continue when not p ? k;
    if jsonb_typeof(p->k) <> cols->>k then raise exception 'job_judgment_write: % 값 모양이 %이 아님', k, cols->>k using errcode = 'check_violation'; end if;
    if cols->>k = 'array' then
      if exists (select 1 from jsonb_array_elements(p->k) e where jsonb_typeof(e) <> 'string') then raise exception 'job_judgment_write: % 은 글자 배열', k using errcode = 'check_violation'; end if;
      sets := array_append(sets, format('%I = array(select jsonb_array_elements_text($2->%L))', k, k));
    elsif cols->>k = 'object' then
      sets := array_append(sets, format('%I = $2->%L', k, k));
    else
      sets := array_append(sets, format('%I = ($2->>%L)::%s', k, k,
        case cols->>k when 'boolean' then 'boolean' when 'number' then 'bigint' else 'text' end));
    end if;
  end loop;
  if cardinality(sets) = 0 then return 0; end if;

  -- 조건도 넘겨받은 것만 붙인다(조건 칸이 없는 표에서도 다른 쓰기가 되게)
  execute format('update public.local_jobs j set %s where j.id = $1%s%s%s%s', array_to_string(sets, ', '),
                 case when p ? 'expect_content_hash' then ' and public.job_inspect_content_hash(j) = $2->>''expect_content_hash''' else '' end,
                 case when coalesce((p->>'only_if_active')::boolean, false) then ' and j.active' else '' end,
                 case when coalesce((p->>'only_if_no_image')::boolean, false) then ' and j.representative_image_id is null' else '' end,
                 case when p ? 'photo_class' or coalesce((p->>'only_if_no_photo_class')::boolean, false) then ' and j.photo_class is null and not j.admin_hidden' else '' end)
    using p_job, p;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.job_judgment_write(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.job_judgment_write(bigint, jsonb) to service_role;
