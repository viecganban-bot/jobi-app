-- 2026-12-11 크롤링 재구축 5-1(#1503, 대표 2026-12-11 결정 "저장 즉시 공개 허용 — 안전 트리거 유지"):
-- 받는 곳(/api/intake)이 방금 등록한 수집 공고의 검사 기록을 쓰고 공개를 요청하는 입구 한 곳.
--
-- 왜 필요한가: 새 공고는 등록 때 항상 비공개 + 검사 대기(inspect_hold)로 저장되고(20261128120000 enforce_job_inspect_current),
-- 검사 기록(ocr_check)·포스터 글자(ocr_text)는 DB 소유자 계정만 쓸 수 있다(R7, 20261028034009 enforce_job_posting_rules).
-- 그래서 지금은 GitHub Actions의 검사표(job-inspect.mjs, DB 소유자 연결)가 돌 때까지 공개되지 않는다(대기 최대 수 분).
-- 받는 곳은 서버 열쇠(service_role)만 가지므로, 같은 검사표(src/lib/jobInspect.ts)를 요청 안에서 돌린 결과를 이 함수로만 기록한다.
--
-- 좁힌 범위(이 밖은 아무것도 쓰지 않고 이유만 돌려준다):
--   · 수집 공고(origin='crawler')이고, 관리자 숨김 아님, 비공개, 검사 기록이 아직 없음, 등록한 지 10분 이내,
--     그리고 검사 대기(inspect_hold) 중이거나 사진 있는 공고로서 포스터 대조를 아직 한 번도 안 한 것
--     → 이미 있던 공고·고용주/관리자 공고·한 번이라도 검사된 공고·오래된 보류 공고는 이 함수로 공개할 수 없다(그쪽은 기존 검사표 그대로).
--   · 읽은 뒤 공고가 바뀌었으면(updated_at 다름) 쓰지 않는다.
--   · DB가 직접 볼 수 있는 것은 DB가 본다: 확정 좌표 핀이 있는가(검사표 pin 항목과 같은 식), 직업 코드·업종이 있는가, 사진이 있으면 포스터 대조 기록이 있는가.
--   · 포스터 대조 지문(images_hash·compared_hash)과 검사 기록의 내용 지문(content_hash)은 넘겨받지 않고 여기서 계산한다(ocr-check-write.mjs·job-inspect-write.mjs와 같은 식).
--   · 공개는 기존 검사표와 같은 모양의 UPDATE 한 문장(active=false→true)이라 기존 트리거가 전부 그대로 돈다:
--     공개 게이트(R2b)·정책(R4, review는 관리자만)·R7 사진 대조·검사 지문·R8·직업분류 공개·중복 보류. 그중 하나라도 막으면 비공개로 남고 기록을 실제 상태로 맞춘다.
-- 실행 권한은 서버 열쇠(service_role)만. 새 표·새 트리거·기존 함수 변경·기존 데이터 변경 없음.
--   p.expect_updated_at : 받는 곳이 검사할 때 읽은 updated_at(글자, 등록 뒤 고친 적이 없으면 null — 이 칸은 수정 때만 채워진다). 다르면 쓰지 않음.
--   p.inspect           : 검사 기록(객체, publishable=true여야 함). content_hash는 여기서 계산해 넣는다.
--   p.ocr               : {text, check{status,reader,compare_version,checked_at,mismatches,unavailable_images}} — 사진이 있는 공고는 필수.
--   p.detail_fill, p.benefits_ai : 상세 채우기·복리후생 판정 기록(객체, 있으면 합침).
-- 돌려주는 값: {"published": true} 또는 {"published": false, "reason": "..."}.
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
  if coalesce((inspect->>'publishable')::boolean, false) is not true then
    return jsonb_build_object('published', false, 'reason', 'not_publishable');
  end if;
  -- DB가 직접 보는 것: 확정 좌표 핀(검사표 pin 항목과 같은 식 — job-inspect.mjs selectJobs), 직업분류
  if not exists (select 1 from public.job_work_locations w where w.job_id = p_job
                  and ((w.point_kind = 'exact' and w.location_verified) or w.point_kind = 'gate'
                       or (w.point_kind in ('exact', 'area') and w.lat is not null))) then
    return jsonb_build_object('published', false, 'reason', 'no_pin');
  end if;
  if nullif(j.occupation_code, '') is null or nullif(j.category, '') is null then
    return jsonb_build_object('published', false, 'reason', 'unclassified');
  end if;

  ocr_check_new := coalesce(j.ocr_check, '{}'::jsonb) - 'inspect_hold';
  if n_img > 0 then
    ocr := p->'ocr';
    if (jsonb_typeof(ocr->'check') = 'object' and (ocr->'check'->>'status') is not null) is not true then
      return jsonb_build_object('published', false, 'reason', 'ocr_required');
    end if;
    select string_agg(k, ', ') into bad from jsonb_object_keys(ocr->'check') k
     where k not in ('status', 'reader', 'compare_version', 'checked_at', 'mismatches', 'unavailable_images');
    if bad is not null then raise exception 'job_intake_publish: ocr.check가 받지 않는 키 %', bad using errcode = 'check_violation'; end if;
    if (ocr->'check'->>'status') = 'mismatch' then
      return jsonb_build_object('published', false, 'reason', 'ocr_mismatch');
    end if;
    j.ocr_text := ocr->>'text';
    -- 지문 두 개는 ocr-check-write.mjs(ocrCheckUpdateSql)와 같은 식 — 기존 OCR 단계가 이 공고를 '이미 대조함'으로 본다
    ocr_check_new := ocr_check_new || (ocr->'check') || jsonb_build_object(
      'images_hash', md5(j.images::text),
      'compared_hash', md5(to_jsonb(array[j.employer_phone, j.contact_zalo, j.salary, j.contact_name, j.company, j.age_min::text, j.age_max::text])::text));
  end if;
  if p ? 'detail_fill' then ocr_check_new := ocr_check_new || jsonb_build_object('detail_fill', p->'detail_fill'); end if;
  if p ? 'benefits_ai' then ocr_check_new := ocr_check_new || jsonb_build_object('benefits_ai', p->'benefits_ai'); end if;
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
