# 브랜드 채용관 확대 — 최종 설계안 (2026-12-03 설계 + 2026-12-04 보완·구현 반영)

범위: 브랜드 표·별칭 표·공통 매칭·노출 함수·관리자 브랜드 관리·웹·앱 사용처만 조사. 코드·DB·V3 시안·웹/앱 디자인은 바꾸지 않는다. 크롤링·이미지 제작과 독립.
근거 표기: **[직접 확인]** 이번에 코드·migration을 읽음 / **[기존 기록]** 문서·주석 인용 / **[미확인]** 확인하지 못함. 운영 DB의 현재 브랜드 행은 읽지 않았다(운영 DB 직접 접근 금지) — 아래 "현재 보유"는 migration으로 확인되는 범위다.

## v2 보완 — 확정 기준 9항 반영 (2026-12-04) — 아래 본문과 다르면 이 절이 이긴다
| # | 확정 기준(대표) | 설계·구현 처리 |
|---|---|---|
| 1 | 28개 업종 후보에서 **일반 식당·전문 레스토랑만 통합 → 27개 업종**이 설계 기준, 나머지 업종은 임의 통합·삭제 금지 | **구현됨**: 대표 목록 27업종(아래 「27업종 확정」). 통합 업종 ID = 기존 `restaurant`. 27업종은 기존 7분류 **아래의 세부 업종**(`industry`) |
| 2 | 일반 소매점은 **전문 판매 업종에 해당하지 않는 브랜드만** | `retail` = 일반 소매(Miniso·Daiso 등)만. 전문 판매(가전·휴대폰·가구·의류·유아·약국)는 업종이 생기기 전까지 `retail`에 **넣지 않고** 보류(`held`, `industryHint`) |
| 3 | 기존 정책상 제한 업종은 **등록 보류**로 관리, 전체는 중단하지 않음 | 후보 데이터에 `status: held` + `holdReason`. 점검 도구는 보류를 오류로 보지 않고 나머지(후보 52건)는 그대로 진행. 공장·인력소개소는 기존 정책대로 브랜드 아님 |
| 4 | 약 75개 후보: 공식 출처·기존 등록·지점 기준·별칭 충돌을 확인해 검증된 것부터 순차 등록 | `data/brand-candidates.json`(78건: 등록 18·후보 52·보류 26) + `scripts/ops/brand-candidates.mjs`(구조·중복·별칭 충돌·공고 회사명 이중 매칭 점검, **verified만** 등록 SQL 초안) + 시험 `brand-candidates.test.mjs`(`pr-checks.yml`) |
| 5 | 기존 7분류의 브랜드 ID·별칭·공고 연결 보존, 새 분류 매핑이 불확실하면 기존 유지 | DB 업종 CHECK·기존 행·ID·별칭·연결 함수 변경 **없음**. 재분류 0건 |
| 6 | 기존 브랜드 로고·공고 대표 이미지 표시 보존 | **구현됨**: `job_brands.apply_logo_to_jobs`(기존 `domain` 있는 행 = true, 그 외·새 브랜드 = false). 시험으로 "새 브랜드가 있어도 공고 이미지가 그대로" 고정 | **[폐기 — 대표 2026-12-09: 공식 로고 등록 브랜드는 기존·신규 공고 모두 자동 적용, 칸 기본 true, 코드는 칸을 읽지 않음(migration 20261209100000)]**
| 7 | 기존 공통 엔진 재사용, PC웹·모바일웹·앱·관리자 동일 기준 | 판정은 `lib/brandLogo.usesLogoOnJobs` 한 곳 → `brandLogoFor`·`brandFor`(웹 카드·상세, 앱 카드·상세, 서버 로고 찾기 `needsLogoLookup`, 검사표 `job-inspect`)가 같이 씀. 공급 경로(`BrandsContext`·`auto-location-runtime`·`job-inspect`)의 select에 칸 추가 |
| 8 | V3 시안·운영 화면 디자인 불변 | 화면 변경 없음. 관리자 브랜드 표에 읽기 전용 칸 1개(「Ảnh tin」)만 추가 |
| 9 | 설계 보완 후 구현 PR 준비, DB 구조·정책 변경은 필수 승인 | 이 보완 + 구현 PR(DB 구조 변경 포함 → 대표 수동 Approve). 업종 `industry` 칸은 칸 추가라 같은 승인 절차(수동 Approve). 기존 분류 CHECK 교체(`DROP CONSTRAINT`)는 `approved-migrations.json` 항목을 대표가 직접 기록하는 별도 PR(보류 해제 시) |

### 27업종 확정 (대표 2026-12-04 — 이 절이 아래 §2·§6-3·§6-4의 업종 서술보다 이긴다)
전문 레스토랑은 1번 일반 식당에 통합했고 나머지는 합치거나 지우지 않았다. 원본 = `src/data/brandIndustries.ts`(번호·ID·표시 분류 한 곳), DB 값 = `job_brands.industry`(migration `20261203140000_brand_industry.sql`, 칸만 추가·기존 분류 허용 목록 불변).
| 번호 | 업종 | ID | 지금 화면 묶음(기존 7분류) | 상태 |
|---|---|---|---|---|
| 1 | 일반 식당 | restaurant | restaurant | 등록 가능 |
| 2 | 패스트푸드 | fastfood | fastfood | 등록 가능 |
| 3 | 카페·밀크티 | cafe | cafe | 등록 가능 |
| 4 | 베이커리 | bakery | bakery | 등록 가능 |
| 5 | 편의점 | convenience | convenience | 등록 가능 |
| 6 | 일반 소매점 | retail | retail | 등록 가능(전문 판매 브랜드는 들어오지 않음) |
| 7 | 배달 서비스 | delivery | delivery | 등록 가능 |
| 16 | 택배·물류·창고 | logistics | delivery | 등록 가능(택배사는 기존 배달·물류 묶음 안에서 업종만 구분) |
| 8~15, 17~24, 26, 27 | 대형마트·슈퍼마켓, 백화점·쇼핑몰, 의류·패션, 화장품, 휴대전화·전자제품, 가구·인테리어, 서점·문구, 약국, 영화관, 호텔·리조트, 놀이공원·테마파크, 헬스·스포츠, 교육·학원, 주유·자동차 서비스, 미용·헤어숍, 병원·의료 서비스, 보안·경비, 아이스크림·디저트 | mart, department_mall, fashion, cosmetics, electronics, furniture, books_stationery, pharmacy, cinema, hotel_resort, theme_park, fitness_sports, education, auto_service, beauty_salon, medical, security, dessert | 없음 | **등록 보류 `category_pending`** — 화면 디자인(V3)을 바꾸지 않는 조건에서 이 업종 브랜드를 묶을 화면 분류가 없다 |
| 25 | 은행·금융 | finance | 없음 | **등록 보류 `policy_restricted`** — 기존 직무 정책이 대출·신용·금융 영업 직무를 제외한다(`policy/job-posting-rules.json` loan_role·finance_company) |
- **기존 7개 분류의 브랜드는 재분류 0건**: 기존 브랜드의 업종은 기존 분류와 같은 값(예: SPX Express는 택배사지만 매핑이 불확실한 변경이라 기존 delivery 유지, 기준 5). 브랜드 ID·별칭·공고 연결·로고·공고 대표 이미지는 그대로다(기준 5·6).
- **제한 업종은 보류로만 관리**한다(기준 3): 은행·금융 후보가 생기면 `held(policy_restricted)`로 두고 다른 업종 작업은 멈추지 않는다. 27업종 중 이 설계가 근거를 찾은 제한은 은행·금융 하나뿐이다. 교육·학원·호텔·병원·보안은 저장소에서 제한 근거를 찾지 못해 제한으로 두지 않았다(근거가 확인되면 목록의 `restriction` 한 줄로 추가). 이전 문장의 "학원·호텔·금융은 브랜드가 아니다(기존 기준)"는 근거 없는 서술이어서 삭제했다.
- **후보 96건 → 업종 배정**(`data/brand-candidates.json`의 `industry`): 등록 18(재분류 없음) · 후보 52(식당 9·패스트푸드 7·카페 10·베이커리 4·편의점 5·일반 소매 2·배달 8·택배·물류 7) · 보류 26(마트 8·디저트 4·전자 5·의류 3·약국 3·가구 1 = 화면 분류 없음 24, 유아용품 2 = 27업종에 맞는 업종이 없어 `no_matching_industry` — 임의로 끼워 넣지 않음). 택배사 7곳은 업종 택배·물류·창고, 승차·배달 플랫폼은 배달 서비스.
- **순차 등록**(기준 4): 후보마다 공식 출처·지점 3곳↑·별칭 충돌을 확인해 `verified`로 올린 것부터 등록 migration(`node scripts/ops/brand-candidates.mjs --sql`로 초안)으로 묶음 PR을 만든다. 등록 SQL은 `industry`를 함께 넣고 `apply_logo_to_jobs`는 기본 false(공고 대표 이미지 불변). 점검기는 후보가 업종의 화면 분류와 어긋나거나 제한·화면 분류 없는 업종을 후보로 올리면 막는다.
- **대표 결정 1건(보류 해제 조건)**: 보류 `category_pending` 업종(위 20개)은 디자인을 바꾸지 않으면 채용관 화면에 묶을 곳이 없다. 표시 방식(새 분류 칩 추가 또는 기존 분류 아래 묶음)이 정해지면 그때 `displayCategory` 값을 채우고 필요한 분류 CHECK 확장(`DROP CONSTRAINT`, 대표 승인 기록 필요)을 별도 PR로 한다. 그 전에도 보류는 다른 업종의 등록을 막지 않는다.

## 0. 선행 확인 두 가지 (설계 가정, v2 이전 서술 — 28개는 업종 후보였고 대표가 2026-12-04에 27업종 목록을 확정해 전달함: 위 「27업종 확정」)
1. **「기존 28개 후보」 원본은 저장소·이 세션 기록에서 찾지 못했다 [미확인].** 그래서 §6 신규 목록은 (현재 보유 + 공개 체인 정보로 만든 초안) 한 장이며, 대표님 28개와 합치는 규칙을 §6-3에 고정했다(이름·slug 정규화 일치 = 중복, 28개에만 있으면 누락 추가). 28개 원본이 오면 §6-3 규칙대로 한 번 합치면 끝나고 §1~§5·§7~§9는 바뀌지 않는다.
2. 초안 목록의 지점 수·공식 사이트는 **전부 미검증**이다. 등록 전에 기존 기준(공식 출처 지점 3곳 이상, 공고 업체명·주소 일치 — Lee 2026-11-01)으로 한 브랜드씩 확인한다.

## 1. 현재 구조 (재사용 대상) [직접 확인]
| 요소 | 위치 | 핵심 |
|---|---|---|
| 브랜드 표 | `public.job_brands` | `category`(CHECK 7값: fastfood·restaurant·cafe·bakery·convenience·retail·delivery), `domain`, `logo_url/_source_url/_sha256`(한 세트), `featured`, `active`, `verified_branches(≥3)`·`evidence_*`. 쓰기는 `admin_upsert_brand()`·migration 두 길뿐 |
| 별칭 표 | `public.job_brand_aliases` | 브랜드당 `is_primary` 1개, 범용 단독 별칭 거부 목록(`gsm·sm·coffee·cafe·food·mart·group·express…`) |
| 공고↔브랜드 연결 | `data/brandDirectory.jobMatchesBrand` | 별칭을 `normalizeViText`(성조·대소문자·공백 정규화)로 **회사명 또는 제목에 부분 일치**. 저장된 연결 칸은 없고 화면이 매번 계산 |
| 건수·그룹 | `computeBrandCounts`(0건 제외)·`groupBrandsByCategory`(업종 순서표 1곳) | 웹 메가메뉴·`/franchise-jobs`·앱 격자·앱 홈 줄이 같은 함수 |
| 브랜드 목록 공급 | `BrandsContext`(웹·앱·SSR)·`lib/brandRows.assembleBrands`(서버 로고 찾기도 공유) | |
| 로고(브랜드 쪽) | `lib/brandLogo.brandImageUrl` | `logo_url`(공식 그림) → 없으면 `domain` 사이트 아이콘 |
| 공고 대표 이미지 | `lib/companyLogo.jobRepresentativeImageUrl` | **브랜드 로고 → 공고 사진 → 회사 웹사이트 아이콘 → 업종 공용 사진(`cardPhoto.photoKind`)** |
| 브랜드 후보 탐지 | `lib/brandCandidates.detectBrandCandidates` | 같은 회사 공고 2건↑, 음식·판매·배송 대분류만, 제조 대기업 제외 목록 |
| 관리자 | `components/admin/AdminBrands.tsx` | 업종 선택지는 `BRAND_CATEGORY_LABELS` 그대로, 후보 승인·무시 |
| 로고 그림 도구 | `brand-logo.yml`(discover/prepare), `brand-logo-watch.yml`, `scripts/ops/logo-check.mjs` | prepare는 `domain`이 있는 브랜드만 처리 |

**설계에 걸리는 사실 두 가지 [직접 확인]**
- (a) 공고 대표 이미지는 저장값이 아니라 **그릴 때마다 계산**한다. `brandLogoFor`는 `domain`이 있는 브랜드와 공고가 맞으면 무조건 1순위로 브랜드 로고를 쓴다 → **도메인이 있는 새 브랜드를 등록하는 순간, 그 브랜드와 맞는 기존 공고들의 대표 이미지(포스터·사진·업종 사진)가 로고로 바뀐다.** 대표님 기준 "기존 배정 이미지를 임의로 바꾸지 않는다"와 직접 부딪히는 지점이다(§5).
- (b) 업종은 DB CHECK 한 곳과 `brandDirectory.ts`(타입·라벨·순서) 한 곳이 원본이고, 관리자 화면·웹·앱은 그 표를 읽을 뿐이다 → 업종 추가는 **표 한 곳을 늘리면 모든 화면이 따라가는 구조**다.

## 2. 업종 분류표 (대표 업종 = 브랜드 주력 사업 1개) — 이전 초안(9값). 확정 업종은 위 「27업종 확정」이 이긴다
| ID | 라벨(표시) | 정의 | 상태 |
|---|---|---|---|
| fastfood | Fast food | 카운터 주문·빠른 제공·표준 메뉴(버거·치킨·피자) 중심 | 기존 |
| restaurant | Nhà hàng | 착석 서비스·테이블 주문의 식사(구이·핫팟·아시아·서양식) | 기존 |
| cafe | Cafe / Trà sữa | 음료(커피·차·밀크티)가 주력 | 기존 |
| bakery | Bakery | 빵·제과 제조·판매가 주력 | 기존 |
| **dessert** | Kem / Tráng miệng | 아이스크림·냉동/차가운 디저트가 주력 | **신규 값(DB CHECK 확장)** |
| convenience | Cửa hàng tiện lợi | 소형 점포·장시간 영업·즉석식 + 소품목 | 기존 |
| **mart** | Siêu thị / Mart | 식료품 풀라인(신선+생활)을 파는 슈퍼·대형할인점 | **신규 값** |
| retail | Cửa hàng / Bán lẻ | 비식품 전문·종합 판매(전자·가구·의류·유아·생활) | 기존 |
| delivery | Giao hàng / Dịch vụ | 물류·배송·이동 서비스 자체가 사업 | 기존 |
| (슬롯) health_beauty | Sức khỏe / Làm đẹp | 약국·화장품 전문점 — **대표 승인 전에는 retail로 둔다** | 확장 슬롯(이번 범위 밖) |
| (슬롯) leisure | Giải trí / Thể thao | 영화관·노래방·헬스 — **승인 전에는 만들지 않는다** | 확장 슬롯(이번 범위 밖) |

- (v2: 업종 추가는 27업종 목록 수신 뒤 한 번에 — 위 「27업종 반영 절차」.) 이전 초안의 **dessert·mart 2개**는 그 목록에 포함될 때 반영. 나머지 두 슬롯은 표에 자리만 적고 만들지 않는다.공장·소개소는 브랜드가 아니다(기존 기준). 은행·금융은 기존 직무 정책상 제한 업종(보류).
- 현재 보유 브랜드에 맞춰 업종을 줄이지 않는다 — 표는 시장 전체 기준이고 브랜드가 0건인 업종은 화면에 안 나온다(기존 `groupBrandsByCategory` 규칙).
- **표시 순서**(기존 순서표 한 곳 확장): fastfood → restaurant → cafe → bakery → dessert → convenience → mart → retail → delivery.
- **보조 분류**: `job_brands.secondary_category`(0~1개, 신규 칸, §9 D3). 쓰는 곳은 **검색·업종 칩 필터에 "함께 잡히기"뿐**이다. 건수 합산·메뉴 묶음·정렬·공고 대표 이미지는 대표 업종만 본다(이중 집계 방지).

## 3. 판정 기준과 경계 사례
### 3-1 대표 업종 판정 순서 (위에서 아래, 먼저 맞는 것)
1. 물류·배송·이동 서비스가 사업 본체 → `delivery`.
2. 손님이 물건을 사 가는 매장이면: 식료품 풀라인(신선+생활용품, 대형/중형 슈퍼) → `mart` / 소형·장시간·즉석식 위주 → `convenience` / 그 밖 상품 → `retail`.
3. 그 자리에서 먹고 마시는 음식·음료면 **공식 자기소개(공식 사이트·공식 페이지의 업종 표기)가 우선**, 모호하면 아래 순서:
   음료 주력 → `cafe` / 빵·제과 제조 주력 → `bakery` / 아이스크림·찬 디저트 주력 → `dessert` / 카운터 주문·표준 메뉴·테이크아웃 중심 → `fastfood` / 착석 서비스·테이블 주문 → `restaurant`.
4. 근거가 둘로 갈리면 **공식 자기소개 문구 → 대표 메뉴 구성 → 주문 방식** 순으로 정하고, 정한 근거를 `evidence_note`에 적는다. 추정으로 정하지 않는다.
5. 보조 분류는 **공식 소개가 두 업종을 모두 내세울 때만** 1개. 식사 메뉴를 곁들이는 정도는 보조가 아니다.

### 3-2 경계 사례 (판정 결과 = 예시, 등록 시 §0-2 확인 전제)
| 브랜드 | 대표 | 보조 | 이유 |
|---|---|---|---|
| Highlands Coffee | cafe | — | 식사·빵 메뉴가 있어도 음료 주력(기존 등록 그대로) |
| Phúc Long | cafe | — | 차·커피 주력 |
| Mixue | dessert | cafe | 아이스크림이 주력, 차 음료가 두 번째 축 |
| Gong Cha / KOI Thé | cafe | — | 밀크티 주력(Cafe / Trà sữa 라벨 안) |
| Paris Baguette / Tous Les Jours | bakery | cafe | 제과 제조 주력, 카페 좌석 병행 |
| BreadTalk | bakery | — | 기존 |
| Baskin-Robbins / Kem Tràng Tiền | dessert | — | 아이스크림 전문 |
| KFC / Lotteria / Burger King | fastfood | — | 카운터 주문·표준 메뉴 |
| Domino's | fastfood | — | 배달·포장 중심, 표준 메뉴 |
| Pizza Hut | fastfood | restaurant | 기존 등록 유지. 착석 서비스가 있어 보조만 부여(재분류로 공개 화면을 바꾸지 않음) |
| Pizza 4P's | restaurant | — | 착석 서비스, 자체 소개가 레스토랑 |
| Gogi House / Kichi-Kichi / Sumo BBQ | restaurant | — | 구이·핫팟 착석 |
| Circle K / GS25 / FamilyMart | convenience | — | 소형·장시간·즉석식 |
| WinMart+ | convenience | — | 소형 동네 점포(상호 변형 주의, §4) |
| WinMart / Co.opmart / Lotte Mart / MM Mega Market | mart | — | 식료품 풀라인 |
| Bách hóa XANH | mart | — | 신선 식료품 풀라인(점포는 작아도 품목 기준) |
| AEON | mart | retail | 식료품 + 복합 쇼핑몰 |
| Thế Giới Di Động / Điện Máy Xanh / MediaMart | retail | — | 전자·가전 전문 |
| Con Cưng / Bibo Mart | retail | — | 유아용품 전문(식료품 슈퍼 아님) |
| Long Châu / Pharmacity | retail | — | 약국 슬롯 승인 전까지 retail(§2) |
| Shopee | delivery | — | 기존 등록 유지(물류 거점 직무가 공고 중심) |
| Xanh SM / Grab / Be | delivery | — | 이동 서비스 |
| GHN / GHTK / J&T / Viettel Post | delivery | — | 택배·물류 |

## 4. 연결 체계 유지와 안전 장치
- **ID·별칭**: 기존 `job_brands.id`·`job_brand_aliases`·`jobMatchesBrand` 그대로. 새 연결 칸·새 매칭 함수를 만들지 않는다. 별칭이 늘 때 생기는 오탐(회사명·제목 **부분** 일치) 방지는 등록 때의 **규칙**으로 막는다:
  - 별칭은 브랜드 고유어 또는 2토큰 이상. 4글자 이하(KFC·Be·CU·J&T)와 상호 변형이 많은 별칭(WinMart / WinMart+)은 **등록 전 충돌 표**를 만든다: 활성 공고 중 그 별칭에 맞는 회사명 목록을 뽑아 다른 회사가 섞였는지 확인 후 등록.
  - 같은 모회사의 다른 브랜드는 **브랜드를 따로 등록**하고 별칭을 겹치지 않게 한다(Trung Nguyên Legend ↔ Trung Nguyên E-Coffee가 이미 그렇게 분리). 모회사 그룹 표는 만들지 않는다.
  - 범용 단독 별칭 거부 목록(`admin_upsert_brand`)은 그대로 두고, 새 목록 항목(`mart`·`express`는 이미 있음)이 필요하면 별칭 추가가 아니라 브랜드명 전체로 등록한다.
  - 한 공고가 두 브랜드에 맞으면 현재 코드는 목록 앞쪽 브랜드를 쓴다 → 등록 전 충돌 표에서 이런 경우가 0건이어야 등록한다.
- **재사용 순서**: 후보 탐지(`detectBrandCandidates`)로 실제 우리 공고에 등장하는 체인을 먼저 승인(기존 승인 절차) → 없는 체인은 §6 목록에서 순차 등록.
- 등록 기준은 그대로: 소비자가 아는 체인, 공식 출처 지점 3곳↑(`verified_branches`·`evidence_url`·`evidence_note`·`verified_on`), 공장·소개소 제외.

## 5. 이미지 분리 규칙 (브랜드 로고 ≠ 공고 대표 이미지)
- **브랜드 로고** = 브랜드 표(`logo_url` → `domain` 아이콘). 브랜드 격자·메가메뉴·홈 줄에만 쓴다.
- **공고 대표 이미지** = 기존 `jobRepresentativeImageUrl` 순서와 `photoKind`(직종·근무환경 분류, 업종 공용 사진 폴백) **그대로**. 순서·폴백 규칙은 바꾸지 않는다.
- **충돌 해소(§1-a)**: 기존 규칙상 도메인이 있는 브랜드는 공고 1순위가 된다. 확대 후에도 **기존에 배정돼 보이던 공고 이미지는 그대로**여야 하므로 아래를 기본안으로 한다.
  - **기본안(D1)**: `job_brands.apply_logo_to_jobs`(신규 칸, boolean) — **기존 브랜드는 migration에서 현재 동작 그대로 true**, **새로 등록하는 브랜드는 false로 시작**. `brandLogoFor`·`brandFor`·`needsLogoLookup`이 `domain && apply_logo_to_jobs`일 때만 브랜드 로고를 공고에 쓴다. 새 브랜드를 공고 이미지에도 쓰려면 별도로 **영향 표(바뀌는 공고 수·공고 목록 전후 이미지)**를 보고하고 브랜드별로 켠다. **[폐기 — 대표 2026-12-09: 공식 로고 등록 브랜드는 기존·신규 공고 모두 자동 적용, 칸 기본 true, 코드는 칸을 읽지 않음(migration 20261209100000)]**
  - 대안(코드 변경 최소, DB 칸 없음): 새 브랜드는 `domain` 없이 `logo_url`만 둔다(`brandImageUrl`은 `logo_url`을 쓰고 `brandLogoFor`는 `domain`이 필요해 공고 이미지는 안 바뀜). 단 지금 `brand-logo.yml prepare`는 `domain`이 있는 브랜드만 처리하고 검사표도 `domain`을 로고 등록의 신호로 쓰므로 도구 두 곳을 같이 고쳐야 하고, "도메인 없음 = 공고 이미지 영향 없음"이라는 암묵 규칙이 남는다. 그래서 기본안은 명시 칸이다.
- 로고 확보는 기존 순서 그대로: 공식 사이트 → `brand-logo.yml discover/prepare`(작업자가 눈으로 확인) → migration. 못 찾아도 등록·공고를 멈추지 않는다(이니셜 + 브랜드 색).
- 이미지 제작은 이 설계와 독립(이 설계는 파일을 만들지 않는다).

## 6. 브랜드 목록
### 6-1 현재 보유 (migration 기준 [직접 확인], 운영 행 수는 [미확인])
Jollibee · McDonald's · Pizza Hut · Americano Coffee · The Orange Coffee · Tamba Coffee · Seven Coffee · Trung Nguyên E-Coffee · BreadTalk · GS25 · SPX Express · Xanh SM (GSM) · Shopee (2026-09 최초 13개) + Highlands Coffee · Trung Nguyên Legend · Wallace(2026-11-01) + JoyThai(2026-11-03) = **17개**. NETCO POST(로고 그림 migration이 존재를 전제)·관리자 화면 승인분은 운영에서 추가됐을 수 있어 업종값 **[미확인]** — 아래 매핑은 migration 확인분만 적고, 운영 행과의 대조는 §9 1단계 항목.

### 6-2 기존 브랜드 재분류 매핑
새 표(9값)에서 **기존 브랜드가 대표 업종이 바뀌는 건 0건**이다(공개 화면 불변). 바뀌는 것은 보조 분류 1건 부여와 신규 칸 값뿐이다.
| 브랜드 | 현재 | 새 대표 | 보조(D3 시행 시) | 공고 이미지 적용(D1) |
|---|---|---|---|---|
| Jollibee | fastfood | fastfood | — | true(유지) |
| McDonald's | fastfood | fastfood | — | true |
| Pizza Hut | fastfood | fastfood | restaurant | 현재 domain 없음 → 영향 없음 |
| Americano Coffee · The Orange Coffee · Tamba Coffee · Seven Coffee · Trung Nguyên E-Coffee | cafe | cafe | — | 현재 domain 없음 |
| Highlands Coffee · Trung Nguyên Legend | cafe | cafe | — | true(domain 있음, 현재 동작 유지) |
| Wallace | fastfood | fastfood | — | true |
| BreadTalk | bakery | bakery | — | 현재 domain 없음 |
| GS25 | convenience | convenience | — | 현재 domain 없음 |
| SPX Express | delivery | delivery | — | 현재 domain 없음 |
| Xanh SM (GSM) | delivery | delivery | — | true |
| Shopee | delivery | delivery | — | true |
| JoyThai | restaurant | restaurant | — | 현재 domain 있음 → true |
※ "현재 domain 없음"은 migration 확인분 기준이며 운영에서 domain을 채웠다면 true로 옮긴다(D1은 **현재 동작 보존**이 목적이므로 `domain` 있는 행 = true를 일괄 규칙으로 쓴다).

### 6-3 27업종 목록 대조 규칙 (v2: 28개는 업종 후보)
정규화 이름(`normalizeViText` + 공백·구두점 제거)이 같으면 중복, slug 충돌도 중복 → 한 줄로. 28개에만 있고 아래 초안에 없으면 업종·단계를 §3 기준으로 지정해 추가. 초안에만 있는 것은 "대표님 후보 아님"으로 표시만 하고 우선순위를 뒤로 둔다.

### 6-4 신규 확보 대상 (v2: 원본은 `data/brand-candidates.json`, 전부 공식 출처 **[미검증]**, 지점 3곳↑ 확인 후 등록)
단계 = §9의 업종별 순차 순서. "주의" = 별칭·경계 위험.
| 단계 | 업종 | 브랜드(대표 업종 기준) | 주의 |
|---|---|---|---|
| P1 | cafe | Phúc Long · The Coffee House · Cộng Cà Phê · Starbucks · Katinat · Gong Cha · KOI Thé · Tocotoco · Passio · Phê La · Trung Nguyên 기타 | `Cộng`·`Phê`·`Passio` 단독 별칭 금지, `Gong Cha`/`Gongcha` 둘 다 별칭, `The Coffee House`는 일반 문구와 구분 |
| P2 | fastfood | KFC · Lotteria · Burger King · Domino's · The Pizza Company · Texas Chicken · Popeyes · Jollibee(기존) | `KFC` 3글자 → 충돌 표, `Domino's`/`Dominos` 둘 다 |
| P3 | convenience | Circle K · 7-Eleven · FamilyMart · Ministop · CU · B's Mart | `Circle K`는 기존 공고 주소줄에 이미 나옴 → 충돌 표, `7-Eleven`은 Seven Coffee와 별칭 분리 |
| P3 | mart | WinMart · WinMart+(convenience) · Bách hóa XANH · Co.opmart · Co.op Food · Lotte Mart · AEON · MM Mega Market · Go!/Big C | `Win` 단독 금지, `mart` 단독은 기존 거부 목록 |
| P4 | restaurant | Gogi House · Kichi-Kichi · Sumo BBQ · Manwah · Hotpot Story · Pizza 4P's · Phở 24 · Mì Cay Sasin · Cơm Tấm Cali · JoyThai(기존) | 모회사 Golden Gate의 여러 브랜드는 **각각 등록**, 이름에 `lẩu`·`nướng` 같은 일반어 단독 금지 |
| P5 | bakery | Tous Les Jours · Paris Baguette · ABC Bakery · Kinh Đô Bakery · BreadTalk(기존) | `Bakery` 단독 금지 |
| P5 | dessert | Baskin-Robbins · Kem Tràng Tiền · Mixue · Dairy Queen | `Kem` 단독 금지 |
| P6 | retail | Thế Giới Di Động · Điện Máy Xanh · FPT Shop · Nguyễn Kim · MediaMart · Vua Nệm · Con Cưng · Bibo Mart · Uniqlo · Miniso · Daiso · TokyoLife · Canifa · Long Châu · Pharmacity · An Khang | `Điện Máy`·`Thế Giới`·`Con Cưng`은 일반어와 겹침 → 전체 이름만, 약국류는 §2 슬롯 승인 전 retail |
| P7 | delivery | Giao Hàng Nhanh · Giao Hàng Tiết Kiệm · J&T Express · Viettel Post · Ninja Van · Best Express · VNPost · Grab · Be · Gojek · Lalamove · Ahamove · Coupang · Lazada · Tiki | `Express` 단독 금지, `Be`는 2글자 → 단독 별칭 불가(`Be Group` 등 2토큰), `GHN`·`GHTK` 약어는 충돌 표 |
후보 합계 78건(v2: 업종 대기 보류 26건 포함 — mart·dessert·전문 판매 14건. `retail` 줄의 전문 판매 브랜드는 retail에 넣지 않고 보류, 일반 소매는 Miniso·Daiso만). 공고가 한 건도 없는 브랜드는 기존 규칙으로 화면에 나오지 않으므로 **먼저 등록해도 보이지 않는다** — 그래서 P1~P7은 공고 유입이 많은 업종 순이고, 후보 탐지에서 올라온 체인이 §6 순서보다 항상 앞선다.

## 7. 웹·앱·관리자 공통 적용 범위 [직접 확인한 사용처 전수]
| 영역 | 파일 | 업종 확대 시 | 이미지 분리(D1) 시 |
|---|---|---|---|
| 업종 원본 | `data/brandDirectory.ts`(타입·라벨·순서) + DB CHECK | 값 2개 추가(한 곳) | — |
| 웹 메가메뉴·모바일웹 | `LayoutDesktop.tsx`·`LayoutMobile.tsx` | 순서표를 따라 자동(컬럼 분배 함수가 그룹 수에 맞춤) | `brandImageUrl` 그대로 |
| 웹 전체 목록 | `pages/FranchiseJobs.tsx` | 자동 | 현재 파일은 `domain` 아이콘만 직접 사용 → `brandImageUrl`로 통일(로고 그림 누락 불일치 정리, 동작 변경은 표시 로고뿐) |
| 앱 격자·칩 | `app/brand/brandGridModel.ts`·`BrandGridScreen.tsx` | 업종 칩이 공고가 있는 업종만 자동 확장(디자인 변경 없음, 가로 스크롤) | `brandImageUrl` 그대로 |
| 앱 홈 브랜드 줄·상세 | `HomeScreen.tsx`·`BrandDetailScreen.tsx` | 영향 없음 | 영향 없음 |
| 공고 카드·상세 | `JobCard.tsx`·`pages/JobDetail.tsx`·`app/ui/AppJobCard.tsx`·`app/detail/DetailScreen.tsx` | 영향 없음 | `brandLogoFor`만 `apply_logo_to_jobs` 반영(공통 함수 1곳) |
| 서버 로고 찾기 | `lib/logoLookup.ts`·`api/_lib/auto-location-runtime.mjs`(브랜드 select 열 목록) | 열 목록에 신규 칸 추가 | `needsLogoLookup` 판정에 같은 조건 |
| 관리자 | `AdminBrands.tsx`·`lib/adminOperations.ts`·`admin_upsert_brand()` | 업종 선택지 자동(라벨 표), 보조 업종·공고 이미지 적용 칸 2개 입력 추가, 등록 전 **충돌 표**(§4) 표시 | 적용 칸 + 영향 건수 표시 |
| 후보 탐지 | `lib/brandCandidates.ts` | 대상 `Job.category`는 지금 3개(음식·판매·배송) 유지 — leisure·health 슬롯 승인 때만 확장 | — |
| 검사 | `brandGridModel.test.ts`·`brandCandidates.test.ts`·`supabase/tests/*brand*`·`logo-check.mjs` | 새 업종 정렬·그룹 시험, 별칭 충돌 시험 | 적용 칸 켜짐/꺼짐별 공고 이미지 시험 |
**해당 없음**: 크롤러(공고 수집·등록 경로는 브랜드를 쓰지 않음 — 매칭은 화면 계산), SEO·sitemap(브랜드 URL 없음), 한국 일자리 모듈(분리 유지).

### 7-1 업종 선택 영역 확대 (대표 2026-12-04, PR-A)
- 보류했던 20개 새 업종은 별도 화면이 아니라 **기존 채용관 업종 선택 영역**에 이어 붙는다. 원본 = `src/data/brandIndustries.ts`(순서 = 표시 순서: 기존 7분류 그대로 맨 앞, 새 업종은 대표 번호 순). 화면 묶음 = `industry ?? category`이고 `groupBrandsByCategory`가 브랜드 없는(= 공고 없는) 업종을 빼므로 **공고가 있는 업종만 자동 노출**된다.
- PC웹(LayoutDesktop)·모바일웹(LayoutMobile·FranchiseJobs)·앱(brandGridModel·brandDetailModel)·관리자는 같은 공용 함수를 읽어 한 번에 적용된다. 레이아웃·CSS·승인된 화면 틀 변경 0.
- 유아용품(Con Cưng·Bibo Mart)은 28번째 **검토 중 후보**(`proposed`)다. 대표 확정 목록(27)이 아니며 DB 업종 허용 값에도 아직 없다(승인된 DB 변경 때 함께 반영).
- 새 업종 브랜드의 DB 등록: `job_brands.category`(NOT NULL·기존 7분류 CHECK)에는 업종의 **상위 묶음(family — 예: 약국→retail, 택배·물류→delivery, 영화관·호텔 등 서비스→delivery)**, `industry`에는 실제 업종이 들어간다. 화면 묶음은 industry이고 category는 DB 호환용이다.
- 유아용품은 28번째 독립 업종이다(대표 2026-12-04). 업종 CHECK 28개 확장과 관리자 업종 직접 선택(`admin_upsert_brand`의 `p_industry`)은 migration `20261203150000_brand_industry_admin`(DB 구조 변경 — 대표 Approve).
- 관리자 화면(`AdminBrands`)은 28개 업종 전체를 직접 선택·저장한다(카테고리는 업종의 상위 묶음으로 자동). 켜기·끄기·노출 수정이 업종을 바꾸지 않는다.

## 8. 디자인 불변 원칙
V3 시안·웹·앱 레이아웃은 바꾸지 않는다. 업종 칩·메뉴 그룹은 **기존 규칙(공고가 있는 업종만 표시)**으로 자동 늘어나며 새 화면·새 컴포넌트를 만들지 않는다. 앱 칩이 9개까지 늘면 기존 가로 스크롤 줄이 처리한다. 로고 모양은 기존 `brandImageUrl`·이니셜 대체 그대로.

## 9. 대표 결정 항목과 단계별 실행 체크리스트
### 결정 항목 (DB 구조·정책이라 시행 전 대표 승인 — 설계 자체는 이대로 진행 가능)
- **D1** 새 칸 `apply_logo_to_jobs` — **구현됨**(이 PR, 대표 Approve 대상 DB 구조 변경). 기존 `domain` 브랜드는 true로 현재 표시 보존. **[폐기 — 대표 2026-12-09: 공식 로고 등록 브랜드는 기존·신규 공고 모두 자동 적용, 칸 기본 true, 코드는 칸을 읽지 않음(migration 20261209100000)]**
- **D2** 28업종 `industry` 칸 — **구현됨**(칸 추가 + 통합 PR의 업종 CHECK 28개 확장). `category`는 기존 7분류(상위 묶음) 그대로라 기존 CHECK 확장은 없다.
- **D3** 보조 분류 칸 `secondary_category` — 대표 목록에 보조 분류가 없어 만들지 않는다(필요해지면 별도 결정).

### 체크리스트
**1단계 — 기반(코드·DB, PR 1~2개, 대표 승인 필요: DB 구조)**
- [ ] (운영 확인 대기) 운영 브랜드 행·업종값을 읽기 전용 공개 조회(기존 점검 경로)로 확인해 §6-1·§6-2와 대조(운영 DB 직접 접근 금지 — 승인된 읽기 경로만)
- [x] migration `20261203130000_brand_apply_logo_to_jobs.sql`(이 PR): `apply_logo_to_jobs` 추가(기존 `domain` 있는 행 = true, 그 외 false) + 운영 점검 SQL·폐기용 DB 시험. 업종 CHECK·보조 분류 칸은 27업종 목록 뒤로 분리
- [x] (이 PR) `brandRows`·`BrandsContext`·`auto-location-runtime`·`job-inspect` select에 칸 추가, 관리자 표 읽기 전용 칸(`adminOperations`·`AdminBrands`)
- [x] (이 PR) `brandLogoFor`·`brandFor`·`needsLogoLookup`에 `apply_logo_to_jobs` 조건(공통 함수 1곳) + 시험(켜짐/꺼짐/기존 5개 브랜드 공고 이미지 전후 동일)
- [ ] (v2: 표시 보존을 위해 이번에는 하지 않음 — 기존 `/franchise-jobs` 표시 그대로) `FranchiseJobs.tsx` 로고 계산을 `brandImageUrl`로 통일
- [ ] 필수 검사·approval-gate(DB 구조 = 수동 Approve) 통과 → 병합 → 운영 deploy-verify 확인
**2단계 — 보조 분류·기존 브랜드(재분류 0건 확인)**
- [ ] migration으로 Pizza Hut 보조 분류 등 §6-2 반영, 전후 브랜드 격자·메가메뉴 목록이 같은지 대조 기록
**3단계 — 업종별 순차 등록(업종 1개 = 브랜드 묶음 PR 1개, P1 → P7)**
브랜드 하나당 순서:
- [ ] 후보 탐지로 실제 공고에 나온 체인인지 먼저 확인
- [ ] 공식 출처 지점 3곳↑ 확인, `evidence_*` 기록
- [ ] 별칭 설계 + **충돌 표**(활성 공고 매칭 회사 목록, 이중 매칭 0건)
- [ ] 로고 그림: `brand-logo.yml discover → prepare`(눈으로 확인), `apply_logo_to_jobs=false`로 등록
- [ ] 필수 검사 → 병합 → 운영 브랜드 격자에 건수 반영, **공고 카드 이미지가 등록 전후 같음** 대조
- [ ] 공고 이미지에도 로고를 쓰려는 브랜드만: 영향 공고 수·전후 이미지 보고 → 대표 확인 → 그 브랜드만 true
**4단계 — 마무리·지속**
- [x] 27업종 목록 반영(이 PR): `industry` 칸·업종 목록·후보 업종 배정·점검기 규칙
- [x] (통합 PR) 28업종 전체 적용: 화면 묶음 = `industry`(상위 묶음 `category`는 DB 호환), 관리자 28업종 직접 선택·수정, 보류 `category_pending` 해제(제한 업종 은행·금융만 보류)
- [x] (통합 PR) 1차 등록 11개(ABC Bakery·Cộng Cà Phê·Starbucks·ToCoToCo·Circle K·FamilyMart·Ministop·Vua Nệm·AEON·MM Mega Market·Pharmacity) — 공식 사이트 지점 3곳↑·로고 그림 눈 확인·별칭 충돌 0(공개 공고 회사 이름·제목 대조), `apply_logo_to_jobs=false`(공고 대표 이미지 불변), 공고 자동 연결은 기존 `brandFor`가 별칭으로 처리
- [x] (통합 PR) 운영 검증: `deploy-verify.yml`의 `brand-hall-check.mjs`(읽기 전용 — 업종 28개 안 값·로고 파일 응답·별칭 이중 매칭 0)
- [ ] 나머지 후보 67개: 자동 확인에서 공식 사이트 접속 불가·매장 목록 미확인 → `candidate` 유지(`siteCheck` 기록). FPT Shop은 자체 실행기(VPS) 렌더 확인에서만 지점 32곳 확인 — 로고 맞춤 환경 확보 뒤 등록
- [ ] 슬롯 2개(health_beauty·leisure)는 대표 결정이 나올 때만 별도 설계
- [ ] 로고 그림 월간 비교(`brand-logo-watch.yml`)가 새 브랜드까지 덮는지 확인
**중단 조건**: 등록 전후로 기존 공고 대표 이미지가 바뀌는 것이 시험·대조에서 확인되면 즉시 중단하고 D1 설정을 점검한다. 한 공고가 두 브랜드에 이중 매칭되면 그 브랜드 등록을 보류한다.

## 10. 이 설계가 확인하지 못한 것
운영 브랜드 행·NETCO POST 등 관리자 승인분의 업종값, 대표님 28개 후보 원본, §6-4 브랜드의 공식 출처·지점 수, 우리 활성 공고에 각 별칭이 실제로 몇 건 맞는지(충돌 표는 3단계에서 만든다).
