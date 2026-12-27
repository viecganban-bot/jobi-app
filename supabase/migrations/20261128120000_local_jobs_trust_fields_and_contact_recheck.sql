-- 대표 2026-11-28 지시(V1·V2, STRICT: 정식 migration 경로로만 적용). 기존 공개 검사·권한 체계를 그대로 쓰고 두 곳만 보완한다.
--
-- ① 관리자 전용 신뢰 정보 보호: 고용주·게스트(anon·authenticated)가 직접 쓰거나 등록 입구(ingest_job)로 넣은 값 중 관리자가 정하는 신뢰 표시 칸
--    (company_verified·company_founded_year·hire_count)을 서버가 되돌린다. 관리자(JWT app_metadata.role=admin)·서비스·소유자 경로는 그대로 쓴다.
--    권한(grant)만으로 막지 않는 이유: 입구 INSERT가 같은 칸을 받고, 열 권한이 다시 열린 전례(20261116090000)가 있어 트리거 한 곳이 두 경로를 함께 지킨다.
-- ② 공개 후 중요 정보 변경 재검사: 지금은 공개 중인 고용주·legacy 공고의 내용이 바뀌어도 검사 없이 유지된다(20261113000000).
--    고객 권한(anon·authenticated, 관리자 제외)의 수정이 연락처(전화·Zalo)·이미지를 바꾸거나 본문에 새 연락 수단(번호·주소)을 더할 때만,
--    검사 대기(inspect_hold)로 두고 기존 검사기가 통과하면 다시 공개한다.
--    오타·마감일 연장·모집 인원·급여·설명 문장 수정 등 그 밖의 수정은 지금처럼 그대로 유지된다. 이 migration은 기존 행을 바꾸지 않는다(대량 비공개 전환 없음).
--    호출자 판정은 SECURITY DEFINER 안에서도 값이 유지되는 요청 역할(current_setting('role'))로 한다 — 검사기·수집기·운영 SQL 등 서버·소유자 경로(role 미설정·service_role)는 영향 없음.

-- ① 신뢰 정보 칸 보호
create or replace function public.local_jobs_trust_fields_guard() returns trigger
language plpgsql set search_path = pg_catalog, public as $$
declare
  r text := coalesce(current_setting('role', true), '');
begin
  if r = 'anon' or (r = 'authenticated' and not public.is_admin()) then
    if tg_op = 'INSERT' then
      new.company_verified := false; new.company_founded_year := null; new.hire_count := null;
    else
      new.company_verified := old.company_verified; new.company_founded_year := old.company_founded_year; new.hire_count := old.hire_count;
    end if;
  end if;
  return new;
end $$;
revoke all on function public.local_jobs_trust_fields_guard() from public, anon, authenticated;
drop trigger if exists trg_00_trust_fields_guard on public.local_jobs;
create trigger trg_00_trust_fields_guard before insert or update on public.local_jobs
  for each row execute function public.local_jobs_trust_fields_guard();

-- ② 본문 속 연락 수단(베트남 전화번호 10~12자리·링크) 목록 — 급여 금액(예: 12.000.000)·날짜 같은 숫자는 전화번호 모양(0 또는 84로 시작)이 아니라 세지 않는다.
create or replace function public.job_contact_tokens(t text) returns text[]
language sql immutable set search_path = pg_catalog, public as $$
  select coalesce(array_agg(distinct x), '{}'::text[]) from (
    select regexp_replace(m[1], '\D', '', 'g') as x from regexp_matches(coalesce(t, ''), '((?:\+?84|0)(?:[ .\-]?\d){9,10})', 'g') as m
    union all
    select regexp_replace(lower(m[1]), '[.,;:!?)]+$', '') from regexp_matches(coalesce(t, ''), '(https?://[^\s]+|zalo\.me/[^\s]+|www\.[^\s]+)', 'gi') as m
  ) s where x ~ '^\d{10,12}$' or x ~ '[/.]'
$$;
revoke all on function public.job_contact_tokens(text) from public, anon, authenticated;

create or replace function public.enforce_job_inspect_current() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
-- security definer(Codex #797): 고용주 등록은 anon/authenticated 권한으로 실행되는데 job_inspect_content_hash는 두 역할의 실행이 막혀 있다(20261101110000).
-- 이 함수는 새 행에 hold 표지만 쓰고 다른 표를 읽거나 쓰지 않으므로, 해시 계산만 소유자 권한으로 하게 한다(함수 실행 권한은 아래에서 그대로 막음).
declare
  h text;
  r text := coalesce(current_setting('role', true), '');
  j_new jsonb; j_old jsonb;
begin
  if coalesce(new.origin, '') not in ('crawler', 'admin', 'employer', 'legacy') then return new; end if;

  if not coalesce(new.active, false) then
    -- 누군가 공개 중인 공고를 직접 내리면 검사기가 되살리지 않는다.
    if tg_op = 'UPDATE' and coalesce(old.active, false) then
      new.ocr_check := coalesce(new.ocr_check, '{}'::jsonb) - 'inspect_hold';
    -- 검사 대기(hold) 중인 고용주·legacy 공고를 소유자가 내린 경우(Codex #797): 이미 비공개라 위 조건에 안 걸린다.
    -- 소유자 철회(deleteJob)는 active=false만 쓰는데 이미 비공개라 행이 하나도 안 바뀐다. 검사기·일반 수정(급구 토글 등)은 다른 칸이 바뀌므로 hold를 지우지 않는다.
    -- (바뀐 칸 비교는 updated_at 제외. 안전 쪽: 철회로 오인해도 비공개 유지일 뿐 공개되지 않는다.)
    elsif tg_op = 'UPDATE' and new.origin in ('employer', 'legacy') and coalesce(old.ocr_check ->> 'inspect_hold', '') = 'true'
          and (to_jsonb(new) - 'updated_at') = (to_jsonb(old) - 'updated_at') then
      new.ocr_check := coalesce(new.ocr_check, '{}'::jsonb) - 'inspect_hold';
    end if;
    return new;
  end if;

  -- 공개 중인 공고: 내용이 바뀌어도 내리지 않는다(재검사 실패 시 검사기가 알린다). 단 고객 권한(관리자 제외)이 고용주·legacy 공고의
  -- 연락처·이미지를 바꾸거나 본문에 새 연락 수단을 더하면 새로 공개하는 것과 같게 검사 통과 기록을 요구한다(아래로 이어짐).
  if tg_op = 'UPDATE' and coalesce(old.active, false) then
    j_new := to_jsonb(new); j_old := to_jsonb(old);
    if new.origin in ('employer', 'legacy')
       and (r = 'anon' or (r = 'authenticated' and not public.is_admin()))
       and (regexp_replace(coalesce(j_new ->> 'employer_phone', ''), '\D', '', 'g') is distinct from regexp_replace(coalesce(j_old ->> 'employer_phone', ''), '\D', '', 'g')
            or regexp_replace(coalesce(j_new ->> 'contact_zalo', ''), '\D', '', 'g') is distinct from regexp_replace(coalesce(j_old ->> 'contact_zalo', ''), '\D', '', 'g')
            or (j_new ->> 'image_url') is distinct from (j_old ->> 'image_url')
            or (coalesce(j_new -> 'images', '[]'::jsonb) <> coalesce(j_old -> 'images', '[]'::jsonb)
                and not (coalesce(j_old -> 'images', '[]'::jsonb) @> coalesce(j_new -> 'images', '[]'::jsonb)))
            or not (public.job_contact_tokens(new.description) <@ public.job_contact_tokens(old.description))) then
      -- 검사 지문에 안 들어가는 칸(image_url)도 있으므로 지문 비교가 아니라 바로 검사 대기로 둔다. 기존 검사기가 지금 내용으로 통과 기록을 쓰면 다시 공개한다.
      new.active := false;
      new.ocr_check := coalesce(new.ocr_check, '{}'::jsonb) || jsonb_build_object('inspect_hold', true);
    end if;
    return new;
  end if;

  -- 공개 시작: 지금 내용으로 검사 통과한 기록이 있어야 한다.
  h := public.job_inspect_content_hash(new);
  if new.ocr_check -> 'inspect' ->> 'content_hash' = h
     and coalesce((new.ocr_check -> 'inspect' ->> 'publishable')::boolean, false) then
    return new;
  end if;

  new.active := false;
  new.ocr_check := coalesce(new.ocr_check, '{}'::jsonb) || jsonb_build_object('inspect_hold', true);
  return new;
end $$;
revoke all on function public.enforce_job_inspect_current() from public, anon, authenticated;
