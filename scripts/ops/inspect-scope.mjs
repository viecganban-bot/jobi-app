// 공고 검사표(job-inspect.mjs)의 '정리된 공고' 조건(SQL, 별칭 j). 새 공고 실행은 정리 안 된 공고만 다시 검사한다(2026-12-09 구조 정상화).
// 정리된 공고 = 검사 기록의 규칙 버전·내용 지문이 지금과 같고, 다시 기록해도 공개 판정이 바뀌지 않는 공고(job-inspect.mjs의 건너뛰기 조건과 같은 기준):
//  ① 공개 중: 검사 통과(ok) 여부와 무관하다 — publishDecision은 공개 중 공고를 내리지 않는다(문제는 검사표 기록·알림으로만). 단 검사·OCR 보류 표지가 남아 있으면 지워야 하므로 정리 안 됨.
//  ② 관리자 숨김: 계속 비공개.
//  그 밖의 비공개 공고(검사 보류 포함)는 정리 안 됨 — 내용 지문이 같아도 위치·화면 대조·로고 같은 내용 밖 조건이 바뀌면 통과·공개로 바뀔 수 있어 매 실행 판정만 다시 계산한다.
//  결과·공개 상태가 지난번과 같으면 canSkipRecord가 다시 기록하지 않는다(2026-12-10: 보류 공고 7건을 매 실행 다시 기록하던 `!job.hold` 조건 제거).
// version은 job-inspect.mjs의 VERSION(16진수 접두 + 해시) 고정 글자.
export const settledSql = (version) => `((j.ocr_check->'inspect'->>'version') = '${String(version).replace(/[^a-z0-9:-]/g, '')}'
  and (j.ocr_check->'inspect'->>'content_hash') = public.job_inspect_content_hash(j)
  and not (coalesce(j.ocr_check->'inspect'->>'screen_after', '') = 'true' and coalesce(j.ocr_check->'screen_audit'->>'checked_at', '') > coalesce(j.ocr_check->'inspect'->>'checked_at', ''))
  and (case when coalesce(j.active, false)
         then coalesce(j.ocr_check->>'inspect_hold', '') <> 'true' and coalesce(j.ocr_check->>'ocr_hold', '') <> 'true'
         else coalesce(j.admin_hidden, false)
              and coalesce(j.ocr_check->>'inspect_hold', '') <> 'true' and coalesce(j.ocr_check->>'ocr_hold', '') <> 'true' end))`

// 공개를 다시 시도할 자격(hold, SQL 별칭 j) — job-inspect.mjs가 공개 판정(publishDecision)에 넘긴다. 비공개 공고는 이 값이 참일 때만 검사 통과로 다시 올라간다.
//  ① 검사 대기 표지(inspect_hold — 고용주·legacy 대기·받는 곳 등록 직후) ② OCR 내림 표지(ocr_hold) ③ 검사 실패로 내린 공고(다시 통과하면 되살림)
//  ④ 검사는 통과했지만 공개를 요청하자 다른 공개 규정(연락처 게이트·직업분류 R8·위치·R7 등 DB 트리거)이 막은 수집 공고(2026-12-16 감사 F7):
//     검사 기록(job-inspect.mjs·DB 함수 job_intake_publish)이 공개 요청 때 검사 대기 표지를 지우므로, 이 표시가 없으면 원인이 풀려도 다시 공개를 시도할 근거가 사라졌다.
//     다시 시도만 할 뿐 공개 여부는 그대로 DB 공개 규정이 판정한다. 자동으로 되살리지 않는 것: 관리자 숨김·마감(publishDecision이 막음)·고용주 공고(소유자가 직접 내림 — 수집 공고만)
//     ·중복 확정·중복 의심(duplicate_status)·수집 정책 제외·검토(policy_decision). 칸은 to_jsonb로 읽어 칸이 없는 시험 DB에서도 같은 SQL이 돈다(job_intake_publish와 같은 방식). 새 재시도 장치는 없다 — 기존 검사표 실행이 비공개 공고를 매번 다시 판정하는 그대로다(settledSql).
export const OTHER_RULE_HOLD = '다른 공개 규정이 비공개 유지'
export const holdSql = `(coalesce((j.ocr_check->>'inspect_hold')::boolean, false)
  or coalesce((j.ocr_check->>'ocr_hold')::boolean, false)
  or exists (select 1 from jsonb_array_elements(coalesce(j.ocr_check->'inspect'->'items', '[]'::jsonb)) i
             where i->>'key' = 'public' and i->>'detail' = '검사 실패로 비공개 보류')
  or (j.origin = 'crawler' and (j.ocr_check->'inspect'->>'publishable')::boolean is true
      and exists (select 1 from jsonb_array_elements(coalesce(j.ocr_check->'inspect'->'items', '[]'::jsonb)) i
                  where i->>'key' = 'public' and i->>'detail' = '${OTHER_RULE_HOLD}')
      and coalesce(to_jsonb(j)->>'duplicate_status', '') not in ('suspect', 'duplicate')
      and coalesce(to_jsonb(j)->>'policy_decision', '') not like 'exclude:%'
      and coalesce(to_jsonb(j)->>'policy_decision', '') not like 'review:%'))`

// 건너뛰기(같은 결과·같은 내용·공개 상태 그대로) 판정 — 위 SQL과 같은 기준. 보류 표지는 공개 중이거나 관리자가 숨긴 공고에서 지워야 하므로 그 경우만 다시 기록하고, 그 밖의 보류 공고(비공개)는 건너뛴다.
export const canSkipRecord = ({ prevHash, hash, prevContent, content, decidedActive, active, hold, adminHidden }) =>
  prevHash === hash && prevContent === content && decidedActive === !!active && !((active || adminHidden) && hold)
