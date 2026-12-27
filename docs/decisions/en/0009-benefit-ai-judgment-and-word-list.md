# Decision 2026-12-07 — Roles of AI Benefit Judgment and the Word List

The Korean document (docs/decisions/ko/0009-복리후생-AI판정과-낱말표.md) is the source of this rule. On 2026-12-07 Lee was told the cause of the 7485 (Bún Chả Bà Vạn) meal/dormitory icon problem and the proposed change, and instructed "수정해" in chat. This document records that instruction as a proposal; it is confirmed by Lee's GitHub Approve on this PR (the AI does not record approval on Lee's behalf).

## Existing rule being changed
- 2026-10-28 ② (collection entry decision): the AI only suggested benefits, and the posting fields (shuttle_bus, dormitory, meal_provided) were turned on only when the source-text word list (benefitWords BENEFIT_WORDS) also read the AI's chosen evidence the same way (`aiClassifyGuard.ruleConfirmedFlags`).

## Why
- The same kind of failure happened twice. 2026-11-12, 5421 "Bao ăn ở" (not in the word list, so the correct AI dormitory reading was discarded → fixed by adding words). 2026-12-07, 7485 "Bao chỗ ăn, ở nếu muốn ở tại quán" (the AI chose meal_provided and dormitory, but the word list lacked it, so the fields stayed off and showed "no information"). Adding words each time a new expression appears never ends (decision 0008 / CLAUDE.md principle 8: from the 2nd failure of the same kind, change the method instead of adding an exception).

## New method (`aiClassifyGuard.appliedFlags`)
1. A judgment is no longer rejected just because it is absent from the word list. Shuttle, dormitory and meal judgments that pass the AI answer check `guardAiResult` (evidence sentence exists in the source, negations excluded) and `jobFlagCodes` (meal field excluded for multi-role postings, decision 0006) turn the posting field on.
2. Housing offered only to those who want it ("nếu muốn ở tại quán") still counts as housing. The icon is on and the condition stays in the detail text verbatim.
3. Only for the dormitory, two cases that are not a "provision" stay as suggestions (job_ai_suggestions) only: a cash support with an amount, and "Hỗ trợ ăn ở" without a provision word (Codex #737 decision kept). Cash housing support belongs to the Nhà ở code.
4. The word list remains only as an auxiliary for the inspection table (jobInspect) "in the source but not displayed" check. No words are added.
5. Existing postings: raise `MEAL_RULE_VERSION` in the `ai-classify` hash so postings after the cutoff are judged once more. Bulk re-judgment of pre-cutoff postings (`job-ocr-check.yml all_jobs`) is done only on Lee's separate instruction.

## What is lost / limits
- The safety net where the word list filtered wrong AI judgments is gone. If the AI quotes the evidence correctly but misreads the meaning, a field may be turned on wrongly. The inspection table catches "should be on but off", not "wrongly on". The evidence sentence stays in job_ai_suggestions for admin review.
- Whether the same conflict (word rules invalidating AI judgment) exists for salary, working hours, recruitment conditions or work type has not been checked. This decision applies only to the three benefit fields.

## Basis
2026-12-07 Lee chat instruction "수정해" (after the explanation of 7485 and the method change). Confirmed by Lee's GitHub Approve on this PR.
