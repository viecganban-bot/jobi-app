-- 미공개 공고 사유 2차 읽기 전용 조회(대표 2026-12-16 "조회만"): 공개에 필요한 정보가 갖춰졌는데도 비공개인 후보의 검사표 실패 항목 내용·검사 시각·공개 상태가 바뀐 기록.
-- 개인정보: 전화·원문·메일은 출력하지 않는다. 8자리 이상 숫자는 가린다.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '검사 ' || j.id || ' · 검사 시각 ' || coalesce(j.ocr_check->'inspect'->>'checked_at', j.ocr_check->'inspect'->>'at', '-')
       || ' · 화면 뒤 ' || coalesce(j.ocr_check->'inspect'->>'screen_after', j.ocr_check->>'screen_after', '-')
       || ' · 수정 ' || coalesce(to_jsonb(j)->>'updated_at', '-')
  from public.local_jobs j where j.id in (5873, 6311, 7109, 7610, 7611, 7612, 7613, 7691, 7687, 7803, 7805, 7851, 7852, 7817, 5938, 7811) order by j.id;
select '항목 ' || j.id || ' · ' || coalesce(i.v->>'key', '-') || ' · 검토만 ' || coalesce(i.v->>'reviewOnly', '-')
       || ' · ' || left(regexp_replace(coalesce(i.v->>'detail', i.v->>'reason', i.v::text), '[0-9]{8,}', '(숫자)', 'g'), 400)
  from public.local_jobs j, jsonb_array_elements(case when jsonb_typeof(j.ocr_check->'inspect'->'items') = 'array' then j.ocr_check->'inspect'->'items' else '[]'::jsonb end) i(v)
 where j.id in (5873, 6311, 7109, 7610, 7611, 7612, 7613, 7691, 7687, 7803, 7805, 7851, 7852, 7817, 5938, 7811)
   and coalesce(i.v->>'ok', 'true') <> 'true'
 order by j.id;
