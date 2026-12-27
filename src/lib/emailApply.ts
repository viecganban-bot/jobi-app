import { CONTACT_EMAIL_REGEX } from './jobCriteria.mjs'

// 이메일 지원(Lee 2026-11-30): 원문(description·source_text)에 채용 이메일이 있으면 `Gửi email` 버튼이 구직자 기본 메일 앱을 mailto:로 연다.
// 서버·API·발송 없음 — 수신자·제목·지원 문구만 채우고 이력서 첨부·발송은 구직자가 한다. 이메일 판정 정규식은 공개 게이트와 같은 단일 원천(policy/job-criteria.json).
// 이메일 판정은 #1289 공통 기준(policy/job-criteria.json) 한 식만 쓴다 — 화면 전용 제외 규칙·별도 정규식 없음(DB 공개 게이트·크롤러·검사표와 같은 식).
export function recruitingEmailOf(...texts: Array<string | null | undefined>): string | undefined {
  const re = new RegExp(CONTACT_EMAIL_REGEX, 'i')
  for (const t of texts) { const m = re.exec(t ?? ''); if (m) return m[0] }
  return undefined
}

export function emailApplyUrl(email: string, jobTitle: string, company?: string | null): string {
  const title = jobTitle.trim()
  const subject = `Ứng tuyển ${title}`
  const body = [
    'Kính gửi Quý công ty,',
    '',
    `Tôi tìm thấy tin tuyển dụng "${title}"${company?.trim() ? ` của ${company.trim()}` : ''} trên Việc gần tôi và muốn ứng tuyển vị trí này.`,
    'Tôi xin gửi kèm hồ sơ/CV của mình. Rất mong được Quý công ty liên hệ lại.',
    '',
    'Trân trọng,',
    '[Họ tên] - [Số điện thoại]',
  ].join('\r\n')
  return `mailto:${email}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`
}
