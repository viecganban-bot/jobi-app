# Decision 2026-12-07 — Company Names Read From the Post Text Are Read by AI

The Korean document (docs/decisions/ko/0010-회사명-AI-읽기.md) is the source of this rule. On 2026-12-07 Lee said in chat that no order/step rules should steer the AI when finding a company name ("if a person can tell it is the company name, so can the AI; if a person cannot find it, neither can the AI; a rule that pushes the AI in some direction is not needed"). This document records that instruction as a proposal; it is confirmed by Lee's GitHub Approve on this PR (the AI does not record approval on Lee's behalf).

## Existing rules being changed
- 2026-11-07 company name rule (CLAUDE.md): a rule reader (`companyReader.readCompany`: label line → CÔNG TY/CTY line → name after a shop word → "tại + name" → title after a dash …) reads the name first and the location search uses it.
- 2026-11-17 #872 R: only after the location was found, the AI is asked the same question 3 times and the name is confirmed only if it agrees with the rule's name (`agreeCompany`). The AI alone never decides the name.

## Why
- On 2026-12-07 all three Facebook postings were rejected at the same step (0 saved, location search `not_found`). The company value in the run logs was wrong each time: Haidilao → a benefits sentence, Cơm Thố Anh Nguyễn → a body sentence, JANGWON → the name with the industrial park attached. The location search uses the rule's name first, so the posting is rejected before the AI check is reached.
- The same kind of failure has repeated (name-reading fixes #560, #616, #633, #872 noted in code comments). Growing the rules for every new post never ends (decision 0008 / CLAUDE.md principle 8). The same method change was made once for benefit judgment (decision 0009).

## New method
1. For postings whose name must be read from the text (Facebook etc.), the collection entry asks the AI (`scripts/ocr/read-company-ai.mjs`, existing `ai-ask`, the evaluated v3 prompt unchanged) once with the whole text, before the location check, for "the employer actually hiring". If the text has no name, the poster text is read and the AI is asked once more.
2. No word rules, reading order or rule-agreement condition is applied to the AI's answer.
3. Only one thing is blocked: the answer must appear verbatim in the post text (comments excluded) (`companyReader.checkAiCompany` — case, spaces and separators ignored, word boundaries respected). This blocks made-up names.
4. If the AI says there is no name, the posting is not collected (existing rule, `no_company_text`). If the AI cannot be called (key/error) the posting is held as "cannot check now" and retried at the next collection (`company_ai_unavailable`) — an error is never counted as "no name".
5. The name is sent as the company field to the location check (same query as the detail page Google button: "company name, source address"). Agency detection/display (an agency uses the agency's name, 2026-11-07/11-30) and not collecting fee-charging agencies work as before on the server.
6. Removed: `agreeCompany` and the 3-run agreement, `confirm_company` after the location check, creation of new `company_unconfirmed` holds. Existing `company_unconfirmed` hold rows stay on the existing hold path and are processed with the new method when rechecked.
7. The rule reader `readCompany` is not removed — it remains for paths that do not go through the AI (admin draft, agency detection when the site gives a company field).

## What is lost / limits
- The safety net where the rule filtered wrong AI answers is gone. In the earlier evaluation (#887) the AI alone read an industrial park as the company (`Công ty KCN ĐÌNH TRÁM`). The prompt rule against answering only a place (industrial park/address) is already in v3; the verbatim check cannot catch that kind of error (the park name is also in the text).
- The AI's real answers could not be checked without a key at the time of this PR. After merge the three postings rejected today and a new post will be collected for real, and the result reported to Lee.
- No new accuracy figure was measured.

## Basis
2026-12-07 Lee chat instruction. This document and the code change are confirmed by Lee's GitHub Approve on this PR.
