-- 읽기 전용: 최근 14일 재게시 글의 종류(똑같은 글 / 일부 수정 / 공단 주소 / 직무 겹침)와 '처리 필요'에 남은 공고의 까닭을 센다(대표 2026-12-26). 원문·전화번호·글 주소·사진 주소는 찍지 않는다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select 'A 처리필요 · 중복 ' || coalesce(j.duplicate_status, '-') || ' · 이유 ' || split_part(coalesce(j.duplicate_reason, '-'), ':', 1) || ' · 막힘 ' || coalesce(j.publish_gate_reason::text, '-') || ' · ' || count(*) || '건 · 예 #' || max(j.id)
from public.local_jobs j where j.active is not true and not coalesce(j.admin_hidden, false) and (j.application_deadline is null or left(j.application_deadline::text, 10) >= left(now()::text, 10))
group by j.duplicate_status, split_part(coalesce(j.duplicate_reason, '-'), ':', 1), j.publish_gate_reason order by count(*) desc;
with src as (
  select r.name, r.payload->>'source' as source, r.meta->>'text_sha256' as h, regexp_replace(lower(coalesce(r.payload->>'source_text', '')), '[^[:alnum:]]', '', 'g') as t,
    coalesce(r.payload->>'images', '[]') as img, coalesce(r.meta->>'first_at', r.created_at::text)::timestamptz as at,
    (select e.v->>'outcome' from jsonb_array_elements(case when jsonb_typeof(r.meta->'history') = 'array' then r.meta->'history' else '[]'::jsonb end) with ordinality e(v, n) where e.v->>'outcome' is not null order by e.n desc limit 1) as outcome
  from public.research_artifacts r where r.kind = 'crawl-source' and coalesce(r.payload->>'branch_location', '') = '' and r.payload->>'source' not like 'korea%'
), kinds as (
  select a.source, a.name, case when length(a.t) >= 40 and exists (select 1 from src b where b.at < a.at and b.name <> a.name and b.h = a.h and b.img = a.img) then '1 글·사진 똑같음'
    when length(a.t) >= 40 and exists (select 1 from src b where b.at < a.at and b.name <> a.name and b.h = a.h) then '2 글 똑같고 사진 다름'
    when length(a.t) >= 40 and exists (select 1 from src b where b.at < a.at and b.name <> a.name and b.t = a.t) then '3 띄어쓰기·기호만 다름'
    when a.img not in ('[]', '') and exists (select 1 from src b where b.at < a.at and b.name <> a.name and b.img = a.img) then case when length(a.t) < 40 then '4 사진만 있는 글이 똑같음' else '5 사진 같고 글 다름' end
    else '9 처음 보는 글' end as kind, a.outcome
  from src a where a.at >= now() - interval '14 days'
)
select 'B 받은 글 · ' || source || ' · ' || kind || ' · 결과 ' || coalesce(outcome, '-') || ' · ' || count(*) from kinds group by source, kind, outcome order by source, kind, count(*) desc;
with d as (
  select n.id, n.duplicate_status as st, split_part(n.duplicate_reason, ':', 1) as why, n.source_text = o.source_text as same_text, coalesce(n.images::text, '') = coalesce(o.images::text, '') and coalesce(n.images::text, '') not in ('', '[]', '{}') as same_img,
    exists (select 1 from dedupe_private.precise_points(n.id) a, dedupe_private.precise_points(o.id) b where dedupe_private.meters(a.lat, a.lng, b.lat, b.lng) <= 200) as near,
    coalesce(b.branch, '') ~* '^(kcn|ccn|khu cong nghiep|cum cong nghiep)[^a-z]' as park, coalesce(jsonb_array_length(o.occupation_roles), 0) = 0 as old_no_roles, n.source_posted_on is null or o.source_posted_on is null as no_date
  from public.local_jobs n join public.local_jobs o on o.id = n.duplicate_of left join public.job_company_branches b on b.id = n.company_branch_id
  where n.created_at >= now() - interval '14 days' and n.duplicate_reason is not null
)
select 'C 중복 판정 · ' || st || ' · ' || why || ' · 글 같음 ' || coalesce(same_text, false) || ' · 사진 같음 ' || same_img || ' · 200m 안 ' || near || ' · 공단 이름뿐 ' || park || ' · 예전 공고 직무 목록 없음 ' || old_no_roles || ' · 게시일 없음 ' || no_date || ' · ' || count(*) || '건 · 예 #' || max(id)
from d group by st, why, same_text, same_img, near, park, old_no_roles, no_date order by count(*) desc;
select 'D 공고 #' || j.id || ' · ' || left(j.company, 40) || ' · ' || left(j.location, 60) || ' · 공개 ' || j.active || ' · 숨김 ' || coalesce(j.admin_hidden, false) || ' · 중복 ' || coalesce(j.duplicate_status, '-') || ' ' || coalesce(j.duplicate_reason, '-') || ' ↔ ' || coalesce(j.duplicate_of::text, '-') || ' · 글 ' || left(md5(coalesce(j.source_text, '')), 6) || ' · 사진 ' || left(md5(coalesce(j.images::text, '')), 6) || ' · 확정 좌표 ' || (select count(*) from dedupe_private.precise_points(j.id)) || ' · 저장 ' || left(j.created_at::text, 10)
from public.local_jobs j where j.id in (8387, 8388, 8547, 7852, 7849) or (j.created_at >= now() - interval '14 days' and j.company ~* '(adtek|winmart|khvatec|fullink|dbg)') order by lower(left(j.company, 12)), j.id;
select 'E 보류함 · ' || coalesce(r.meta->>'status', '-') || ' · ' || left(coalesce(r.meta->>'reason', '-'), 40) || ' · ' || count(*) || '건 · 회사 있는 공단 이름 주소 ' || count(*) filter (where coalesce(r.payload->>'company', '') <> '' and r.payload->>'location' ~* '(kcn|ccn|khu công nghiệp)')
from public.research_artifacts r where r.kind = 'location-hold' and r.created_at >= now() - interval '14 days' and r.payload->>'source' not like 'korea%' group by r.meta->>'status', left(coalesce(r.meta->>'reason', '-'), 40) order by count(*) desc limit 40;
select 'F 보류 · ' || left(r.payload->>'company', 40) || ' · ' || left(coalesce(r.payload->>'location', ''), 60) || ' · ' || coalesce(r.meta->>'status', '-') || ' ' || left(coalesce(r.meta->>'reason', '-'), 40) || ' · ' || left(r.created_at::text, 10)
from public.research_artifacts r where r.kind = 'location-hold' and r.created_at >= now() - interval '14 days' and r.payload->>'company' ~* '(adtek|jollibee|winmart|khvatec|fullink|dbg)' order by lower(left(r.payload->>'company', 12)), r.created_at;
