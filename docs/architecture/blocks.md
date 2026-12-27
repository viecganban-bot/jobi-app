# JOBI 12개 기능 블록 관리 규격서 (#1171 블록화)

기준: #1171 최종 설계(댓글 7237415156)·확정 결정(7241197108)·사전 시안 V2(7258254525)·3차 협의 합의(12블록·4계층). 규칙은 CLAUDE.md·AGENTS.md가 원본이고 이 문서는 **어느 기능이 어느 파일·데이터·입구를 가지는지**만 적는다. 새 검사·승인 체계를 만들지 않는다 — 지키는 장치는 아래 「지키는 시험」 칸의 기존 시험·검사다.
작성 2026-11-30. 규모는 그날 저장소 기준(`src/lib` 249·`api` 46·`crawler` 65·`supabase/migrations` 126·`supabase/tests` 183·`.github/workflows` 70). 블록 소속은 파일 이름·폴더 규칙으로 나눈 것이라 경계 파일은 해당 블록 표가 우선한다.

## 4계층과 블록
| 계층 | 블록 |
|---|---|
| 데이터 관리 | 03 공통 엔진 · 05 크롤링 · 06 데이터 저장공간 · 07 지도·위치 · 09 공고 처리·검증 |
| 서비스 개발 | 01 웹 · 02 앱 · 04 서버 API · 08 검색·필터 · 10 회원·지원 |
| 시스템 운영 | 11 자동화·운영 |
| 사업 기능(계층 가로질러 연결) | 12 한국 일자리 |
광고·마케팅(V2의 13)은 12블록 밖의 별도 업무 블록이라 이 규격서 범위가 아니다.

## 소유 원칙(확정 결정 7241197108·7250344307 그대로)
- 공통 규격(`policy/`·`data/occupations/`·`config/auto-processing-cutoff.json`)과 `src/lib` 판독 엔진(급여·주소·회사·직업·위치)의 **값·판독 규칙 소유는 데이터 관리**, 화면 계산·표시 함수는 서비스 소유. 규격을 바꾸는 PR은 서비스 필수 CI를 모두 통과해야 하며 예외 없다.
- 현행 운영 기준 저장소는 `jobi-app` 하나다(`jobi-ops`는 레거시·보조). 블록 인계는 저장소 분리가 아니라 `jobi-app` 안의 디렉터리·역할·키 경계로 한다.
- 기존 FK는 유지한다. FK 제거를 전제로 한 설계는 폐기됐고, 아래 B단계에서도 지원·대화·면접 3표만 개별 검토 대상이다.

## 의존 방향 규칙(기존 시험이 이미 지키는 것)
- 화면(01·02)은 엔진·데이터 접근(03·07·08·09·10의 `src/lib`)을 가져온다. **엔진은 화면(`components`·`pages`·`app`)을 가져오지 않는다**(`src/archtest/layers.test.ts` R3, 2026-11-30 마지막 예외 해소).
- 앱은 웹 화면 코드를 가져오지 않고 웹은 `src/app`을 가져오지 않는다(`src/app/boundary.test.ts`).
- 서버 함수(`api/`)·Node 도구(`scripts/`)가 끌어오는 `src` 코드는 React·브라우저 전역을 만지지 않는다(`layers.test.ts` R1·R2).
- 공고 INSERT는 `ingest_job` 한 곳, 위치 쓰기는 `location_private.write_location` 한 곳(DB가 강제). 새 입구를 만들지 않는다.
- 한국(12)은 베트남 전용 공용 함수(`jobCoords`·`jobRows`·`jobUtils` 등)를 가져오지 않는다.

## 블록별 규격
**표기**: 읽기/쓰기 = 그 블록이 가진 권한. 지키는 시험 = 이 블록을 고칠 때 돌려야 하는 기존 시험.

| # | 블록 | 담당 기능 | 파일(대표) | 데이터·입구 | 읽기 / 쓰기 | 주요 의존 | 지키는 시험 |
|---|---|---|---|---|---|---|---|
| 01 | 웹 화면 | 목록·상세·지도·고용주·관리자 화면 | `src/components`·`src/pages`·`src/context`·`src/App.tsx`·`src/entry-server.tsx` | 없음(표시만) | anon 읽기·`api/*` / 사용자 JWT+RLS 경유 10만 | 03·07·08·09·10 | `boundary.test.ts`·화면 검사 `app-screen` |
| 02 | 앱 | 모바일 앱 화면 | `src/app`·`android`·`app.html`·`vite.app.config.mjs` | 없음 | 웹과 같은 lib 읽기 / 사용자 JWT 경유 10만 | 03·07·08·10 | `boundary.test.ts`·`mapParity.test.ts`·`app-smoke` |
| 03 | 공통 엔진 | 급여·주소·회사·직업·위치 판독·계산 규칙 | `src/lib` 순수 엔진·`src/data`·`src/types`·`policy/`·`data/occupations/`·`config/auto-processing-cutoff.json` | 규칙·마스터 값(코드·JSON) | 읽기 전용(순수) / 없음 | 없음(다른 블록이 가져옴) | `layers.test.ts`·`jobCriteria.test.ts`·`api/_job-policy-db-sync.test.ts`·`docs/architecture/lib-roles.md` |
| 04 | 서버 API | SSR·sitemap·위치 확인·지도 응답·관리자·Zalo·상태 | `api/*.js`·`api/_lib` | 없음(호출) | 서비스 키로 DB 읽기·관리자 쓰기 / `local_jobs` 직접 쓰기 없음 — 관리자 복리후생 선택은 기록 표(`job_ai_suggestions`)에 남기고 검사 작업이 반영(R7 그대로) | 03·06·07·09 | `api/_*.test.ts`·`layers.test.ts` R1 |
| 05 | 크롤링 | 원문 수집·위치 첫 단계 확인·등록 | `crawler/`·`crawl*.yml`·`policy/job-criteria.json` | 수집 상태·원문 | 원문 사이트 읽기 / `crawler/ingest_gateway.py` → `ingest_job`만 | 07(위치 확인 호출)·06 | `crawler/test_*.py`·`crawler-cli-tests.yml` |
| 06 | 데이터 저장공간 | 표·함수·트리거·RLS | `supabase/migrations`·`supabase/tests`·`supabase/pending` | 공고·위치·원문·마스터·보류함(데이터), 계정·지원(서비스) | — / migration 경로만(운영 DB 직접 접근 금지) | 지원·대화·면접 3표가 `local_jobs`를 NO ACTION FK로 참조(재검토 대상 지정만, 제거 전제 아님) · `job_alert_notifications`는 CASCADE(비대상) | `migration-postgres`·`*_production_check.sql` |
| 07 | 지도·위치 | 위치 원본·기억·핀·길찾기 | `src/lib` `mapR1`·`autoLocationResolver`·`administrativeArea`·`jobCoords`·`jobArea*`·`goongLocate`·`companyPlaceSearch` 등 29개, `api/location-hook.js`·`api/map-locations.js`·`api/_lib/auto-location-runtime.mjs`, `src/types/homeMap.ts` | `job_work_locations`(원본)·`location_site_memory`·`admin_confirmed_location_memory`·`map_r1_*` | 공개 줄 읽기 / `write_location` 한 곳 | 03·06 | `mapParity.test.ts`·`api/_map-r1.test.ts`·`public-location-diff` |
| 08 | 검색·필터 | 목록·지도 필터·검색·인기 검색어 | `src/lib` `homeMapFilters`·`homeMapSearch`·`jobListFilter`·`jobSearch`·`mainJobCards`·`nearSearch`·`jobQualityFilter`등, `src/app/filters`(얇은 껍데기)·`src/app/data/popularSearch.ts` | `search_term_counts`(RPC `record_search_term`·`top_search_terms`) | `local_jobs` 공개 읽기 / 검색어 집계 RPC만 | 03·07(좌표·지역 읽기) | `mapParity.test.ts`·`applyFilters.test.ts`·`popularSearch.test.ts` |
| 09 | 공고 처리·검증 | 원문→칸 판정·검사표·공개 판정·이미지 배정 | `scripts/ocr`·`src/lib` 판정 파일(`jobInspect`·`salaryReader`·`companyReader`·`jobDescription*` 등)·크롤링 받는 곳 실행부(`api/_lib/intake-*` — AI 판독기와 위치 확인을 한 요청 안에서 잇고 보류함·수집 원본에 남긴다, #1503)·DB 공개 게이트 | 판정 칸·`ocr_check`·검사 기록 | `local_jobs` 읽기 / 쓰기는 `ingest_job`·`job_judgment_write`·지정 입구 2파일(09 직접 쓰기 0) | 03·06·07 | `job-ocr-check`·`occupation_publication.pglite.test.mjs` |
| 10 | 회원·지원 | 계정·지원·대화·면접·알림·CV·커뮤니티 | `src/lib` `*Storage`·`applySubmit`·`emailApply`·`postJob*`, `AuthContext`, `src/app` `account`·`biz`·`inbox` | `account_roles`·`applications`·`message_threads`·`interviews`·`job_alert_*`·`application_notes` | 본인·상대 기업(RLS) / 사용자 JWT | 06(`local_jobs` FK)·03 | `employer-seeker-e2e`·`isolated-stack-e2e` |
| 11 | 자동화·운영 | 검사·병합·배포·운영 검사·수동 운영 | `.github/workflows`·`scripts/ci`·`scripts/ops`·`scripts/status` | 없음(키 보유) | 전부 읽기 / 운영 SQL은 지정 경로만 | 전 블록 | `approval-checks.test.mjs`·`check-repository-policy.mjs` |
| 12 | 한국 일자리 | 한국 공고 수집·표시(별도 사업 기능, 기존 JOBI 웹·앱 섹션) | `src/components/korea`·`src/pages/Korea*`·`src/lib/korea*`·`src/types/koreaJob.ts`·`korea-fb-*.yml` | `korea_*`·`ks_*`·`korea_jobs_public` 뷰(`kr-` 접두 식별자, `/viec-han-quoc`) | 공개 뷰 읽기 / 한국 전용 함수만 | 01·02 화면 슬롯(홈 섹션)만, 베트남 `local_jobs` 계열과 FK·함수 결합 없음 | `koreaJobFormat.test.ts` |

## 두 블록이 만나는 지점(확인한 것)
- **07↔08**: 만나는 곳은 `src/lib/mapR1.ts`의 `mapSearch`가 `homeMapFilters.matchesFilters`를 부르는 한 곳이다. 08은 07의 `jobCoords`·`jobArea*`를 읽기만 한다. 웹·앱이 같은 함수를 쓰고 `mapParity.test.ts`가 핀·목록 일치를 지킨다. 소유: `matchesFilters`는 08, `mapSearch`는 07.
- **07→01(해소)**: `mapR1`이 화면 코드의 타입을 가져오던 마지막 예외를 `MapPoint`·`HomeMapViewport`를 `src/types/homeMap.ts`로 옮겨 없앴다(`HomeMapTypes.ts`가 재수출).
- **12↔03**: 한국 상세는 더 이상 `jobCoords`를 쓰지 않고 `koreaJobFormat.koreaMapView`로 한국 좌표를 한국 영역 안에서 처리한다.
- **08↔10(해소)**: 검색·정렬이 쓰는 급여 해석이 추천 설정 저장소(`recommendStorage.ts`) 안에 있어 08이 10에 의존하던 것을 `src/lib/salaryParse.ts`(03 공통 엔진 — 급여 판독은 결정 7241197108대로 공통 규격, 08·09·10이 함께 씀)로 옮겼다(`recommendStorage`는 옛 경로 호환을 위해 다시 내보냄 — 크롤링 보호 경로의 `scripts/ocr/salary-fill.mjs`는 그대로).
- **01·02·10 중복(해소)**: 상대 시간 글자 함수가 웹 커뮤니티 목록·상세·웹 알림·앱 커뮤니티에 4벌 있던 것을 `src/lib/timeAgo.ts` 한 곳으로 합쳤다(화면별 차이 — 7일 뒤 날짜 전환·날짜 형식 — 는 선택값으로 유지, 화면 글자 불변).
- **웹/앱 필터**: `src/app/filters/applyFilters.ts`가 웹 lib 필터를 그대로 부르는 얇은 껍데기라 중복은 이미 없다 — 통합 작업 불필요.

## 기계가 지키는 블록 경계(#1171 구조적 완료 작업)
- **소유 목록(C1)**: `src/archtest/blocks.ts`의 `blockOf()`가 `src`·`api`·`scripts`·`ops`의 모든 소스 파일을 정확히 한 블록에 둔다(소유 없는 파일이 생기면 `blocks.test.ts` 실패). 위 표의 대표 파일은 설명이고, 판정 기준은 이 코드다.
- **허용 방향·연결 계약(C4·C6)**: `ALLOWED_DEPS`(블록이 가져와도 되는 블록)와 `CONTRACTS`(그 방향에서 쓸 수 있는 공개 모듈)를 실제 import 그래프로 검사한다. 계약: 04→09는 AI에게 글로 묻는 부품 `scripts/ocr/ai-ask.mjs`만(회사 평가 확인 `api/community-review.js`, 대표 2026-12-27), 07→04는 보안 열쇠 확인 `api/_lib/keyring.js`만(작업 그룹 #1503 4단계 — 서버 열쇠·출입증 확인 한 곳), 07→08은 `homeMapFilters`만, 12→01은 `AuthContext`·`JobLocationMap`만, 12→03은 `storage`·`supabase`만, 09→11은 `auto-cutoff`만. 새 연결이 정말 필요하면 이 표와 이 문서를 같은 PR에서 고친다. 동시 작업 충돌은 기존 「확인한 기록」(같은 파일을 고치는 열린 PR 확인, `check-pr-ready.mjs`)과 크롤링 우선 잠금(#1296)이 맡는다.
- **데이터 쓰기 입구(C2)**: 브라우저 코드에서 표에 직접 쓰기·파일 저장소 올리기는 회원·지원(10) 데이터 모듈에서만 한다(DB 함수 rpc는 서버 단일 입구라 허용 — 공고 `ingest_job`, 위치 `write_location`을 부르는 관리자 함수 등). 예외 없음 — 공고 내리기(`JobsContext`)는 공고 쓰기 공통 함수 `checkedLocalJobUpdate`, 관리자 공고 사진(`AdminDashboard`)은 `postJobSubmit.uploadJobPhotos`를 쓴다.
- **서버 함수 호출 계약(C6, 01·02·10↔04)**: 브라우저 코드가 부르는 `/api/이름`은 실제 `api/이름.js`가 있어야 하고, 앱(02)은 `APP_DIRECT_API_CALLS`(지금 0개)에 없는 서버 함수를 직접 부르지 않는다 — 앱은 공용 데이터 모듈·DB 함수(rpc)를 쓴다.
- **블록 하나만 시험(C3)**: `node --experimental-strip-types scripts/run-tests.mjs --block=07` — 그 블록 소유 시험 + 그 블록 파일을 가져오는 시험 + 경계·계층 시험. 05 크롤링(`crawler-cli-tests.yml`)·06 DB(`migration-postgres`)·11 자동화(`pr-checks.yml`의 검사 도구 시험)는 각 기존 워크플로가 독립 실행한다.

## 블록별 인계 체크리스트(C7)
| 블록 | 범위 | 혼자 확인 | 배포 | 복구 |
|---|---|---|---|---|
| 01 웹 | `blockOf()=='01'` (화면·맥락·웹 입구) | `--block=01` + `app-screen`(PC·모바일) | 봇 병합 → Vercel 운영 → `deploy-verify` | 해당 PR revert → `deploy-verify`(실패 시 S6 병합 잠금) |
| 02 앱 | `src/app/**`·`app.html` | `--block=02`·`npm run test:app` + `app-screen` | 앱 화면 파일은 대표 Preview Approve 뒤 병합 | PR revert → `deploy-verify` |
| 03 공통 엔진 | `src/lib` 판독·계산·`src/data`·`src/types`·`policy/` | `--block=03`(가져오는 블록 시험까지 함께 돈다) | 서비스 필수 CI 전체 통과 필수(결정 7241197108) | PR revert |
| 04 서버 API | `api/**`(위치 API 제외) | `--block=04` | Vercel 함수 배포·`deploy-verify` | PR revert |
| 05 크롤링 | `crawler/**`·수집 워크플로 | `crawler-cli-tests.yml`(등록 입구 계약: `crawler/test_ingest_gateway.py`·`api/_ingest-one-door-guard.test.ts`) | VPS 예약 실행 | PR revert → 다음 예약 회차부터 반영, 못 넣은 공고는 보류함(location-hold)·재처리 큐가 다시 확인. 크롤링 세션 소유 파일은 그 세션이 고친다 |
| 06 데이터 | `supabase/**` | `migration-postgres`·`isolated-stack-e2e` | migration → 봇 병합 → `migrations-apply` | 되돌림 migration · 무비용 격리 복구 드릴(`isolated-stack-e2e`의 `scripts/ci/restore-drill.sh`: 가짜 데이터 격리 DB 덤프→새 DB 복원→구조 지문·행 수 대조) · 운영 데이터는 Supabase 일일 백업(PITR 없음, 운영 복원·새 프로젝트는 대표 결정) |
| 07 지도·위치 | 위치 lib·위치 API·`src/types/homeMap.ts` | `--block=07`·`mapParity`·`public-location-diff` | 봇 병합 → `deploy-verify`(지도 요약 대조) | PR revert, 위치 원본은 `write_location`만 |
| 08 검색·필터 | 검색 lib | `--block=08` | 봇 병합 → `deploy-verify` | PR revert |
| 09 처리·검증 | 검사·수리 lib·`scripts/ocr` | `--block=09`·`job-ocr-check` | 봇 병합(잠금 경로는 해제 뒤) | PR revert |
| 10 회원·지원 | 회원·지원 데이터 모듈(쓰기 입구) | `--block=10`·`employer-seeker-e2e` | 봇 병합 → `deploy-verify` | PR revert, 데이터는 RLS가 보호 |
| 11 자동화·운영 | `scripts`(ocr 제외)·`.github` | `pr-checks` 검사 도구 시험·`approval-checks` 시험 | 승인 경계 변경은 대표 Approve | PR revert |
| 12 한국 | `korea*`·`Korea*` | `--block=12` | 봇 병합 → `deploy-verify` | PR revert(베트남 블록 의존 없음 — blocks.test) |

## 크롤링 우선 기간의 변경 제한(#1296이 approval-gate에서 강제)
`crawler/`·`scripts/ocr/`·`scripts/ops/`·`supabase/migrations/`·`.github/workflows/`와 공고 등록·수정 공통 쓰기 함수는 블록화 PR이 바꾸지 않는다. 해제는 #1171의 `crawl-lock-released` 라벨 또는 현재 커밋의 대표 Approve뿐이다. 아래 B단계 항목은 모두 이 제한 해제 뒤로 둔다.

## 읽기 전용 기준선(2026-11-30)
- 저장소: `layers.test.ts`·`boundary.test.ts`·`mapParity.test.ts` 통과, `tsc --noEmit` 통과. 순환: 파일 수준 실행 순환 없음(`locationPrecheck`↔`autoLocationResolver`는 한쪽이 `import type`).
- 공통 엔진 역할 분류: `docs/architecture/lib-roles.md`(생성 파일, `scripts/arch/lib-roles.mjs`).
- DB: 운영 DB에는 연결하지 않는다. 저장소의 migration·함수 정의가 기준이다.
- B0 확인(2026-11-30, 대표 확인·Claude 대조): Supabase 일일 물리 백업 7개(11-23~29 UTC, 최신 11-29 22:18 UTC), PITR 미활성(유료 추가 기능 — 가입·설정 변경 없음), Storage 객체는 DB 백업에 포함되지 않음, 실제 복구 시험은 하지 않음. 운영 구조 지문 재확인 ops-run-sql run 46480258497(`schema-catalog-read`)·46480276904(`schema-function-lines-read`)를 최신 migration 격리 DB와 대조(isolated-stack-e2e run 46481223124): 11-28 대조의 시점 차이는 모두 해소, 남은 차이는 이미 알려진 잠재 위험(migration 밖 표 4개·본문이 다른 함수 10개·실행 권한이 운영에서 더 좁은 함수 2개)뿐이고 새 이탈 0건.
- B0 판정: '백업/PITR 확인·구조 기준선 기록' 조건은 충족. 단 PITR이 없어 복구 지점은 최대 약 하루 전이고 복구 시험이 없어 백업 복구 가능성은 증명되지 않았다 — 데이터 행에 닿는 변경(예: FK 재검토)은 변경 직전 백업 시점 확인·데이터 무변경 설계·개별 대표 Approve를 추가로 요구한다. 코드만 바꾸는 항목과 되돌림 migration이 있는 권한·구조 변경은 기존 승인 절차로 충분하다.

## B단계 — 쓰기 경로 통합 착수(대표 지시 2026-12-01)
- 착수: 대표가 2026-12-01 #1171에서 04·05·09·11 DB 쓰기 경로 통합을 지시했다(아래 착수 조건 문단은 그 전 판정 기록). 역할 분리·읽기 뷰·키 재배치·FK 재검토는 여전히 미착수.
- 공고 표 쓰기 입구(C2, 서버·도구): 내용 칸 = `public.ingest_job`(update_fields), 판정 칸(`ocr_check`·`ocr_text`·`admin_hidden`·검사 결과에 따른 `active`) = `public.job_judgment_write`(20261201100000, 호출자 권한·서버 키만, 기존 R4·R7·공개 게이트 트리거 그대로). 행 기준 조건이 함께 필요한 공개 내림·올림 2문장(`ocr-check-write.mjs`·`job-inspect-write.mjs`)은 지정 입구 파일로 둔다. `blocks.test`가 `api/`·`scripts/`·`crawler/`의 직접 쓰기를 찾아 입구·시험 도구·알려진 빚(해소 조건 필수) 목록 밖이면 막는다(`src/archtest/blocks.ts` `serverJobWriters`).
- 2차(같은 날 대표 지시): 상세요강 다시 만들기(`detail-fill`)의 글·근무시간·교대, 관리자가 고른 복리후생(`benefit_tags`)까지 입구가 받는다(20261201120000). 관리자 API는 R7 때문에 선택만 기존 기록 표 `job_ai_suggestions`(model `lee`)에 남기고 검사 작업 `ai-classify`(`scripts/ocr/lee-benefit-picks.mjs`)가 반영한다.
- 2026-12-01 블록 연결 지도 스캔으로 시험 누락 2가지를 찾아 시험만 보완: ① REST 주소(`rest/v1/local_jobs`) 직접 쓰기 ② 수집기(`crawler/`) 가져오기 경계. 남은 예외는 코드를 바꾸지 않은 수동·1회용 도구 2곳(`crawler/reclassify_node.mjs` — 쓰기·05→03 가져오기, `scripts/research/bn_apply_chotot_rest.py`)이며 해소 조건과 함께 `KNOWN_SERVER_JOB_WRITERS`·`KNOWN_BLOCK_VIOLATIONS`에 있다. 둘 다 어떤 워크플로도 실행하지 않는다.
- 착수 조건(결정 7250377386): ① 웹·앱·데이터 영역의 독립 운영·담당자 인계 필요 ② 영역 결합으로 실제 장애·배포 충돌 ③ 권한·데이터 무결성의 실제 결함 — **하나 이상 충족해야 검토를 시작**하고, 현재 3개 모두 미충족(실제 결함 0건, 마감 보완 7250344307). 조건이 충족돼도 변경 PR별 영향·기존 동작 유지·검증·복구를 제시하고 대표 Approve 뒤에만 진행한다. 첫 선행 조건은 B0다.
- 검토 대상 후보(실행 계획이 아님): 판정 칸 직접 UPDATE의 전용 함수 경유 정리(04·09), 역할 분리·읽기 뷰·키 재배치, 지원·대화·면접 3표 FK 재검토.
- 보류 중인 정리 후보(B단계 아님): 미사용 크롤러 CLI(`crawler/reclassify_node.mjs`·`regeocode_work_locations.py`, `reclassify_db.py`는 2026-12-01 공고 표 직접 쓰기 정리로 삭제) 삭제 — 크롤링 보호 경로라 크롤링 개선 완료 뒤에만.
