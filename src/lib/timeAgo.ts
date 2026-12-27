// 상대 시간 글자("Vừa xong"·"N phút/giờ/ngày trước") 한 곳(#1171 블록화 — 웹 커뮤니티 2곳·웹 알림·앱 커뮤니티에 같은 함수가 4벌 있던 것을 합침).
// 화면마다 다르던 부분만 선택으로 남긴다: dateAfterDays(이 일수부터는 날짜로 표시, null이면 계속 "N ngày trước")·dateStyle(날짜 형식).
export interface TimeAgoOptions {
  now?: number
  /** 이 일수 이상 지나면 상대 시간 대신 날짜를 쓴다. null = 날짜로 바꾸지 않음. 기본 7. */
  dateAfterDays?: number | null
  /** 날짜로 바꿀 때 형식: short = "12 thg 11", long = "12 tháng 11, 2026"(연도 포함). 기본 short. */
  dateStyle?: 'short' | 'long'
}

export function timeAgo(iso: string, { now = Date.now(), dateAfterDays = 7, dateStyle = 'short' }: TimeAgoOptions = {}): string {
  const m = Math.floor((now - new Date(iso).getTime()) / 60_000)
  if (m < 1) return 'Vừa xong'
  if (m < 60) return `${m} phút trước`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} giờ trước`
  const d = Math.floor(h / 24)
  if (dateAfterDays === null || d < dateAfterDays) return `${d} ngày trước`
  return new Date(iso).toLocaleDateString('vi-VN', dateStyle === 'long'
    ? { day: 'numeric', month: 'long', year: 'numeric' }
    : { day: 'numeric', month: 'short' })
}
