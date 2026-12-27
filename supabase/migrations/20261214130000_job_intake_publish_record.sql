-- 2026-12-14 수집 2단계(#1503, AI 판독 중복 제거): 받는 곳이 공개를 못 한 새 수집 공고도 이미 읽은 기록은 남긴다.
--
-- 왜: 받는 곳은 저장 전에 포스터 글자(AI 판독)·포스터 대조·상세 채우기·복리후생 판정을 끝내지만(intake-finish completeBranch),
-- 공개 조건(핀·직업분류·검사표)이 하나라도 안 맞으면 이 함수가 아무것도 쓰지 않고 돌아가 그 기록이 버려졌다.
-- 그래서 저장 뒤 보충(job-ocr-check)이 같은 사진을 다시 AI로 읽고(ocr-check), 급여·근무시간을 다시 묻고(detail-fill), 복리후생을 다시 판정했다(ai-classify).
-- 실제 사례: 직업분류 AI '분류 불가'(Jollibee 서비스 공고) → unclassified로 돌아감 → 세 단계 재판독.
--
-- 바뀌는 것(이것뿐): 검사 실패(not_publishable)·핀 없음(no_pin)·직업분류 없음(unclassified)일 때도, 같은 좁힌 범위(방금 등록한 수집 공고·10분·검사 기록 없음·읽은 뒤 안 바뀜) 안에서
--   포스터 글자·대조 기록(불일치 아닌 것만)·상세 채우기·복리후생 기록을 공개 때와 같은 식으로 쓴다. 공개(active)·검사 기록(inspect)은 쓰지 않고 검사 대기 표지(inspect_hold)도 그대로 둔다
--   → 공고는 비공개로 남고, 나중에 직업분류·핀이 채워지면 기존 검사표(job-inspect)가 그대로 검사·공개한다. 돌려주는 값에 recorded=true를 더한다.
-- 그대로인 것: 범위 밖 공고·권한·받는 키·사진 지문 계산(DB)·불일치(mismatch)는 기록하지 않음·공개 경로와 기존 트리거 전부.
create or replace function public.job_intake_publish(p_job bigint, p jsonb)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, public as $$
declare
  j public.local_jobs;
  bad text;
  ocr jsonb;
  ocr_check_new jsonb;
  inspect jsonb;
  n_img int;
  now_active boolean;
  reason text;
begin
  if p is null or jsonb_typeof(p) <> 'object' then raise exception 'job_intake_publish: 객체가 필요함' using errcode = 'check_violation'; end if;
  select string_agg(k, ', ') into bad from jsonb_object_keys(p) k where k not in ('expect_updated_at', 'inspect', 'ocr', 'detail_fill', 'benefits_ai');
  if bad is not null then raise exception 'job_intake_publish: 받지 않는 키 %', bad using errcode = 'check_violation'; end if;
  inspect := p->'inspect';
  if (jsonb_typeof(inspect) = 'object' and jsonb_typeof(inspect->'items') = 'array') is not true then raise exception 'job_intake_publish: inspect(검사 기록)가 필요함' using errcode = 'check_violation'; end if;
  if not (p ? 'expect_updated_at') then raise exception 'job_intake_publish: expect_updated_at이 필요함' using errcode = 'check_violation'; end if;
  for bad in select k from unnest(array['detail_fill', 'benefits_ai', 'ocr']) k where p ? k and jsonb_typeof(p->k) <> 'object' loop
    raise exception 'job_intake_publish: % 는 객체', bad using errcode = 'check_violation';
  end loop;

  select * into j from public.local_jobs where id = p_job for update;
  if not found then return jsonb_build_object('published', false, 'reason', 'missing'); end if;
  n_img := case when jsonb_typeof(j.images) = 'array' then jsonb_array_length(j.images) else 0 end;
  -- 방금 등록한 수집 공고의 첫 검사만. 검사 대기 표지(inspect_hold)는 사진 없는 공고에만 붙는다 —
  -- 사진 있는 공고는 R7(사진 대조 전 비공개)이 먼저 내려서 표지 없이 저장되므로, 포스터 대조를 아직 한 번도 안 한 것(status 없음)으로 가린다.
  if j.origin is distinct from 'crawler' or coalesce(j.admin_hidden, false) or coalesce(j.active, false)
     or coalesce(j.ocr_check, '{}'::jsonb) ? 'inspect'
     or not (coalesce(j.ocr_check->>'inspect_hold', '') = 'true' or (n_img > 0 and not coalesce(j.ocr_check, '{}'::jsonb) ?| array['status', 'ocr_hold']))
     or j.created_at is null or j.created_at < now() - interval '10 minutes' then
    return jsonb_build_object('published', false, 'reason', 'not_new_intake');
  end if;
  if j.updated_at is distinct from nullif(p->>'expect_updated_at', '')::timestamptz then
    return jsonb_build_object('published', false, 'reason', 'changed');
  end if;
  -- 받은 기록(포스터 글자·대조·상세 채우기·복리후생)을 먼저 모은다 — 공개하든 못 하든 같은 식(2026-12-14: 못 할 때도 기록은 남김)
  ocr_check_new := coalesce(j.ocr_check, '{}'::jsonb);
  ocr := p->'ocr';
  if n_img > 0 and jsonb_typeof(ocr->'check') = 'object' and (ocr->'check'->>'status') is not null then
    select string_agg(k, ', ') into bad from jsonb_object_keys(ocr->'check') k
     where k not in ('status', 'reader', 'compare_version', 'checked_at', 'mismatches', 'unavailable_images');
    if bad is not null then raise exception 'job_intake_publish: ocr.check가 받지 않는 키 %', bad using errcode = 'check_violation'; end if;
    -- 불일치는 기록하지 않는다(기존 OCR 단계가 다시 대조·보류) — 공개도 하지 않는다(아래)
    if (ocr->'check'->>'status') is distinct from 'mismatch' then
      j.ocr_text := ocr->>'text';
      -- 지문 두 개는 ocr-check-write.mjs(ocrCheckUpdateSql)와 같은 식 — 기존 OCR 단계가 이 공고를 '이미 대조함'으로 본다
      ocr_check_new := ocr_check_new || (ocr->'check') || jsonb_build_object(
        'images_hash', md5(j.images::text),
        'compared_hash', md5(to_jsonb(array[j.employer_phone, j.contact_zalo, j.salary, j.contact_name, j.company, j.age_min::text, j.age_max::text])::text));
    end if;
  end if;
  if p ? 'detail_fill' then ocr_check_new := ocr_check_new || jsonb_build_object('detail_fill', p->'detail_fill'); end if;
  if p ? 'benefits_ai' then ocr_check_new := ocr_check_new || jsonb_build_object('benefits_ai', p->'benefits_ai'); end if;

  -- 공개 조건. 검사 실패·핀 없음·직업분류 없음이면 기록만 남기고(공개·검사 기록·검사 대기 표지는 그대로) 이유를 돌려준다.
  reason := case
    when coalesce((inspect->>'publishable')::boolean, false) is not true then 'not_publishable'
    -- DB가 직접 보는 것: 확정 좌표 핀(검사표 pin 항목과 같은 식 — job-inspect.mjs selectJobs), 직업분류
    when not exists (select 1 from public.job_work_locations w where w.job_id = p_job
                      and ((w.point_kind = 'exact' and w.location_verified) or w.point_kind = 'gate'
                           or (w.point_kind in ('exact', 'area') and w.lat is not null))) then 'no_pin'
    when nullif(j.occupation_code, '') is null or nullif(j.category, '') is null then 'unclassified' end;
  if reason is not null then
    if ocr_check_new is distinct from coalesce(j.ocr_check, '{}'::jsonb) then
      update public.local_jobs set ocr_text = j.ocr_text, ocr_check = ocr_check_new where id = p_job;
      return jsonb_build_object('published', false, 'reason', reason, 'recorded', true);
    end if;
    return jsonb_build_object('published', false, 'reason', reason);
  end if;
  if n_img > 0 then
    if (jsonb_typeof(ocr->'check') = 'object' and (ocr->'check'->>'status') is not null) is not true then
      return jsonb_build_object('published', false, 'reason', 'ocr_required');
    end if;
    if (ocr->'check'->>'status') = 'mismatch' then
      return jsonb_build_object('published', false, 'reason', 'ocr_mismatch');
    end if;
  end if;
  ocr_check_new := ocr_check_new - 'inspect_hold';
  -- 내용 지문은 지금 쓰려는 내용(포스터 글자 포함)으로 DB가 계산한다
  inspect := inspect || jsonb_build_object('content_hash', public.job_inspect_content_hash(j));
  ocr_check_new := ocr_check_new || jsonb_build_object('inspect', inspect);

  update public.local_jobs set ocr_text = j.ocr_text, ocr_check = ocr_check_new, active = true where id = p_job
    returning active into now_active;
  if coalesce(now_active, false) then return jsonb_build_object('published', true); end if;

  -- 다른 공개 규정(게이트·R4·R7·R8·직업분류·중복 보류)이 막았다: 기록을 실제 상태로 맞춘다(job-inspect.mjs와 같은 표시)
  update public.local_jobs l set ocr_check = jsonb_set(l.ocr_check, '{inspect}', (l.ocr_check->'inspect') || jsonb_build_object('ok', false, 'items',
      (select coalesce(jsonb_agg(case when i->>'key' = 'public' then i || jsonb_build_object('ok', false, 'detail', '다른 공개 규정이 비공개 유지') else i end order by ord), '[]'::jsonb)
         from jsonb_array_elements(l.ocr_check->'inspect'->'items') with ordinality as t(i, ord))))
   where l.id = p_job;
  return jsonb_build_object('published', false, 'reason', 'held_by_rule',
    'gate', (select nullif(x.publish_gate_reason, '') from public.local_jobs x where x.id = p_job),
    'duplicate', (select to_jsonb(x)->>'duplicate_status' from public.local_jobs x where x.id = p_job));
end $$;
revoke all on function public.job_intake_publish(bigint, jsonb) from public, anon, authenticated;
grant execute on function public.job_intake_publish(bigint, jsonb) to service_role;
