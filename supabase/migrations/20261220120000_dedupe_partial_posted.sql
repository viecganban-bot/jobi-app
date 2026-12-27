-- 중복 판정 보완(대표 2026-12-20 「1번 가안·3번 A안」): 기존 판정 함수만 교체한다. 칸·권한·기존 공고 변경 없음(새로 판정되는 공고부터).
-- ① 일부 직무만 겹침: 둘 다 직무 목록이 있고 겹치는 직무가 있어도, 기존 공고에 새 공고가 다루지 않는 직무가 남아 있으면 자동 교체하지 않고
--    관리자 확인(suspect, 사유 partial_role_overlap:겹친 코드). 기존 공고의 직무가 모두 새 공고에 들어 있을 때만 같은 공고(자동 교체 대상).
-- ③ 게시일: 같은 공고라도 원문 게시일이 둘 다 있고 새 글이 더 늦을 때만 자동 교체. 기존 글이 더 늦으면 새 공고 제외(그대로).
--    게시일이 없거나(한쪽이라도) 같은 날이면 들어온 차례로 정하지 않고 관리자 확인(suspect, 사유 posted_unclear).
do $pre$
begin
  if position('same_job_branch_latest_post' in pg_get_functiondef('dedupe_private.verdict(bigint)'::regprocedure)) = 0
     or position('same_branch' in pg_get_functiondef('dedupe_private.verdict(bigint)'::regprocedure)) = 0 then
    raise exception '최신 공고 우선·실제 근무지 판정(20261218160000) 없음';
  end if;
end $pre$;

create or replace function dedupe_private.verdict(p_job bigint, out verdict text, out other bigint, out reason text)
language plpgsql stable set search_path = pg_catalog, public as $$
declare o record; job_v text; overlap text; loc_v text; near boolean; far boolean;
        same_ids bigint[] := '{}'; older_ids bigint[] := '{}'; unclear_id bigint; unclear_reason text;
begin
  verdict := 'new';
  for o in
    -- readWorkplace의 공단 대체값은 회사가 아니다. 직접 채용은 회사 코드표의 핵심 이름을 쓴다.
    with jobs as not materialized (
      select j.id, j.company_id, j.active, j.admin_hidden, j.source_url, j.source_posted_on as posted,
             coalesce(j.occupation_roles, '[]'::jsonb) as roles, j.recruitment_type = 'agency' as agency,
             nullif(btrim(j.agency_workplace_key), '') as workplace,
             nullif(btrim(b.branch), '') as branch, c.core,
             case when j.recruitment_type = 'agency' then
                    case when btrim(j.agency_workplace_key) !~* '^(kcn|ccn|khu cong nghiep|cum cong nghiep)( |$)'
                         then nullif(regexp_replace(lower(j.agency_workplace_key), '[^a-z0-9]', '', 'g'), '') end
                  when nullif(btrim(j.company), '') is not null and c.core !~ '^p0[0-9]{8,10}$' then c.core end as employer
        from public.local_jobs j join public.job_companies c on c.id = j.company_id
        left join public.job_company_branches b on b.id = j.company_branch_id and b.company_id = j.company_id
    )
    select j.id, j.roles, j.posted, me.roles as my_roles, me.posted as my_posted,
           me.employer = j.employer and me.branch = j.branch
             and me.branch !~* '^(kcn|ccn|khu cong nghiep|cum cong nghiep)( |$)' as same_branch
      from jobs me join jobs j on j.id < me.id
     where me.id = p_job and j.active and not coalesce(j.admin_hidden, false)
       -- 두 URL이 모두 있고 같을 때만 같은 글의 형제 지점으로 제외한다.
       and not (nullif(btrim(me.source_url), '') is not null and j.source_url is not null and j.source_url = me.source_url)
       and (j.company_id = me.company_id
            or ((me.agency or j.agency) and me.employer = j.employer)
            or ((me.core ~ '^p0[0-9]{8,10}$' or j.core ~ '^p0[0-9]{8,10}$') and exists (
                select 1 from public.job_company_phones a join public.job_company_phones b on a.phone = b.phone
                 where a.company_id = me.company_id and b.company_id = j.company_id)))
       -- 서로 다른 공단은 별개다. 같은 공단은 회사 일치의 근거가 되지 않는다.
       and not (me.agency is true and j.agency is true
                and me.employer is null and j.employer is null
                and me.workplace is not null and j.workplace is not null and me.workplace <> j.workplace)
       and (me.employer is null or j.employer is null or me.employer = j.employer)
     order by j.id
  loop
    -- 같은 일(직무의 실질적 동일성): 직무 목록이 둘 다 있으면 같은 최세분(5자리) 공식 코드의 직무가 하나라도 있으면 같은 일 —
    -- 5자리 코드는 공식 직업분류에서 업무 정의가 하나인 직무이고, AI가 원문 글자 그대로의 직무 이름을 읽고 고른 것이라 이름 표현 차이
    -- ("Nhân viên phục vụ"·"Phục vụ")로 다시 갈라 보지 않는다. 5자리까지 정해지지 않은(4자리) 코드는 직무 이름(대소문자·띄어쓰기만 무시)까지
    -- 같아야 같은 일. 3자리만 같으면 애매(관리자 확인).
    if jsonb_array_length(o.my_roles) > 0 and jsonb_array_length(o.roles) > 0 then
      if exists (select 1 from jsonb_array_elements(o.my_roles) a, jsonb_array_elements(o.roles) b
                  where a->>'code' = b->>'code'
                    and (length(a->>'code') = 5
                         or (length(a->>'code') = 4
                             and lower(regexp_replace(btrim(normalize(a->>'role', NFC)), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(normalize(b->>'role', NFC)), '\s+', ' ', 'g'))))) then
        job_v := 'same';
        -- 일부 직무만 겹침(대표 2026-12-20 가안): 기존 공고(b)에 새 공고(a)의 어느 직무와도 같지 않은 직무가 남으면 자동 교체하지 않는다.
        if exists (select 1 from jsonb_array_elements(o.roles) b
                    where not exists (select 1 from jsonb_array_elements(o.my_roles) a where a->>'code' = b->>'code'
                        and (length(a->>'code') = 5
                             or (length(a->>'code') = 4
                                 and lower(regexp_replace(btrim(normalize(a->>'role', NFC)), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(normalize(b->>'role', NFC)), '\s+', ' ', 'g')))))) then
          job_v := 'partial';
          overlap := (select string_agg(distinct a->>'code', ',' order by a->>'code') from jsonb_array_elements(o.my_roles) a, jsonb_array_elements(o.roles) b
                       where a->>'code' = b->>'code'
                        and (length(a->>'code') = 5
                             or (length(a->>'code') = 4
                                 and lower(regexp_replace(btrim(normalize(a->>'role', NFC)), '\s+', ' ', 'g')) = lower(regexp_replace(btrim(normalize(b->>'role', NFC)), '\s+', ' ', 'g')))));
        end if;
      elsif exists (select 1 from jsonb_array_elements(o.my_roles) a, jsonb_array_elements(o.roles) b where left(a->>'code', 3) = left(b->>'code', 3)) then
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
    loc_v := case when far then 'different' when near and o.same_branch then 'same' else 'unknown' end;
    continue when loc_v = 'different';
    -- 최신 판단(대표 2026-12-20 A안): 원문 게시일이 둘 다 있고 날짜가 다를 때만 정한다. 새 글이 늦으면 교체, 기존 글이 늦으면 새 공고 제외.
    -- 게시일이 없거나(한쪽이라도) 같은 날이면 들어온 차례로 정하지 않고 관리자 확인.
    if job_v = 'same' and loc_v = 'same' and o.my_posted is not null and o.posted is not null and o.my_posted <> o.posted then
      same_ids := same_ids || o.id;
      if o.posted > o.my_posted then older_ids := older_ids || o.id; end if;
    elsif job_v = 'same' and loc_v = 'same' then
      if unclear_id is null then unclear_id := o.id; unclear_reason := 'posted_unclear'; end if;
    elsif unclear_id is null then
      unclear_id := o.id;
      unclear_reason := case when job_v = 'partial' and loc_v = 'same' then 'partial_role_overlap:' || coalesce(overlap, '')
                             when loc_v = 'unknown' and job_v in ('unknown', 'partial') then 'job_and_location_unclear'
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
