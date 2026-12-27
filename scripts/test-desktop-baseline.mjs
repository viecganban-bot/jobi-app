// 2026-12-26: JobDetail.tsx·index.css — 대표 "제안한 직무별 급여 추출 방식으로 진행 … 상세 페이지 상단에 급여가 표시되지 않는 문제": 직무마다 급여가 다른 공고만 상단 급여 자리의 'Theo vị trí' 문구 대신 직무별 금액을 한 줄씩(3개까지, 넘으면 2개 + 나머지 수). 휴대폰 급여 칸 금액 너비. 그 밖의 칸·순서·다른 공고 변경 없음. 기준값 갱신.
// 2026-12-26: LayoutDesktop.tsx — 대표 "움직이는 로고 적용"(영상 시안 확인): 머리 줄 로고를 AnimatedLogo로(같은 자리·같은 크기, i 위 도넛이 떨어져 파랑이가 먹음). 메뉴·버튼·순서 변경 없음. 기준값 갱신.
// 2026-12-26: DesktopHomeMapExplorer.tsx — 대표 "막대바 두께를 2배로 하자": 거리 막대가 채워진 만큼을 CSS에 넘김(모양은 nearHome.css). 배치 변경 없음. 기준값 갱신.
// 2026-12-26: HomeDesktop.tsx·DesktopHomeMapExplorer.tsx — 대표 "전체 공고 수로 바꿔": 맨 아래 흰둥이 띠의 건수와 목록을 지도 범위(12-25)가 아니라 사이트 전체 공고로. 카드·칸·순서 변경 없음. 기준값 갱신.
// 2026-12-25: DesktopHomeMapExplorer.tsx — 대표 "이거를 통근버스 옆에다 배치": 반경 막대를 오른쪽 끝에서 통근 버스 단추 바로 옆으로 옮김(급여·고용형태는 오른쪽 그대로). 기준값 갱신.
// 2026-12-25: DesktopHomeMapExplorer.tsx·HomeDesktop.tsx·LayoutDesktop.tsx·JobDetail.tsx — 대표 "월급은 하나만"·"일단 진행하고"(사이트 점검 목록): 최대 월급 칸 삭제, 맨 아래 전체 건수·목록을 고른 위치와 같게, 메뉴 화살표를 눌러도 닫히지 않게, 근무지 한 곳의 위치 확인 문구는 지도 아래 한 번만, 한국어 급여 칸은 '500만 동 이상'. 틀 변경 없음.
// 2026-12-24: HomeDesktop.tsx — 대표 "꼭 봐야 할 공고 밑에 4줄만 있으니까 너무 허전하잖아, 한 10줄까진 만들자": PC 꼭 봐야 할 공고를 가로 넘김 대신 4칸씩 아래로 최대 10줄. 그 아래 전체 공고 보기 흰둥이 띠. 카드·칸 폭은 그대로, 모바일 변경 없음.
// 2026-12-24: HomeDesktop.tsx·index.css — 대표 "다 영상으로 보이고 글은 그대로"·"클릭을 하게 할 수 있는 유도 장치"(데모 demo/home-hero-full, 한국 사이트의 지금 공고를 자동으로 받아 옴): 배너 전체에 영상, 글자 색만 흰색, 한국 일자리 버튼 → 실제 공고 한 줄 + 배너 전체 클릭, 소리 켜는 스피커 단추. 칸 높이·순서와 모바일 변경 없음. 기준값 갱신.
// 2026-12-24: LayoutDesktop.tsx — 대표 "이 사진으로 메인 상단으로 꾸미자"·"너무 작다"·"운영에 적용"(데모 demo/logo-wordmark): 머리 줄 로고를 3D 글자+캐릭터 그림 하나로. 메뉴·버튼·순서 변경 없음. 기준값 갱신.
// 2026-12-24: HomeDesktop.tsx·DesktopHomeMapExplorer.tsx — 대표 "운영에 적용"(데모 demo/near-new-white): 새 일자리 줄을 흰 카드+작은 사진으로, 주요 일자리에 나온 공고는 이 줄에서 뺌. 공고 3칸 + 전체 보기 1칸(전체 목록 주소 allHref를 넘김). 다른 칸·순서 변경 없음. 기준값 갱신.
// 2026-12-24: HomeDesktop.tsx·index.css — 대표 "이 사진을 대체하자"(캡처: PC 메인 한국 일자리 배너, 데모 demo/home-hero-video): 배너 배경 사진만 일하는 사람들 영상(소리 없음)으로 바꿈. 가로지르던 흰 한국 일자리 박스·국기는 왼쪽 작은 검정 버튼으로(대표 "너무 유치해"·"B로"). 글자·칸 높이·순서와 모바일 변경 없음. 기준값 갱신.
// 2026-12-24: HomeDesktop.tsx·DesktopHomeMapExplorer.tsx — 대표 "삭제하지말고 구성은 남겨야지": 유료 지정이 없어도 주목할 기업·꼭 봐야 할 공고 칸을 일반 공고로 채워 남김(pickAdRows), 지도 옆 목록에 보이는 공고는 빼고 채움. 카드 모양·순서 변경 없음. 기준값 갱신.
// 2026-12-24: DesktopHomeMapExplorer.tsx — 대표 "7일로 바꾸고": 새 일자리 기준 오늘 → 최근 7일에 맞춰 조건 이름만 newOnly로 바꿈. 화면 틀 변경 없음. 기준값 갱신.
// 2026-12-24: DesktopHomeMapExplorer.tsx — 대표 "그 다음에 열릴 때는 내 위치로": 내 위치 단추로 허용한 것도 기억(허용 여부만, 좌표 저장 없음). 기준값 갱신.
// 2026-12-23: DesktopHomeMapExplorer.tsx — 대표 "내 위치를 눌러야 위성으로 내 위치를 확인하지": 지도 위 단추에 글자(Vị trí của tôi)를 넣고, 누르면 위성 사진으로 내 위치를 가까이 보여 줌(useMyLocationView). 기준값 갱신.
// 2026-12-23: HomeDesktop.tsx·DesktopHomeMapExplorer.tsx·index.css — 대표 지시(데모 demo/home-redesign): PC 주요 일자리 칸을 지도 바로 아래(오늘 신규 위)로 옮기고 위 간격만 맞춤. 카드 모양 변경 없음. 기준값 갱신.
// 2026-12-23: HomeDesktop.tsx·LayoutDesktop.tsx·DesktopHomeMapExplorer.tsx·index.css — 대표 「Việc gần tôi 메인 디자인 개편」 시안: A등급 → 지도 60%·목록 40%(목록만 스크롤) → 오늘 신규 → B·C등급 순서, 긴 전체 목록은 전체 보기로. 모바일 외 화면·상세·공고 카드 변경 없음. 기준값 갱신.
// 2026-12-23: index.css — 대표 "1280px 적용"(데모 demo/pc-1200): PC 메인 본문 폭 1,280px(머리 줄·바닥과 좌우 끝 맞춤)·회색 바탕·구역 간격·조건 칸 한 줄. 모바일·공고 카드·상세 변경 없음. 기준값 갱신.
// 2026-12-23: JobDetail.tsx·index.css — 대표 "브랜드 색 배경 적용"(데모 demo/brand-color): 전용 사진 없는 프랜차이즈 공고의 ④ 머리 그림만 공용 사진 대신 브랜드 색 + 로고. 칸·순서·크기·글자 변경 없음. 기준값 갱신.
// 2026-12-22: DesktopHomeMapExplorer.tsx — 대표 "목록 보기는 빼고 지도 크게 보기 한 번 누르면 커지고 한 번 누르면 작아지고": 단추 한 개로 전환(커진 상태 글자는 지도 작게 보기). 기준값 갱신.
// 2026-12-22: HomeDesktop.tsx — 대표 "이대로 적용"(사람인 참고 데모 demo/paid-top-cards): PC 추천 4칸을 유료 공고 칸(높이 260px, 마우스 올리면 펼침)으로. 모바일·일반 카드 변경 없음. 기준값 갱신.
// 2026-12-22: index.css — 대표 "현재 사이즈에서 2배로 키워"(3분의 1만 줄이고 3분의 2를 남기라는 뜻이었음): PC 메인 목록·지도 칸 높이를 처음의 3분의 2로(--hmx-h). 기준값 갱신.
// 2026-12-22: index.css — 대표 "이거 사이즈 3분의 1로 줄이자, 높이를 … 현재 기준의 3분의 1"(캡처: PC 메인 왼쪽 목록·일자리 지도): 두 칸 높이를 3분의 1로(--hmx-h). 지도 크게 보기·모바일·칸 순서 변경 없음. 기준값 갱신.
// 2026-12-22: DesktopHomeMapExplorer.tsx — 대표 "위치를 PC 브라우저 localStorage에 저장하면 안 됨": 아래 12-21 '이 브라우저에 기억'을 없애고, 로그인 사용자가 직접 고른 지역 이름만 계정에 저장·복원(components/home/useAccountMapRegion.ts). GPS 좌표는 저장·전송 없음. 칸·순서·치수·CSS 변경 없음. 기준값 갱신.
// 2026-12-22: index.css — PC 메인 지도 목록(.hmx) 공고 그림을 84px → 70px(모든 공고 카드 그림 70×70 검사 기준, 84×70으로 비율이 틀어져 있던 것). 기준값 갱신.
// 2026-12-21: DesktopHomeMapExplorer.tsx — PC 목록 불러오는 중 글자를 아래 조건 칸과 겹치지 않게(Đang tải danh sách việc làm…). 기준값 갱신.
// 2026-12-21: index.css — 대표 "공고 4개 정도 들어가는 크기": PC 메인 지도 왼쪽 목록(.hmx) 안에서만 공고 카드를 가로 한 줄형(그림 왼쪽 84px·회사·제목·지역·급여 오른쪽)으로. 카드 내용·순서·다른 화면 카드 변경 없음. 기준값 갱신.
// 2026-12-21: DesktopHomeMapExplorer.tsx·index.css — 대표 "크게 보기가 왜 2개나 있어? 수정해": 지도 카드 머리의 중복 지도 크게 보기 버튼(.hmx-big) 삭제, 위쪽 목록 보기/지도 크게 보기 한 쌍만 남김. 기준값 갱신.
// 2026-12-21: DesktopHomeMapExplorer.tsx·index.css — 대표 시안(이미지) 그대로: PC 메인 지도를 위쪽 필터 한 줄(위치·검색 반경·최소~최대 월급·근무 형태·일자리 검색) → 제목·정렬·목록/지도 크게 보기 → 왼쪽 공고 목록 40%(기존 JobCard) · 오른쪽 일자리 지도 60%(제목·범례) → 화면 안내 줄(.hmx). 모바일 배치·공고 카드 틀·지도 기능 변경 없음. 기준값 갱신.
// 2026-12-21: DesktopHomeMapExplorer.tsx — 대표 "한 번 위치를 정하면 다음에 Hoàn Kiếm으로 가지 말고 그 위치로": 지도 출발 위치(지역 선택·지도에서 고른 곳·Gần tôi)를 이 브라우저에 기억해 다음 방문 때 씀(lib/mapOrigin.ts). 칸·순서·치수·CSS 변경 없음. 기준값 갱신.
// 2026-12-22: JobDetail.tsx — 대표 「연락처 공개 응답 노출 중대 장애」: 전화·Zalo 단추를 누를 때만 번호를 받는 JobContactLink로 바꿈(같은 a 태그·className·글자). 칸·순서·치수·CSS·문구 변경 없음. 기준값 갱신.
// 2026-12-20: HomeDesktop.tsx — 대표 "조건으로 일자리 찾기 칸 빼자 — 그 자리에 안 어울림"(캡처: PC 메인 지도 아래 칸): 10-22에 목록 위로 옮긴 기간·계약/보험 조건 칸(HomeJobFilters)을 뺌. 지도·카드·나머지 틀 변경 없음. 기준값 갱신.
// 2026-12-15: JobDetail.tsx — 대표 "번역 2단계 검증·결함 수정"(운영 재검증): 상세요강 칸 위 근무조건 줄(이름표: 값)을 tr()로 감쌈(모바일 Thời gian làm việc 등이 번역 안 됨). 칸·순서·치수·CSS 변경 없음. 기준값 갱신.
// 2026-12-15: JobDetail.tsx — 대표 "번역 2단계 검증·결함 수정": 같은 회사 다른 공고 제목에 저장된 제목 번역(titleTr, 카드와 같은 함수)만 더함. 칸·순서·치수·CSS 변경 없음. 기준값 갱신.
// 2026-12-15: HomeDesktop·LayoutDesktop·DesktopHomeMapExplorer·JobDetail — 대표 "번역은 같이해, 베트남 사이트는 하이쿠": 1단계 번역(고정 사전 <T>/t() 글자 감싸기, 메뉴 줄 오른쪽 언어 버튼 LangSwitcher 하나 — 첫 줄 버튼 묶음은 그대로)과 2단계 저장 번역(상세 제목·상세요강 줄을 tr()로). 칸·순서·치수·CSS 변경 없음(index.css·apply.css 기준값 그대로). 기준값 네 개 갱신.
// 2026-12-14: JobDetail.tsx — 대표 "사진 분류 영구 강제": ④ 그림을 고르는 입력을 저장된 사진 분류(photoClass) 한 인자로 바꿈(회사·제목 낱말 입력 삭제). 틀·칸·CSS·문구 변경 없음. 기준 해시 갱신.
// 2026-11-30: JobDetail.tsx·index.css — Lee "이메일 지원 기능"(#1294): 기존 연락 박스(PC)·하단 연락 바 안에 Gửi email 버튼 하나만 추가(원문 이메일이 있을 때만, Zalo 버튼과 같은 칸·크기, 색만 구분). 상단 카드·4칸 구성·순서·간격 변경 없음, 전화·Zalo·내부 지원 유지. 이 기준값 두 개만 이번 변경으로 갱신.
// 2026-11-28: index.css — 웹 휴대폰(≤640px)만: /cong-dong 목록 표(table-layout: fixed)·/ho-so 이력서 칸(격자 최소 폭 0, 미리보기만 안에서 가로 스크롤) 옆으로 밀림 고침(운영 화면 점검에서 가로 659·477px 확인). PC 규칙·승인된 공고 카드·상세 틀 변경 없음.
// 2026-11-28: JobDetail.tsx — Lee "AI 생성 이미지에 Ảnh minh họa (AI) 표시 적용": ④ 머리 그림(.jd2-desc-visual) 안에 AI 그림일 때만 작은 반투명 문구 칸 하나(AiPhotoBadge) 추가. 칸·순서·치수·간격 변경 없음(절대 위치, 실제 기업 사진에는 없음).
// 2026-11-27: JobDetail.tsx — Lee "고정 이미지 배정 마무리 지시"(#1182 적용 뒤): ④ 그림 선택에 고정 배정 번호(representativeImageId) 한 인자만 더 넘김. 틀·칸·CSS·문구 변경 없음.
// 2026-11-27: JobDetail.tsx — Lee "최소 수정 설계 승인"(직무 중심 대표 이미지, #1180): ④ 그림을 고르는 입력 두 곳만(photoCategory(job)·대표 직무 코드)을 카드와 같게 맞춤. 틀·칸·CSS·문구 변경 없음.
// 2026-11-25: JobDetail.tsx — 구조 정리 4번(웹·앱 중복 업무 처리 정리, 대표 지시): 급여 줄 접기·수당 메모 판정·고용형태 글자·복리후생 7칸 켜짐 판정을 lib/jobDetailDerive.ts 한 곳으로(앱 상세와 공용). 화면 결과·틀·칸·CSS 변경 없음 — 마스터와 브랜치를 각각 빌드해 운영 공고 8건을 PC·모바일로 비교해 16/16 동일, 기준 공고 회귀 시험(jobDetailSections.test.ts) 추가. 대표 승인 요청 중(PR).
// 2026-11-13: JobDetail.tsx — Lee "A3 적용 승인"(#740, R2 #728): 급여 칸 나누기를 conditionLines.salaryParts 한 곳으로(소수점 쉼표 8,5가 두 줄로 끊기던 것만 고침). 틀·칸·CSS 변경 없음.
// 2026-11-11: JobDetail.tsx — Lee "사진 안 맞는다"·"3개 사진이 안 맞는데"·"덧대기": ④ 그림을 카드 사진과 같은 종류(cardPhoto 한 곳: 공장=회사 이름·제목만, 가게·식당=원문까지)로 고르게 글만 넘김. 틀·칸·CSS 변경 없음.
// 2026-11-11: index.css — 모바일(760px 이하)만: 상세 등록일 줄 한 줄+…·하단 연락 바 버튼 최소 폭 0(가로 넘침, 자동 캡처로 확인). PC 규칙 변경 없음.
// 2026-11-10: JobDetail.tsx·index.css — Lee "처음으로 마음에 드는"·"가자": 상세 ④ 꾸민 본문(DetailRich: 큰 급여·알약·형광펜 소제목·아이콘 카드·절차 화살표·복리후생 타일·전화 버튼) + 업종별 색 13가지, 휴대폰 그림 머리 회사 이름 한 줄. ①②③·상단 카드·KDA 틀 변경 없음.
// 2026-11-10: index.css·JobDetail.tsx — #563 업종 그림 머리·색 막대 상자 CSS(Lee 데모 "상단은 마음에 들어"). / Lee "세부구성은 왜 안바꿔?"·"우리 AI 이미지 넣어야지"(데모): 10-30 확정 자리로 원문 줄 나눔(① Phụ cấp·Thưởng·근무시간, ② Yêu cầu khác, ④ 6칸) + #563 업종 그림 머리. 4칸 순서·상단 카드 틀 변경 없음, KDA 제외.
// 2026-11-10: JobDetail.tsx — Lee "Mức lương 왜케 지저분해"(글 모형 #647): 급여 칸 줄 정리(위 금액 반복·제목·대문자 줄 빼고 3줄) + 금액 옆 'chưa tính tăng ca'. 칸 순서·위치 등 틀 변경 없음.
// 2026-11-10: JobDetail.tsx — #646 화면 대조 검사: 상단 제목 계산을 공용 함수 detailTitle(companyBranch.ts)로 옮김(화면·검사가 같은 함수, 결과 같음 — #642와 같은 식). 틀·CSS 변경 없음.
// 2026-11-08: index.css — Lee "적용해도 괜찮아"(데모 A안): 휴대폰(≤640px)에서만 정렬 줄(JobsListToolbar) 칸이 넘치면 아래 줄로. PC 틀·CSS 동작 변경 없음(폭 1280 정렬 줄 위치·크기 수정 전후 같음).
// 2026-11-09: JobDetail.tsx·index.css — Lee "2번"(#579): 연락처 없을 때만 PC 안내 상자를 제목 줄에 띄우지 않고 흐름에 둠(표·지도 겹침 고침). 연락처 있을 때 Gọi/Zalo 배치·모바일·KDA 틀 변경 없음.
// 2026-11-09: JobDetail.tsx — Lee "적용"(demo/legacy-frame): 예전 Quyền lợi 틀 3건(sb-4878·4879·4982)을 새 4칸 틀로 합치고 그 틀 전용 코드 삭제. KDA 틀·데이터 변경 없음.
// 2026-11-08: JobDetail.tsx — Lee B안("B로 바꾸고"·"마무리먼저"): 간편 템플릿으로 쓴 공고는 ④ 상세요강을 템플릿 모양 그대로(description_html), 추가 고용형태 이름. 다른 칸·KDA 틀 변경 없음.
// 2026-11-08: JobDetail.tsx — Lee "3 적용": 공고 등록 미리보기용 previewJob 입력(/xem-truoc-tin, 단추 막힘·안내 한 줄). 공개 상세 화면 틀 변경 없음.
// 2026-11-08: JobDetail.tsx — Lee "운영 링크만 빼고 통일": 문구 속 이름 Việc Gần Bạn → Việc gần Bạn(글자만). 틀 변경 없음.
// 2026-11-08: LayoutDesktop.tsx — Lee "로고는 하나로 맞춰 브라우저 탭으로": 머리 줄 로고 글자 Việcganban → Việc gần Bạn. 틀 변경 없음.
// 2026-11-08: LayoutDesktop.tsx — Lee 지시("메인 화면만 빼고 다 적용"): 머리 줄·메뉴·바닥 알바몬 기준(검색 칸, 메뉴 이모지 빼기·4칸 배열, 바닥 SiteFooter). 메인 본문·공고 카드·상세 변경 없음. (#542 메뉴·바닥 링크 추가로 master가 이미 달랐음)
// 2026-11-07: 기준값 갱신 — LayoutDesktop.tsx는 #520(Lee 승인: 브랜드 로고 그림 우선, 메뉴 로고 그림)으로 master가 이미 달랐음. 이번 PR(#531 카드 상호 2줄·지점 지역 줄)은 이 파일을 바꾸지 않음.
// 2026-11-06: JobDetail.tsx·index.css — Lee 데모 적용(demo/contact-separate): 4칸 중 한 칸이 통째로 없으면 상자를 빼고 아래 칸이 올라옴. Gọi·Zalo 버튼은 상자와 별도로 원래 위쪽 자리 그대로. KDA·예전 틀 변경 없음.
// 2026-11-05 Lee PC 흰 화면 오류: WebGL 초기화 예외를 잡고 비WebGL 2D 지도로 전환. 정상 PC 틀/CSS 변경 없음.
// 2026-11-05 Lee 요청: 상세 상단 대표 사진 클릭 확대. 기존 슬롯 치수·간격·하단 사진 유지.
// 2026-11-04 Lee 명시 지시: 대표 이미지 공통 순서에 images[0] 추가. 상세 하단 사진·레이아웃·CSS 변경 없음.
// 2026-11-04: JobDetail.tsx — Lee "왼쪽 자리 왜 비운거지?": 최신 틀 근무조건 칸 한쪽이 비면 보이는 항목을 두 칸에 나눔. KDA·예전 틀 변경 없음.
// 2026-11-03: DesktopHomeMapExplorer.tsx — Lee "거리재는 거 어디 갔냐, 그냥 보이게 해": 반경 칸 항상 표시(고르면 거리 검색 켜짐). 위치 칸 펼침 메뉴·중복 Gần tôi 제거(Lee "꼭 필요한 거야?" → 진행). 다른 PC 틀 변경 없음.
// 2026-11-03: LayoutDesktop.tsx·DesktopHomeMapExplorer.tsx·index.css — Lee 지시: PC 메인 왼쪽 칸 위치·급여만("거리하고 기본 금액만"), 메뉴 "Theo khu vực" 34개 성·급구 → 지역별 일자리(/viec-lam/khu-vuc), 지역별 페이지 전용 CSS(.jm-urgent-page 아래)·지도. 공고 카드·상세 틀 변경 없음.
// 2026-11-04: JobDetail.tsx·index.css — Lee 지시("데모를 좀 먼저 보자"): 최신 4칸 틀(.jd2-page--v2)만 디자인 정리(상자 높이·간격·테두리·급여 크기·상세요강·보험 짧은 표시, 여러 직무 급여 직무|금액 두 칸). KDA·예전 틀 변경 없음.
// 2026-11-03: JobDetail.tsx — Lee 지시("오케이 진행", #440): 여러 직무 공고 근무조건 급여 칸에 직무별 금액 줄(원문 그대로, 최대 3줄). 칸 순서·위치·머리 카드 등 PC 틀 변경 없음.
// 2026-11-03: JobDetail.tsx·index.css — Lee 지시(11-03 "123수정"): 급여 아래 상여·수당 줄 작은 회색 글씨·금액과 정렬(#415), 식비 수당 이름 Phụ cấp ăn·아이콘 중복 태그 숨김(#415·#416). 칸 순서·위치 등 PC 틀 변경 없음. 기준값 갱신이 늦어 master가 이미 달랐음(이 검사는 홈 파일 PR에서만 돎).
// 2026-11-01: index.css — Lee "수평 전개": 급여 표시 한 곳(SalaryText) 색 규칙 추가. PC 틀 변경 없음.
// 2026-11-01: JobDetail.tsx — Lee 지시(브랜드 로고 수평 전개): 등록 브랜드 공고는 로고 자리에 브랜드 공식 사이트 아이콘. 틀 변경 없음.
// 2026-11-01: 기준값 갱신 — master가 이미 달랐음(이 검사는 모바일 홈 파일 PR에서만 돌아 못 잡음): LayoutDesktop.tsx(#403 브랜드 로고 흰 바탕), JobDetail.tsx(#397 오토바이가 핀을 따라감), HomeDesktop·DesktopHomeMap*(이미 병합된 PR). index.css는 이번 PR(#407 Lee 적용: 공고 카드 급여 한 줄·단위 색, 모바일 목록 같은 규칙) 포함. PC 틀 변경은 카드 급여 줄 글자·색뿐.
// 2026-10-30: JobDetail.tsx — Lee 적용: 상단 복리후생 아이콘 7종 움직임(있는 것만, 칸 PC 52px·휴대폰 44px).
// 2026-10-30: JobDetail.tsx — Lee 지시: 비공개 공고를 관리자만 같은 상세 화면으로 미리 보기(맨 위 비공개 안내). 공개 화면 틀 변경 없음.
// 2026-10-30: JobDetail.tsx — Lee 지시(신규부터): 새 공고는 #4828 4칸 틀, 기존 공개 공고·KDA 그대로.
// 2026-10-30: JobDetail.tsx — Lee 지시: 근무지 1곳 위치 확정 공고 길찾기 버튼을 기준(KDA)처럼 지도 아래로.
// 2026-10-30: JobDetail.tsx — Lee 지시: 위치 확정 공고 길찾기도 기준(KDA) Google 버튼 하나로(예전 작은 버튼 두 개 제거). 다른 틀 변경 없음.
// 2026-10-30: index.css — Lee: 모든 지도 핀 한 모양(대략 위치 색 구분 없앰, 정확도는 글로).
// 2026-10-30: index.css — Lee 데모 1번 확정: 지도 핀을 빨간 물방울 + 흰 점으로(압정 모양 대체). 지도 외 변경 없음.
// 2026-10-30: index.css — Lee 지시 지도 핀 📍 압정 모양(메인·상세, PC·휴대폰 공통). 지도 외 화면 CSS 변경 없음.
// 2026-10-30: JobDetail.tsx — Lee "알바몬처럼"(먼저 sb-4828만): Quyền lợi 없이 근무조건에 받는 것 복사, 상세요강 원문 전체.
// 2026-10-29: JobDetail.tsx — Lee 결정 상세페이지 새 구성(CLAUDE.md "공고 상세페이지 구성 확정"): ② Quyền lợi 추가, 근무조건은 일하는 방식만, 02 지원 자격→모집조건. 기준 공고 sb-4824(KDA)는 기존 틀 유지.
// 2026-10-29: JobDetail.tsx 기준값을 이미 병합된 #282(Lee 승인 복수직무 표시, db2d4b8) 값으로 맞춤 — master가 이미 달랐음(이 검사는 홈 파일 PR에서만 돌아 못 잡음). 이번 PR은 JobDetail.tsx를 바꾸지 않음.
// 2026-10-29: HomeDesktop.tsx — Lee 지시("PC는 4열로 밑으로"): PC 추천 공고 4개만, 나머지는 전체 결과 4칸 목록으로. 모바일·카드 틀 변경 없음.
// 2026-10-27: LayoutDesktop freeze refreshed to already-approved master PR #273 (same source; no layout edit here).
// 2026-10-27: PR #277 / docs/plans/2026-10-26-location-single-source.md final review approved
// DesktopHomeMapExplorer canonical-only reads, DesktopGeoapify marker provenance and JobDetail canonical pins.
// index.css hash also follows approved PR #273 / 6affdc2 (HEAD equals trusted master; no CSS edit).
// HomeDesktop/canvas/apply.css freezes remain intact; all exact hash checks stay enabled.
// 2026-10-22: Lee 최종 선택 2번 — 급여 티켓(선택 금액·사각 금액표·일급/시급·협의), 검색 기준 유지.
// 2026-10-22: Lee 승인 — 급여로 찾기에 일급·시급/협의 추가, 월 금액은 공고 월급 기준.
// 2026-10-22: Lee 확정 — 월 기본급만 검색, 6/8/10/12/15M 구간. 최대 총급여 기준 폐기.
// 2026-10-22: Lee 데모 수정 — 빈 조건에서도 기존 공고 유지, 급여 버튼 재클릭 유지·명시된 최대/기본 월급만 비교.
// 2026-10-22: Lee 요청 — 기간·계약/보험 조건을 메인 공고 목록 상단으로 이동. 카드·지도 틀 유지.
// 2026-10-22: Lee 승인 — 기간별/계약·사회보험 메뉴를 급구가 아닌 전체 공고 검색으로 연결. 메뉴 모양·다른 링크 유지.
// 2026-10-22: Lee 요청 — 요약 클릭 검색 결과를 지도 바로 아래·추천 영역 위로 이동. 반경 직접 입력 단위는 m로 변경.
// 2026-10-22: Lee 요청 — PC 지도 반경을 km 숫자로 입력하고 Enter/입력칸 이탈 시 적용(기존 슬라이더·빠른 버튼 유지).
// 2026-10-22: Lee 요청 — 지도 요약 업종 클릭을 유료 추천과 독립된 하단 결과·선택 해제·20개 페이지·스크롤에 연결(데모, 데이터 축적 후 테스트).
// 2026-10-22: Lee 요청 데모 — PC 지도 오른쪽 공고 목록을 현재 화면·반경의 업종 요약으로 변경. 모바일·카드 틀 유지.
// 2026-10-21: Lee 반경 검색 수정 — 대표 위치 포함 결과 문구를 실제 필터와 일치.
// 2026-10-21: Lee 2~5번 — 지도 정확도·점 선택·직선거리 제거, PC 화면 안 공고 목록, 핀 창 B안(데모만).
// 2026-10-21: fix/fit-after-pins — 위치 다음에 도착한 핀 재조정만 변경, PC JSX/CSS 변경 없음.
// Compare restored PC sources to immutable pre-mobile source hashes, allowing import redirects only.
// 2026-10-21: JobDetail.tsx — 상세 지도 핀을 메인 지도와 같은 점으로(Lee: '핀 위치가 안 맞는다, 큰 문제').
// 2026-10-21: index.css — 위치 창 안내 한 줄(Lee 지시).
// 2026-10-21: DesktopHomeMapExplorer.tsx — 내 위치를 켜면 가까운 공고 핀까지 보이게(Lee '메인 화면에 핀이 없어').
// 2026-10-20 밤: LayoutDesktop.tsx 메뉴 업종 링크를 실제 업종 값으로 고침(Lee: 'Sản xuất 눌렀는데 안 나와').
// 2026-10-20: JobDetail.tsx·index.css·DesktopHomeMapExplorer.tsx 기준값을 Lee 지시 변경(#148 근무조건 줄, #161 길찾기, #163·#165 상세요강, 첫 방문 위치 허용 창) 반영값으로 갱신. master에서 이미 #148 이후 기준값과 달랐음(이 검사가 홈 파일 PR에서만 돌아 못 잡음).
// 2026-10-18: JobDetail.tsx·index.css 기준값을 Lee 지시 변경(PR #136·#137·#138·#140·#145·#146) 반영값으로 갱신. 상세 화면 틀은 이제 도면(결정 0005)으로도 검사.
// 2026-12-24: HomeDesktop.tsx·LayoutDesktop.tsx·JobDetail.tsx — 대표 "화면 이름도 변경": 서비스 이름 Việc gần Bạn → Việc gần tôi(글자만). 틀 변경 없음.
// 2026-12-25: HomeDesktop.tsx — 대표 "주요 일자리랑 주목할 기업 각 세 줄씩": 두 칸을 4칸 3줄로. 그 밖의 틀 변경 없음.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
const baseline = [
  {
    "path": "src/pages/HomeDesktop.tsx",
    "sha256": "ba76ce751784f24e06c855f0fc62d648f97f82811e7c1c15989620038997abb0",
    "restore": [
      [
        "../components/home/DesktopHomeMapExplorer",
        "../components/home/HomeMapExplorer"
      ]
    ]
  },
  {
    "path": "src/components/LayoutDesktop.tsx",
    "sha256": "6280ea0743e59ada1e2da92968a010154d587dc91824e5720f96aa8becd62bd0",
    "restore": []
  },
  {
    "path": "src/components/home/DesktopHomeMapExplorer.tsx",
    "sha256": "4baba95934a2c8fe7ac79e856c62105e5afac25fa0e74c08e609fe1b6916e50e",
    "restore": [
      [
        "'./DesktopHomeMapCanvas'",
        "'./HomeMapCanvas'"
      ]
    ]
  },
  {
    "path": "src/components/home/DesktopHomeMapCanvas.tsx",
    "sha256": "3a5f55476b9df0ab17c71d281af42e4dfd159a9c017a1c02a15adeabca65d7ef",
    "restore": [
      [
        "'./map/DesktopGeoapifyMapCanvas'",
        "'./map/GeoapifyMapCanvas'"
      ]
    ]
  },
  {
    "path": "src/components/home/map/DesktopGeoapifyMapCanvas.tsx",
    "sha256": "b1fe33c02596e1ba80be63cfab82e06aef2f799630897c756887bff6de226c47",
    "restore": []
  }
]
baseline.push(...[
  {
    "path": "src/pages/JobDetail.tsx",
    "sha256": "f61c636478bcacae6b4cfc2f2b84d298a44f2fa64e204014c5fafce46c821917",
    "restore": []
  },
  {
    "path": "src/index.css",
    "sha256": "40d82fcae79f6668e8fb92ad1ace03d8c95090ec12e4fc2375d9240db87e1708",
    "restore": []
  },
  {
    "path": "src/components/apply.css",
    "sha256": "c8f499748176a4ae8ae08c0b2e1bae9ee12239fb7b62225d16af661d10ab244e",
    "restore": []
  }
])

for (const file of baseline) {
  let source = readFileSync(file.path, 'utf8')
  for (const [from, to] of file.restore) source = source.replaceAll(from, to)
  assert.equal(createHash('sha256').update(source).digest('hex'), file.sha256, file.path)
}
console.log(`Exact pre-mobile desktop baseline: ${baseline.length}/${baseline.length} source files match`)
