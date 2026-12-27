# 대표 이미지 추가 등록 기준 (GPT·Claude 공통, 2026-11-29)

목적은 대표 이미지를 **추가 등록**하는 것뿐이다. 기존 이미지 관리·선택·자동 배정을 그대로 쓰고, 새 분류 엔진·배정 알고리즘·DB 구조·자동화는 만들지 않는다. 제작 수량은 GPT가 정하며 코드에 고정하지 않는다.

## 사진 추가 흐름 (이것으로 끝)

1. GPT가 `<직무슬러그>_<환경슬러그>_<아무 번호>.png|jpg|webp` 이름으로 ZIP을 만든다. 번호는 무시되고 **고유 번호는 등록 스크립트가 자동 부여**한다(`<직무>_<환경>_NNN`, 기존 id는 바꾸거나 재사용하지 않음).
2. ZIP 주소(또는 저장소 안 `data/image-intake/*.zip`)를 `image-register.yml`에 넣어 서버에서 실행한다. 이름 해석 → webp 최적화(300KB 이하) → 같은 그림 중복 검사 → 번호 부여 → manifest 등록 → PR → 필수 검사 → 봇 병합. AI 그림이면 `ai=true`.
3. 새 공고 배정은 기존 30분 파이프라인이 한다. 이미 배정된 공고는 바뀌지 않는다.
- 이름 규칙에 없는 슬러그는 등록하지 않고 보고만 한다 → `scripts/images/role-map.json`에 한 줄 더하면 된다(코드 수정 없음).

## GPT가 쓸 슬러그 (정식 — 이것만 쓴다)

**직무** (파일명 앞부분)

| 슬러그 | 한국어 | 공식 코드 |
|---|---|---|
| `serving` | 서빙 | 5131 |
| `cooking` | 요리사 | 5120 |
| `barista` | 바리스타·음료 제조 | 5132 |
| `kitchen_assistant` | 주방보조·설거지 | 9402 |
| `cashier` | 계산원 | 5230 |
| `cleaning` | 청소 | 9112 |
| `delivery` | 배달·배송 | 9621 |
| `forklift` | 지게차 | 8344 |
| `inventory` | 재고 관리 | 4321 |
| `packing` | 수작업 포장 | 9321 |
| `quality_inspection` | 품질 검사·선별 | 7543 |
| `sorting` | 일반 생산직(기타 산업 노동) | 9329 |
| `security` | 경비 | 540 |
| `sales` | 판매 보조 | 5223 |
| `general` | **환경 일반**(직무 미지정) | (없음 — 근무환경만 정함, 업종은 환경으로 정해짐) |

**근무환경** (파일명 뒷부분, 기존 근무환경 키로 연결)

| 슬러그 | 한국어 | 기존 키 |
|---|---|---|
| `restaurant` | 일반 식당 | `nha_hang` |
| `bbq_restaurant` | 고깃집 | `nha_hang_nuong` |
| `hotpot` | 훠궈·전골집 | `nha_hang_lau` |
| `pho` | 쌀국수·면집 | `nha_hang_pho` |
| `cafe` | 카페 | `cafe` |
| `appliances` | 가전 매장 | `ban_hang_dien_may` |
| `phone_store` | 휴대폰 매장 | `ban_hang_dien_thoai` |
| `furniture_store` | 가구 매장 | `ban_hang_noi_that` |
| `fashion_store` | 의류 매장 | `ban_hang_thoi_trang` |
| `convenience_store` | 편의점 | `ban_hang_tien_loi` |
| `factory` | 일반 공장(제품 불명) | `nha_may` |
| `electronics` | 전자 공장 | `nha_may_dien_tu` |
| `plastics` | 플라스틱 공장 | `nha_may_nhua` |
| `warehouse` | 창고 | `kho_hang` |
| `hotel` | 호텔 | `khach_san` |

- 직무와 환경을 `_`로 이어 쓴다. 예: `serving_pho_01.png`, `sorting_factory_03.png`, `cleaning_hotel_02.png`.
- **기존 별칭은 신규 제작에 쓰지 않는다**(기존 id·파일은 그대로 유지): `ordering`·`ordering_noodle`→`serving`, `beverage_preparation`→`barista`, `dishwashing`→`kitchen_assistant`, `fast_food`·`korean_restaurant`→`restaurant`, `bun_cha`→`pho`.
- 환경을 알 수 없는 사진은 환경 슬러그를 억지로 고르지 않는다. 가장 가까운 일반 환경(`restaurant`·`factory`)을 쓰고, 세부 환경을 모르는 공고는 기존 대체 이미지 선택이 처리한다.

## 환경 일반 사진 (대표 2026-12-02 A-2안)

- 직무가 맞지 않는 공고(예: 카페 공고인데 직무 코드가 4221로 분류된 5건)에 직무가 정해진 사진을 무조건 배정하지 않는다. 대신 **같은 근무환경의 '환경 일반'(직무 미지정) 사진**을 후보로 쓴다.
- 파일 이름: `general_<환경슬러그>_<번호>.png` (예: `general_cafe_01.png`). 직무는 비워 두고(roles 빈 목록) 업종은 환경으로 정한다(`scripts/images/role-map.json` `environment_groups`: 카페·식당→`am_thuc_do_uong`, 가전·휴대폰·가구·의류·편의점→`quan_ly_ban_hang`, 공장·창고→`san_xuat_xay_dung`, 호텔→`dich_vu`).
- 선택은 위 ①②③이 모두 비고 공고의 근무환경이 특정된 경우에만 새 ④ 단계로 간다: 업종·직무가 달라도 같은 환경(또는 상위 환경)의 환경 일반 사진 → 없으면 ⑤ 중립 기본/기존 사진. 업종·직무 분류, 이미 배정된 번호, 브랜드 로고·공고 사진은 그대로다. ③ 업종 일반은 환경이 적힌 사진이면 같은 환경일 때만 쓴다.
- 환경 일반 사진은 아직 0장이다(이미지 공급은 별도 진행). 공급되면 새 묶음 병합 직후 자동 배정 경로(#1333)가 비어 있는 공고에 배정한다.

## 기존 선택·대체 (그대로 재사용, 변경 없음)

선택 순서: ① 직무 코드 + 근무환경 → ② 같은 직무의 환경 없는 사진 → ③ 업종 일반 사진 → (A-2) 같은 근무환경의 환경 일반 사진 → 중립 기본/기존 사진(`src/lib/cardPhoto.ts`). 종류 불명 식당·제품 불명 공장·세부 직무 불명 청소·경비처럼 사진이 없는 경우를 현재 코드로 돌려 보면 모두 임의 추정 없이 기존 사진 또는 기본 사진으로 간다 [직접 확인, 2026-11-29 master].

**실제 확인된 선택 오류 1건**(수정은 이 문서 범위 밖, 별도 최소 수정): 직무 코드가 `5`·`51`처럼 짧으면 `roleMatches`(`cardPhoto.ts`)의 거꾸로 접두 일치 때문에 같은 환경의 다른 직무 사진이 후보에 들어온다(`5`+`nha_hang` → 요리사·패스트푸드·한식 사진 포함 8장) [직접 확인].

## 등록 현황 (참고)

2026-11-29 master 기준 64장·27개 시리즈, 중복 id·파일·sha256 없음. 시리즈별 다음 번호는 스크립트가 계산하므로 GPT는 신경 쓰지 않는다.

## 사진 공급이 필요한 곳 (2026-11-29, 배정기 dry-run 후보 없음 목록 — 별도 사진 세션이 공급)

위 규칙으로 후보가 없는 (업종/직무 코드/환경). 이 PR은 사진을 만들거나 등록하지 않는다(기존 직무·환경 판정만 고침).

- `quan_ly_ban_hang` / 5223 판매원 · `cskh_kinh_doanh` / 422·3334 · 부품 조립 8202(`san_xuat_xay_dung`, 환경 `nha_may`·핸드폰 부품 공장) · `dich_vu` / 540 경비 · `van_phong` / 4406 사무 보조 · `lai_xe_giao_hang` / 8322 운전기사 · 식품 공장 9321(`nha_may`) · `am_thuc_do_uong` 환경 불명 일반(`nha_hang`)
