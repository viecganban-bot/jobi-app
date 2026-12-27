# 옛 수집 경로 제거 전 의존 관계 확인 (#1503 8단계 준비, 2026-12-12)

조사만 한 기록이다(코드 조회, 운영 DB 조회 없음). 삭제·변경은 이 문서로 시행되지 않는다 — 수집원별 전환·실증 뒤 별도 PR.
기준 커밋: 31046fee. 스위치 값: `intake_channels: ["crawler_muaban"]`, `intake_sources: []`.

## 먼저 알아야 할 두 가지
- **DB 함수 `public.ingest_job`은 지우는 대상이 아니다.** 받는 곳도 이 함수로 저장한다(`api/_lib/intake-runtime.mjs` `db.rpc('ingest_job')`). 고용주·관리자 화면(`src/lib/jobPolicyWrite.ts`), 등록 뒤 보충(`scripts/ocr/*-fill.mjs`), 운영 스크립트도 쓴다. 옛 경로는 파이썬 포장(`crawler/ingest_gateway.py`)뿐이다.
- **받는 곳에는 보류함 다시 확인이 없다.** 받는 곳이 쓴 보류 줄(`research_artifacts` `location-hold`)도 파이썬 `ingest_gateway.retry_held`만 다시 확인하고, 그 등록은 스위치를 보지 않고 옛 포장으로 간다(`_ingest_new` → `_call_gateway`). 옛 경로를 지우기 전에 이 기능을 받는 곳 쪽으로 옮겨야 한다(8단계 선행 조건).

## 모든 수집원 전환 뒤 지울 수 있는 것
| 대상 | 위치 | 조건 |
|---|---|---|
| 옛 입구의 새 공고 분기 | `crawler/ingest_gateway.py` `ingest_job` 새 공고 부분(`_ingest_new`·`require_location`·`reread_once`·`ai_company`·`ai_workplace`·`ai_addresses`·`ai_work_days`·`store_facebook_images`) | 모든 수집원 전환 + 보류 다시 확인 이관 |
| 단건·여러 건 저장 | `crawler/payload_save.py --confirm-write`(`save_batch`)와 `crawl-chotot-probe.yml` save 잡 | 사이트 수집원 전환 뒤. `prepare()`는 받는 곳 넘기기(`sites_extract.report`)가 쓰므로 남긴다 |
| 수집기의 옛 저장 분기 | `crawl_facebook.save_to_supabase`의 `ingest_job` 호출, `crawl_topcv.upsert_job_record`의 새 공고 `ingest_job`·`_ingest_branch_jobs` | 각 수집원 전환·실증 뒤 |
| 포스터 읽기 스크립트 | `scripts/ocr/read-poster.mjs` | 옛 입구만 부른다(받는 곳은 `ai-reader.mjs`) |
| 위치 확인 서버의 HTTP `precheck`·`read_address` 방식 | `api/location-hook.js` | 파이썬만 부른다. `refresh_facebook_existing.py`·`hold_precheck_probe.py`·`crawl_facebook.read_company`·`vps-diag.yml`이 남아 있는 동안은 유지 |
| DB 함수 `replace_job_work_locations` 직접 호출 | `crawler/crawl_topcv.py` 다시 처리 경로 | 앱 쪽 호출은 여기뿐. DB 안에서 `ingest_job`이 쓰는지는 미확인 — 함수 삭제는 DB 확인 뒤 |
| 옛 경로 전용 시험 | `crawler/test_ingest_gateway.py` 새 공고 부분, `test_payload_save.py` 저장 부분, 파이썬 대조 시험(`api/_intake-store.test.ts`·`src/lib/intakeEngine.test.ts`의 대조 사례) | 대상 코드 삭제와 같은 PR |

## 남겨야 하는 것(전환 뒤에도 쓰임)
- **보류함 다시 확인**: `ingest_gateway.retry_held`·`retry_held_once`·`REVIEW_RECHECK`, `crawl_facebook --retry-held`(`crawl-facebook-one.yml` retry_held). 이관 전에는 유일한 다시 확인 경로다.
- **기존 공고 고치기(다시 수집)**: `ingest_gateway.refresh_job`·`refresh_known`·`ingest_job(job_id=…)`·`ingest_branches`, `crawl_topcv` 다시 수집, `refresh_facebook_existing.py`+`reprocess_queue.py`+`finalize_reprocess_queue.py`+`refresh-facebook-existing.yml`(관리자 `reprocess-jobs`가 채움). `refresh_facebook_existing.ingest_branches`는 새 지점 공고를 옛 포장으로 만든다(스위치 안 봄).
- **수집기의 보류 보관**: `crawl_facebook.hold_review_posts`·`save_selected_from_dryrun`, `crawl_topcv`의 정책 review 보류 — 스위치 확인보다 앞에서 DB에 직접 쓴다. 이 때문에 저장 단계는 아직 DB 관리자 열쇠를 쓴다(큰 틀 '수집기는 받기 전용 열쇠만'은 사이트 수집기만 충족).
- **원본 보관**: `archive_source`·`source_stored`, `payload_save --archive-only`(`crawl.yml`·`crawl-chotot-probe.yml`·`crawl-facebook-one.yml`), `crawl_topcv.keep_source`.
- **기존 공고 조회**: `load_existing_lookup_maps`·`match_existing_row`·`canonical_source_url`·`existing_branch_key`(수집기의 본 글·새 글 가르기).
- **스위치**: `uses_intake`·`channel_for`·`policy/intake-sources.json`(`intake_send.py`가 읽음).
- **AI 판독 스크립트**: `read-company-ai`·`read-address-ai`·`read-occupation-ai`·`read-workdays-ai`(받는 곳이 같은 모듈을 씀).
- **등록 뒤 보충**: `job-ocr-check.yml`과 `scripts/ocr/*`·`job-inspect`·`detail-read` — 받는 곳이 끝내지 못한 공고의 이어받기이자 관리자·고용주 공고 처리.
- **DB 함수**: `ingest_job`·`job_judgment_write`·`job_intake_publish`·위치 확인 함수들(`map_r1_*` 등, 위치 확인 서버와 받는 곳이 같이 씀). 위치 확인 서버의 저장 뒤 실행(DB 트리거)·`logo_retry`.

## 워크플로별 상태
| 워크플로 | 실행 | 경로 |
|---|---|---|
| `crawl.yml` | 예약 2회 + 수동 | Vieclam24h. 새 공고는 전환 전 옛 경로, 전환 뒤 받는 곳. 다시 수집·보류 다시 확인·검증 저장은 전환 뒤에도 옛 포장 |
| `crawl-chotot-probe.yml` | 수동 | 읽기 단계는 전환한 수집원만 받는 곳으로. save 잡은 옛 경로 |
| `crawl-facebook-one.yml` | 수동(dryrun·save·retry_held) | save는 스위치를 따름. retry_held는 옛 코드이지만 유일한 보류 다시 확인 |
| `refresh-facebook-existing.yml` | master push + 30분 예약 + 수동 | 기존 공고 고치기(옛 포장) |
| `job-ocr-check.yml`·`detail-read.yml` | 예약 + 수동 | 공용 |
| `intake-shadow.yml` | 수동 | 받는 곳 저장 없는 시험 |
| VPS `crawler/run_daily.sh` | VPS 예약(확인 인자 필요) | Facebook·Vieclam24h 정기 실행. 받기 전용 열쇠는 VPS 실행 환경에 따로 넣어야 받는 곳으로 간다(저장소 밖 설정, 미완료) |

## 미확인
- DB 안에서 `ingest_job`이 `replace_job_work_locations`를 부르는지.
- 관리자 화면 어디가 `reprocess-jobs`를 부르는지.
- `api/_intake-store.cases.json`(파이썬 대조 사례)을 다시 만드는 방법.

## 8단계 삭제 결과 (2026-12-12, 스위치 값 `crawler_muaban`·`crawler_facebook`·`crawler_chotot`·`crawler_topcv`·`crawler_other`)
위 표는 조사 시점 기록이고, 아래가 실제로 지운 것과 남긴 것이다.
- 지움: 옛 입구의 새 공고 판정·등록(`ingest_gateway.py`의 위치 확인 → AI 판독 → 등록 → 지점 가르기 → 다시 읽기), TopCV 검증 저장·단건 일반 등록(`--verify-write*`·`--publish-one`, 위치 줄 직접 쓰기 `_replace_job_work_locations`), 묶음 저장(`payload_save.py`의 저장 부분), Facebook 수집기의 옛 저장, 워크플로 잡 `crawl.yml verify-save`·`crawl-chotot-probe.yml save`, 포스터 판독 실행기 `scripts/ocr/read-poster.mjs`, 그 경로만 보던 시험.
- 남김(실제 사용 중): 기존 공고 고치기(`ingest_job` job_id·update_fields, `refresh_job`·`compute_job_updates`), 보류함 보관(`hold_job`)·판단 보류 다시 판정(`retry_held`)·원본 보관(`archive_source`), Facebook 사진 복사, 관리자 재처리(`refresh_facebook_existing.py` — `ingest_branches`·`PRECHECK`·`READ_LOCATION`), 등록 뒤 보충(job-ocr-check), `api/location-hook.js`.
- 이관: 종결 줄 복구 때 숨김(`IntakeDb.hide`)을 받는 곳으로, 정책 색인(P-LOC-FIRST·P-BRANCH·P-COMPANY·P-OCCUPATION)의 코드·시험 연결을 `src/lib/intakeEngine.ts`·`api/_lib/intake-store.ts`로.
- 2차 삭제(2026-12-13, 통합 가지 `group/1503`): 옛 수동 등록 `ops-insert-job.yml`(+`scripts/ops/ingest-sql.mjs`·`scripts/ops/jobs/*.json`·그 시험 자료), 그 경로에만 붙은 사진 처리 완료 판정(`photo-process*`·`logo-check*`·PR 검사의 사진 단계·정책 P-PHOTO-VERIFY), 보류 시험 `hold-precheck-probe.yml`(+`crawler/hold_precheck_probe.py`·시험), 호출처가 없어진 `scripts/ci/bomunttl-postgres.sh`. 보호 목록·CODEOWNERS·규정 문서를 같이 고쳐 master 최종 PR의 대표 승인 1회에 묶는다.
- 8-2 대조(1-6 '없어짐' 7개, group/1503 코드): ① 파이썬 입구의 새 공고 처리 — 지움(#1530) ② 파이썬→노드 AI 띄우기 — 수집기 코드에 없음 ③ 파이썬→위치 서버 호출 — 새 공고 경로에서는 Facebook 수집기의 회사 읽기가 마지막이었고 받는 곳이 그 값을 쓰지 않아 지움(이번 PR), 남은 호출은 관리자 재처리(`refresh_facebook_existing.py`) ④ GitHub 저장 작업 — 지움(#1530, `payload_save.py`는 원본 보관·묶음 검사만) ⑤ 크롤러 공고용 저장 뒤 보완 — 받는 곳이 못 끝낸 공고 복구용으로만(규정 그대로) ⑥ 새 공고 중복 판정 — 받는 곳 한 곳, 파이썬 `match_existing_row`는 기존 공고 보완(TopCV 다시 수집) 전용 ⑦ 원문 대조 — `sourceVerbatim.ts` 한 곳.
- 8-3·8-4 결론(#1531 운영 조회 근거): 카테고리 트리거 2개와 공개 쓰기 두 경로(일반 공개·`job_intake_publish`)는 맡는 범위가 달라(승인된 R7 좁힘) 통합하지 않는다.
- 미확인(그대로): 정기 실행 기계(VPS)의 받기 전용 열쇠 유무(저장소 밖), (없음 — 8-3·8-4는 위 결론).



## 후속(대표 2026-12-13 구조 정리)
- 옛 입구의 새 지점 등록 `ingest_branches`와 쓰이지 않던 Facebook 사진 복사 `store_facebook_images`를 지웠다. 전환 스위치 파일 `policy/intake-sources.json`도 모든 베트남 수집원이 전환돼 지웠다(판정 = 한국 수집원 제외). 관리자 재처리(`refresh_facebook_existing.py`)는 기존 공고 고치기만 하고, 새 지점 공고는 받는 곳(`discoverNewBranches`)만 등록한다. Facebook 사진 복사는 받는 곳(`api/_lib/intake-runtime.mjs`) 한 곳이다.
