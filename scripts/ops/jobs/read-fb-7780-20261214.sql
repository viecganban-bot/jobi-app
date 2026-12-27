-- Facebook 실전 검증 1단계(대표 2026-12-14) 공고 7780 공개 실패(inspect_failed) 원인 읽기 전용 조회: 실패한 검사 항목 전부와 상세요강의 '근무시간' 주변 줄.
-- 개인정보: 8자리 이상 숫자는 가린다. 원본 주소 없음.
set transaction read only;
\pset tuples_only on
\pset format unaligned
select '항목 ' || coalesce(i.v->>'key', '-') || ' · ok ' || coalesce(i.v->>'ok', '-') || ' · 검토만 ' || coalesce(i.v->>'reviewOnly', '-')
       || ' · ' || left(regexp_replace(coalesce(i.v->>'detail', '-'), '[0-9]{8,}', '(숫자)', 'g'), 300)
  from public.local_jobs j, jsonb_array_elements(coalesce(j.ocr_check->'inspect'->'items', '[]'::jsonb)) i(v)
 where j.id = 7780;
select '상태 ' || j.id || ' · active ' || j.active || ' · 검사 ok ' || coalesce(j.ocr_check->'inspect'->>'ok', '-') || ' · 검사 시각 ' || coalesce(j.ocr_check->'inspect'->>'checked_at', j.ocr_check->'inspect'->>'at', '-')
  from public.local_jobs j where j.id = 7780;
select '줄 ' || n || ' · ' || left(regexp_replace(l, '[0-9]{8,}', '(숫자)', 'g'), 200)
  from public.local_jobs j, unnest(string_to_array(coalesce(j.description, ''), chr(10))) with ordinality t(l, n)
 where j.id = 7780;
