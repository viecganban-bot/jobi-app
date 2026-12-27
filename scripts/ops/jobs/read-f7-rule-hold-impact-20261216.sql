-- PR #1619 F7 기존 공고 영향 읽기 전용 조회(대표 2026-12-16 "승인 전 F7만 추가 확인, 읽기 전용"):
-- 검사 기록 공개 항목이 '다른 공개 규정이 비공개 유지'인 비공개 공고 중, 바뀐 재시도 자격(inspect-scope.holdSql ④)에 새로 해당하는 공고와
-- 그 공고들이 지금 공개를 요청받으면 무엇이 막는지(관리자 숨김·마감·DB 공개 게이트·직업분류·핀)를 본다. 쓰기 없음.
-- 개인정보: 제목·회사·전화·원문·주소는 출력하지 않는다(공고 번호·상태 값만).
set transaction read only;
\pset tuples_only on
\pset format unaligned
with base as (
  select j.*,
    exists (select 1 from jsonb_array_elements(case when jsonb_typeof(j.ocr_check->'inspect'->'items') = 'array' then j.ocr_check->'inspect'->'items' else '[]'::jsonb end) i
            where i->>'key' = 'public' and i->>'detail' = '다른 공개 규정이 비공개 유지') as other_rule,
    (coalesce((j.ocr_check->>'inspect_hold')::boolean, false) or coalesce((j.ocr_check->>'ocr_hold')::boolean, false)
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(j.ocr_check->'inspect'->'items') = 'array' then j.ocr_check->'inspect'->'items' else '[]'::jsonb end) i
                 where i->>'key' = 'public' and i->>'detail' = '검사 실패로 비공개 보류')) as old_hold,
    (j.ocr_check->'inspect'->>'publishable')::boolean is true as publishable,
    j.created_at >= '2026-11-01T09:15:00Z'::timestamptz and coalesce(j.source_url, '') !~ 'scripts/ops/[a-z0-9-]+-e2e[.]mjs' as in_scope
  from public.local_jobs j where not coalesce(j.active, false)
)
select '요약 · ' || coalesce(origin, '-') || ' · 다른규정 ' || count(*) filter (where other_rule)
       || ' · 그중 검사통과 ' || count(*) filter (where other_rule and publishable)
       || ' · 그중 기존자격없음 ' || count(*) filter (where other_rule and publishable and not old_hold)
       || ' · 그중 검사범위 ' || count(*) filter (where other_rule and publishable and not old_hold and in_scope)
  from base group by origin order by origin;
with base as (
  select j.*,
    exists (select 1 from jsonb_array_elements(case when jsonb_typeof(j.ocr_check->'inspect'->'items') = 'array' then j.ocr_check->'inspect'->'items' else '[]'::jsonb end) i
            where i->>'key' = 'public' and i->>'detail' = '다른 공개 규정이 비공개 유지') as other_rule,
    (coalesce((j.ocr_check->>'inspect_hold')::boolean, false) or coalesce((j.ocr_check->>'ocr_hold')::boolean, false)
      or exists (select 1 from jsonb_array_elements(case when jsonb_typeof(j.ocr_check->'inspect'->'items') = 'array' then j.ocr_check->'inspect'->'items' else '[]'::jsonb end) i
                 where i->>'key' = 'public' and i->>'detail' = '검사 실패로 비공개 보류')) as old_hold
  from public.local_jobs j
  where not coalesce(j.active, false) and j.origin = 'crawler' and (j.ocr_check->'inspect'->>'publishable')::boolean is true
    and j.created_at >= '2026-11-01T09:15:00Z'::timestamptz and coalesce(j.source_url, '') !~ 'scripts/ops/[a-z0-9-]+-e2e[.]mjs'
)
select '대상 ' || b.id
       || ' · 새자격 ' || (coalesce(to_jsonb(b)->>'duplicate_status', '') not in ('suspect', 'duplicate')
                          and coalesce(to_jsonb(b)->>'policy_decision', '') not like 'exclude:%' and coalesce(to_jsonb(b)->>'policy_decision', '') not like 'review:%')
       || ' · 관리자숨김 ' || coalesce(b.admin_hidden, false)
       || ' · 마감지남 ' || coalesce(b.application_deadline < (now() at time zone 'Asia/Ho_Chi_Minh')::date, false)
       || ' · 중복 ' || coalesce(to_jsonb(b)->>'duplicate_status', '-')
       || ' · 정책 ' || coalesce(split_part(to_jsonb(b)->>'policy_decision', ':', 1), '-')
       || ' · 게이트 ' || coalesce(public.job_publish_gate_reason(r), '통과')
       || ' · 직업코드 ' || (b.occupation_code is not null)
       || ' · 좌표줄 ' || (select count(*) from public.job_work_locations w where w.job_id = b.id and w.lat is not null)
       || ' · 검사시각 ' || coalesce(b.ocr_check->'inspect'->>'checked_at', '-')
       || ' · 수정 ' || coalesce(to_jsonb(b)->>'updated_at', '-')
  from base b join public.local_jobs r on r.id = b.id where b.other_rule and not b.old_hold order by b.id;
