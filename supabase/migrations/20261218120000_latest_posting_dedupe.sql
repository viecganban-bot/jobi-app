-- 최신 공고 우선 중복 판정(대표 2026-12-18 「같은 지점에 이전과 다른 축소된 직종 요청이 오면 같은 공고로 볼까」 → 설계 승인 + 4가지 반영).
-- 별도 중복 처리 시스템을 만들지 않고 기존 중복 판정(dedupe_private.verdict → job_duplicate_check·공개 순간 hold_on_publish·관리자 job_duplicate_decide)을 고친다.
-- ① 같은 공고 = 같은 회사 + 같은 지점 + 겹치는 모집 직무. 같은 공고면 더 최신 글을 남기고 예전 공고를 내린다(새 공고가 실제로 공개된 뒤에만).
--    최신 = 원문 게시일(source_posted_on, 원문에서 확인한 날짜만 — 비공개 칸, 화면에 내지 않음)이 둘 다 있으면 그 날짜, 아니면 받는 곳에 들어온 차례(공고 번호).
-- ② 직무: 3자리 코드 일치만으로 확정하지 않는다. 같은 최세분(5자리) 코드면 같은 직무(직무 이름 표현 차이로 다시 가르지 않음),
--    4자리 코드는 직무 이름(원문 글자, 대소문자·띄어쓰기만 무시)까지 같을 때만 같은 직무, 3자리만 같으면 애매(관리자 확인). 직무 목록(occupation_roles)이 없는 공고(이 판정 전 등록)는 대표 코드만 있으므로 같은 일·다른 일을 확정하지 않는다(애매 → 관리자 확인).
-- ③ 지점: 좌표 200m만으로 확정하지 않는다. 회사 코드표의 지점 값(company_branch_id — 지점명, 없으면 지점 주소의 자리: 로트·구역 또는 번지+거리,
--    src/lib/addressReader.companyBranch 한 곳)이 같고 정확한 점이 200m 안일 때만 같은 지점. 지점 값이 다르거나 비었거나 점이 없으면 애매, 정확한 점이 200m 넘게 떨어지면 다른 지점.
--    공단 이름이 같다는 것만으로는 같은 지점이 아니다(예전 규칙 폐기 — 같은 공단의 다른 공장).
-- ④ 연쇄 교체 금지: 같은 공고 후보가 둘 이상이거나 애매한 후보가 함께 있으면 자동 교체하지 않고 관리자 중복 게시판(suspect)으로 보낸다.
-- ⑤ 관리자 게시판: 신규 유지(keep_new → 신규 공개 뒤 기존 비공개) / 기존 유지(duplicate → 신규 제외) / 중복 아님(not_duplicate → 모두 유지).
-- 기존 공고 일괄 재처리 없음(이 판정은 새로 들어오는 공고에서만 돈다), 운영 데이터 직접 수정 없음. 구조 변경은 비공개 새 칸 2개뿐(공개 조회 권한 없음, 기존 칸·검사 조건 그대로).
do $pre$
begin
  if to_regprocedure('dedupe_private.verdict(bigint)') is null or to_regprocedure('dedupe_private.hold_on_publish()') is null
     or to_regprocedure('public.job_duplicate_check(bigint)') is null or to_regprocedure('public.job_duplicate_decide(bigint,text)') is null then
    raise exception 'latest posting dedupe: 기존 중복 판정 함수 없음';
  end if;
  if to_regclass('public.job_company_branches') is null then raise exception 'latest posting dedupe: 회사 코드표(지점) 없음'; end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'local_jobs'
             and column_name in ('occupation_roles', 'source_posted_on')) then
    raise exception 'latest posting dedupe: 이미 적용됨';
  end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.local_jobs'::regclass and conname = 'local_jobs_duplicate_status_check') then
    raise exception 'latest posting dedupe: 중복 상태 검사(local_jobs_duplicate_status_check) 없음';
  end if;
end $pre$;

-- 새 칸(비공개): 모집 직무 목록·원문 게시일
alter table public.local_jobs add column occupation_roles jsonb;
alter table public.local_jobs add constraint local_jobs_occupation_roles_shape
  check (occupation_roles is null or (jsonb_typeof(occupation_roles) = 'array' and jsonb_array_length(occupation_roles) between 1 and 10
    and not jsonb_path_exists(occupation_roles, '$[*] ? (@.type() != "object" || !exists(@.code) || !exists(@.role) || @.code.type() != "string" || @.role.type() != "string" || !(@.code like_regex "^[0-9]{3,5}$") || !(@.role like_regex "^.{1,120}$"))')));
comment on column public.local_jobs.occupation_roles is '모집 직무 목록 [{code: 공식 세부 직업코드, role: 원문 글자 그대로의 직무 이름}] — 직업분류 AI(scripts/ocr/read-occupation-ai.mjs)가 같은 읽기에서 답한다. 중복 판정(dedupe_private.verdict)만 쓴다. 비공개(대표 2026-12-18).';
alter table public.local_jobs add column source_posted_on date;
alter table public.local_jobs add constraint local_jobs_source_posted_on_range
  check (source_posted_on is null or (source_posted_on >= date '2020-01-01' and source_posted_on <= (created_at at time zone 'Asia/Ho_Chi_Minh')::date));
comment on column public.local_jobs.source_posted_on is '원문 게시일(원문에서 날짜로 확인한 것만, 상대시간 계산 없음 — 2026-10-28 게시 시각 결정은 그대로: 화면 표시·정렬에 쓰지 않는다). 중복 판정의 최신 판단에만 쓴다. 비공개(대표 2026-12-18).';
revoke select (occupation_roles, source_posted_on), update (occupation_roles, source_posted_on) on public.local_jobs from anon, authenticated;

-- 중복 상태 값은 그대로(suspect·duplicate·cleared — 검사 조건을 바꾸지 않음). 교체는 판정 사유로 적는다:
--  새 공고 = cleared + duplicate_of(대신하는 예전 공고) + 사유 same_job_branch_latest_post(자동) 또는 …:admin_keep_new(관리자 신규 유지)
--  예전 공고 = duplicate + duplicate_of(대신한 새 공고) + 사유 replaced_by_latest:… (비공개 유지, 기록 남김)

create or replace function dedupe_private.verdict(p_job bigint, out verdict text, out other bigint, out reason text)
language plpgsql stable set search_path = pg_catalog, public as $$
declare me record; o record; job_v text; loc_v text; near boolean; far boolean;
        same_ids bigint[] := '{}'; older_ids bigint[] := '{}'; unclear_id bigint; unclear_reason text;
begin
  verdict := 'new';
  select j.id, j.company_id, j.company_branch_id as bid, nullif(btrim(coalesce(b.branch, '')), '') as branch,
         nullif(btrim(j.occupation_code), '') as occ, coalesce(j.occupation_roles, '[]'::jsonb) as roles, j.source_posted_on as posted,
         j.recruitment_type as rt, nullif(btrim(j.agency_workplace_key), '') as plant, j.source_url
    into me from public.local_jobs j left join public.job_company_branches b on b.id = j.company_branch_id where j.id = p_job;
  if me.company_id is null then return; end if;
  for o in
    select j.id, j.company_branch_id as bid, nullif(btrim(j.occupation_code), '') as occ, coalesce(j.occupation_roles, '[]'::jsonb) as roles,
           j.source_posted_on as posted, j.recruitment_type as rt, nullif(btrim(j.agency_workplace_key), '') as plant
      from public.local_jobs j
     where j.id < p_job and j.active and not coalesce(j.admin_hidden, false)
       and not (j.source_url is not null and j.source_url = me.source_url)   -- 같은 원문 글의 형제 지점(Lee 2026-11-23)
       and (j.company_id = me.company_id
            or exists (select 1 from public.job_company_phones a join public.job_company_phones b on a.phone = b.phone
                        join public.job_companies ca on ca.id = a.company_id join public.job_companies cb on cb.id = b.company_id
                       where a.company_id = me.company_id and b.company_id = j.company_id
                         and (ca.core ~ '^p0[0-9]{8,10}$' or cb.core ~ '^p0[0-9]{8,10}$')))   -- 한쪽이 이름 없는 공고면 번호로 같은 회사
     order by j.id
  loop
    -- 같은 일(직무의 실질적 동일성): 직무 목록이 둘 다 있으면 같은 최세분(5자리) 공식 코드의 직무가 하나라도 있으면 같은 일 —
    -- 5자리 코드는 공식 직업분류에서 업무 정의가 하나인 직무이고, AI가 원문 글자 그대로의 직무 이름을 읽고 고른 것이라 이름 표현 차이
    -- ("Nhân viên phục vụ"·"Phục vụ")로 다시 갈라 보지 않는다. 5자리까지 정해지지 않은(4자리) 코드는 직무 이름(대소문자·띄어쓰기만 무시)까지
    -- 같아야 같은 일. 3자리만 같으면 애매(관리자 확인).
    if jsonb_array_length(me.roles) > 0 and jsonb_array_length(o.roles) > 0 then
      if exists (select 1 from jsonb_array_elements(me.roles) a, jsonb_array_elements(o.roles) b
                  where a->>'code' = b->>'code'
                    and (length(a->>'code') = 5
                         or (length(a->>'code') = 4
                             and lower(regexp_replace(btrim(normalize(a->>'role', NFC)), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(normalize(b->>'role', NFC)), '\s+', ' ', 'g'))))) then
        job_v := 'same';
      elsif exists (select 1 from jsonb_array_elements(me.roles) a, jsonb_array_elements(o.roles) b where left(a->>'code', 3) = left(b->>'code', 3)) then
        job_v := 'unknown';
      else job_v := 'different';
      end if;
    -- 직무 목록이 한쪽이라도 없으면(이 판정 전 등록된 예전 공고 등 — 대표 코드 하나뿐) 대표 코드가 같든 다르든 같은 일·다른 일을 확정하지 않는다:
    -- 여러 직무를 뽑은 예전 공고의 대표 코드는 그중 한 직무일 뿐이다(JoyThai #5342 대표 코드 5131 = 서빙, 새 공고는 주방). 애매 → 관리자 확인(대표 2026-12-18 보완).
    else job_v := 'unknown';
    end if;
    continue when job_v = 'different';
    -- 같은 지점: 정확한 점이 200m 넘게 떨어지면 다른 지점. 같은 지점 값(빈 값 아님) + 정확한 점 200m 안일 때만 같은 지점, 그 밖은 애매.
    near := exists (select 1 from dedupe_private.precise_points(p_job) a, dedupe_private.precise_points(o.id) b
                     where dedupe_private.meters(a.lat, a.lng, b.lat, b.lng) <= 200);
    far := not near and exists (select 1 from dedupe_private.precise_points(p_job)) and exists (select 1 from dedupe_private.precise_points(o.id));
    loc_v := case when far then 'different' when near and me.branch is not null and me.bid = o.bid then 'same' else 'unknown' end;
    continue when loc_v = 'different';
    -- 소개소 공고끼리(Lee 2026-11-07 A): 소개소·사무실이 같아도 실제 근무 공장·공단이 다르면 다른 공고, 한쪽이라도 모르면 애매.
    if me.rt = 'agency' and o.rt = 'agency' then
      continue when me.plant is not null and o.plant is not null and me.plant <> o.plant;
      if me.plant is null or o.plant is null then loc_v := 'unknown'; end if;
    end if;
    if job_v = 'same' and loc_v = 'same' then
      same_ids := same_ids || o.id;
      -- 원문 게시일이 둘 다 있고 기존 공고가 더 최신이면 기존이 남는다(새 공고 제외). 없거나 같은 날이면 들어온 차례(새 공고가 최신).
      if me.posted is not null and o.posted is not null and o.posted > me.posted then older_ids := older_ids || o.id; end if;
    elsif unclear_id is null then
      unclear_id := o.id;
      unclear_reason := case when job_v = 'unknown' and loc_v = 'unknown' then 'job_and_location_unclear'
                             when job_v = 'unknown' then 'job_unclear' else 'location_unclear' end;
    end if;
  end loop;
  if cardinality(same_ids) = 1 and unclear_id is null then
    other := same_ids[1];
    if cardinality(older_ids) = 1 then verdict := 'duplicate'; reason := 'same_job_branch_newer_existing';
    else verdict := 'replaces'; reason := 'same_job_branch_latest_post';
    end if;
  elsif cardinality(same_ids) >= 1 then   -- 연쇄 교체 금지: 같은 공고 후보 둘 이상 또는 애매한 후보와 함께 → 관리자 확인
    verdict := 'suspect'; other := same_ids[1]; reason := case when cardinality(same_ids) > 1 then 'multiple_same' else 'same_with_unclear' end;
  elsif unclear_id is not null then
    verdict := 'suspect'; other := unclear_id; reason := unclear_reason;
  end if;
end $$;

-- 판정 실행(등록 뒤): 교체는 표시만 하고(공개 여부는 그대로) 공개되는 순간 retire_replaced가 기존 공고를 내린다. 중복·애매는 예전처럼 비공개.
create or replace function public.job_duplicate_check(p_job bigint) returns text
language plpgsql security definer set search_path = pg_catalog, public as $$
declare j record; v record;
begin
  select id, duplicate_status, created_at, active, admin_hidden into j from public.local_jobs where id = p_job;
  if not found then return 'missing'; end if;
  if j.duplicate_status is not null then return 'decided:' || j.duplicate_status; end if;
  if j.created_at < timestamptz '2026-11-07 07:00:00+07' then return 'before_rule'; end if;   -- 기존 공고는 건드리지 않음
  select * into v from dedupe_private.verdict(p_job);
  if v.verdict = 'new' then return 'new'; end if;
  -- 교체(최신 공고): 여기서는 적지 않는다 — 공개되는 순간 hold_on_publish가 그때의 후보로 다시 판정해 적고, 공개된 뒤에만 예전 공고를 내린다.
  if v.verdict <> 'replaces' then
    update public.local_jobs set duplicate_status = v.verdict, duplicate_of = v.other, duplicate_reason = v.reason, active = false where id = p_job;
  end if;
  return v.verdict || ':' || v.other || ':' || v.reason;
end $$;
revoke all on function public.job_duplicate_check(bigint) from public, anon, authenticated;
grant execute on function public.job_duplicate_check(bigint) to service_role;

-- 공개 순간: 중복·애매(교체된 예전 공고 포함 — duplicate) 공고는 비공개 유지. 판정 전이면 판정하고, 교체(replaces)면 cleared로 적고 공개를 그대로 둔다.
create or replace function dedupe_private.hold_on_publish() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
declare v record;
begin
  if tg_op = 'INSERT' then
    -- 등록 때 판정 칸은 받지 않는다(입구·화면이 써 넣지 못하게)
    new.duplicate_status := null; new.duplicate_of := null; new.duplicate_reason := null;
    return new;
  end if;
  if new.active and not coalesce(old.active, false) then
    if new.duplicate_status in ('suspect', 'duplicate') then new.active := false; return new; end if;
    if new.duplicate_status is null and new.company_id is not null and new.created_at >= timestamptz '2026-11-07 07:00:00+07' then
      select * into v from dedupe_private.verdict(new.id);
      if v.verdict = 'replaces' then
        new.duplicate_status := 'cleared'; new.duplicate_of := v.other; new.duplicate_reason := v.reason;
      elsif v.verdict <> 'new' then
        new.active := false; new.duplicate_status := v.verdict; new.duplicate_of := v.other; new.duplicate_reason := v.reason;
      end if;
    end if;
  end if;
  return new;
end $$;

-- 새 공고가 실제로 공개된 뒤에만(다른 공개 규칙까지 모두 통과해 active가 남은 뒤 — AFTER) 대신하는 기존 공고 하나를 내린다. 기록은 남긴다(지우지 않음).
create function dedupe_private.retire_replaced() returns trigger
language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if new.active and not coalesce(old.active, false) and new.duplicate_status = 'cleared' and new.duplicate_of is not null
     and (new.duplicate_reason = 'same_job_branch_latest_post' or new.duplicate_reason like '%:admin_keep_new') then
    update public.local_jobs set active = false, duplicate_status = 'duplicate', duplicate_of = new.id,
           duplicate_reason = 'replaced_by_latest:' || coalesce(new.duplicate_reason, '')
     where id = new.duplicate_of and id <> new.id and active;
  end if;
  return null;
end $$;
revoke all on function dedupe_private.retire_replaced() from public, anon, authenticated;
create trigger trg_zzzzz_duplicate_replace after update of active on public.local_jobs
  for each row execute function dedupe_private.retire_replaced();

-- 관리자 결정(게시판): not_duplicate → 중복 아님(모두 유지) / duplicate → 기존 유지(신규 제외) / keep_new → 신규 유지(신규가 공개되면 기존 비공개)
create or replace function public.job_duplicate_decide(p_job bigint, p_decision text) returns text
language plpgsql security definer set search_path = pg_catalog, public as $$
declare st text; prev bigint; now_active boolean;
begin
  if not (session_user in ('postgres', 'supabase_admin') or coalesce(auth.role(), '') = 'service_role' or (auth.uid() is not null and public.is_admin())) then
    raise exception 'duplicate decide: 관리자만' using errcode = 'insufficient_privilege';
  end if;
  select duplicate_status, duplicate_of into st, prev from public.local_jobs where id = p_job;
  if st is distinct from 'suspect' then raise exception 'duplicate decide: 중복 의심 공고가 아님'; end if;
  if p_decision = 'not_duplicate' then
    update public.local_jobs set duplicate_status = 'cleared', duplicate_reason = coalesce(duplicate_reason, '') || ':admin_not_duplicate' where id = p_job;
    update public.local_jobs set active = true where id = p_job;
    return 'cleared';
  elsif p_decision = 'duplicate' then
    update public.local_jobs set duplicate_status = 'duplicate', duplicate_reason = coalesce(duplicate_reason, '') || ':admin_duplicate', active = false where id = p_job;
    return 'duplicate';
  elsif p_decision = 'keep_new' then
    if prev is null then raise exception 'duplicate decide: 비교한 기존 공고가 없음'; end if;
    update public.local_jobs set duplicate_status = 'cleared', duplicate_reason = coalesce(duplicate_reason, '') || ':admin_keep_new' where id = p_job;
    update public.local_jobs set active = true where id = p_job;   -- 다른 공개 규칙이 막으면 비공개로 남고 기존 공고도 그대로(공개되는 순간 내림)
    select active into now_active from public.local_jobs where id = p_job;
    return case when now_active then 'replaces' else 'replaces_pending' end;
  end if;
  raise exception 'duplicate decide: 알 수 없는 결정 %', p_decision;
end $$;
revoke all on function public.job_duplicate_decide(bigint, text) from public, anon;
grant execute on function public.job_duplicate_decide(bigint, text) to authenticated, service_role;
