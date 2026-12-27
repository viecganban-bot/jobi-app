import type { CSSProperties } from 'react'
import { AI_PHOTO_LABEL, photoLabel } from './cardPhoto'

// 참고 이미지 표시(대표 2026-11-28 AI 그림, 2026-12-22 A안 실제 공용 사진까지): 문구는 cardPhoto.photoLabel 한 곳 — AI 그림 'Ảnh minh họa (AI)', 실제 공용 사진 'Ảnh minh họa'.
// 사업장 실제 사진·브랜드 전용 사진·중립 이미지·기업 사진·브랜드 로고에는 붙이지 않는다.
// 판정은 이미지 목록 한 곳(cardPhoto.managedPhotoKind) — 화면마다 따로 판단하지 않는다. 위치를 맞추는 부모 CSS를 건드리지 않도록 스타일은 여기 둔다(레이아웃 영향 없음: 절대 위치 또는 음수 여백).

const BASE: CSSProperties = { pointerEvents: 'none', background: 'rgba(17,24,39,.62)', color: '#fff', fontWeight: 600, lineHeight: 1, borderRadius: 4, whiteSpace: 'nowrap' }
const STYLE: Record<Variant, CSSProperties> = {
  // 웹 카드: 로고 칸(flex) 안에서 그림 오른쪽 아래 모서리에 겹친다(음수 여백, 차지하는 자리 없음)
  flow: { ...BASE, marginBottom: 3, marginRight: 4, padding: '2px 4px', fontSize: 9, letterSpacing: '.02em', flex: 'none' },
  // 앱 카드·앱 상세 로고: 부모(.app-card__thumb / .app-dcard__top)가 relative
  corner: { ...BASE, position: 'absolute', left: 3, bottom: 3, padding: '2px 4px', fontSize: 9, letterSpacing: '.02em' },
  dcard: { ...BASE, position: 'absolute', left: 3, top: 47, padding: '2px 4px', fontSize: 9, letterSpacing: '.02em' },
  // 상세 ④ 머리 그림(.jd2-desc-visual, relative): 왼쪽 아래 작은 반투명 칸
  banner: { ...BASE, position: 'absolute', zIndex: 3, left: 8, bottom: 8, padding: '3px 7px', fontSize: 11 },
}
const FLOW_SHELL: CSSProperties = { pointerEvents: 'none', alignSelf: 'flex-end', width: 0, flex: 'none', display: 'flex', justifyContent: 'flex-end', overflow: 'visible' }
export type Variant = 'flow' | 'corner' | 'dcard' | 'banner'

export function AiPhotoBadge({ url, variant }: { url?: string | null; variant: Variant }) {
  const label = photoLabel(url)
  if (!label) return null
  const full = variant === 'banner'
  // 좁은 칸(카드·로고)은 짧게: AI 그림 'AI', 실제 공용 사진 'Minh họa'
  const ai = label === AI_PHOTO_LABEL
  const text = full ? label : ai ? 'AI' : 'Minh họa'
  // 이름표: AI 그림은 기존 ai-badge(기존 화면 검사 대상 그대로), 실제 공용 사진은 photo-badge(같은 모양·자리)
  const cls = ai ? 'ai-badge' : 'photo-badge'
  // 웹 카드(flow): 폭 0 껍데기 안에서 오른쪽 끝에 맞춰 왼쪽(그림 위)으로 넘치게 — 글자 길이와 상관없이 그림 칸(70x70)을 줄이지 않는다.
  if (variant === 'flow') return <span data-testid={cls} className={`${cls} ${cls}--flow`} title={label} aria-label={label} style={FLOW_SHELL}><span style={STYLE.flow}>{text}</span></span>
  return <span data-testid={cls} className={`${cls} ${cls}--${variant}`} style={STYLE[variant]} title={label} aria-label={label}>{text}</span>
}
