// 개인정보처리방침이 실제 수집·저장·공유 내용을 빠뜨리지 않게 고정한다(Google Play 데이터 보안 신고와 같은 범주, #1031 11).
// 새 데이터를 수집하는 기능을 넣으면 이 목록과 방침 문구를 같은 PR에서 함께 고친다. 보관 기간·법적 문구는 확인되지 않은 것을 적지 않는다.
// 앱 타입 검사에 node 형식이 없어 다른 시험(boundary.test.ts)과 같은 방식으로 동적 가져오기
type Fs = { readFileSync(u: URL, enc: 'utf8'): string }
type Assert = { match(s: string, re: RegExp, m?: string): void; ok(v: unknown, m?: string): void }
const fsModule = 'node:fs'
const asModule = 'node:assert/strict'
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as Fs
const assert = ((await import(/* @vite-ignore */ asModule)) as { default: Assert }).default

const policy = readFileSync(new URL('./PrivacyPolicy.tsx', import.meta.url), 'utf8')
const del = readFileSync(new URL('./DeleteAccount.tsx', import.meta.url), 'utf8')

const MUST_MENTION: Array<[string, RegExp]> = [
  ['계정 이름·이메일·전화', /họ tên, địa chỉ email, số điện thoại/],
  ['Zalo 로그인 데이터', /mã định danh Zalo/],
  ['CV(생년월일·추천인·사진)', /ngày sinh[\s\S]*người tham chiếu[\s\S]*ảnh hồ sơ/],
  ['지원서와 CV 사본', /bản sao CV/],
  ['메시지·면접 일정', /tin nhắn[\s\S]*lịch phỏng vấn/],
  ['커뮤니티 공개 게시', /Cộng đồng[\s\S]*hiển thị công khai/],
  ['신고·문의', /Báo cáo vi phạm và yêu cầu hỗ trợ/],
  ['기기 안에서만 쓰는 위치(서버 미전송)', /không được gửi về máy chủ/],
  ['지도에서 고른 지역(계정에 이름만)', /tên khu vực đó \(không phải tọa độ\) trong tài khoản/],
  ['알림용 집 위치(반올림·동의)', /khoảng 110 m/],
  ['검색어 집계(계정 미연결)', /không gắn với tài khoản/],
  ['기기 저장소', /Lưu trên thiết bị của bạn/],
  ['외부 처리자', /Supabase[\s\S]*Vercel[\s\S]*Zalo[\s\S]*VietMap[\s\S]*Google/],
  ['삭제 요청 안내', /\/xoa-tai-khoan/],
]
for (const [name, re] of MUST_MENTION) assert.match(policy, re, `방침에 "${name}" 문구가 있어야 한다`)

// 확인되지 않은 보관 기간 숫자·법 조항을 방침에 적지 않는다(삭제 처리 기한은 삭제 안내 페이지에만 있다).
assert.ok(!/\d+\s*(ngày|tháng|năm)/i.test(policy.replace(/Cập nhật lần cuối: [\d/]+/, '')), '방침에 근거 없는 보관 기간 숫자 없음')
assert.ok(!/Nghị định|Luật\s+/.test(policy), '방침에 확인되지 않은 법령 인용 없음')
assert.match(del, /xử lý yêu cầu trong vòng 30 ngày/, '삭제 처리 기한은 기존 삭제 안내 문구 그대로')
console.log('privacyPolicy: 수집·저장·공유 범주 시험 통과')
