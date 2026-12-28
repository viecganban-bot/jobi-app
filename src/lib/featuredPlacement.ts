import type { Job } from '../types/job'

/** Lee 2026-12-28: 메인 맨 위 「Việc làm nổi bật」 자리만 유료. 금액은 DB admin_feature_job()과 같은 값이어야 한다. */
export const FEATURED_PLANS = [
  { weeks: 1, label: '1 tuần', amount: 500_000 },
  { weeks: 2, label: '2 tuần', amount: 900_000 },
] as const
export type FeaturedPlan = (typeof FEATURED_PLANS)[number]

export const formatVnd = (amount: number) => `${amount.toLocaleString('vi-VN')}đ`

export function isPaidFeatured(job: Pick<Job, 'featuredUntil'>, now = Date.now()): boolean {
  return !!job.featuredUntil && Date.parse(job.featuredUntil) > now
}

/** 노출 중인 유료 공고를 앞으로. 나머지 순서는 그대로. */
export function paidFirst<T extends Pick<Job, 'featuredUntil'>>(jobs: readonly T[], now = Date.now()): T[] {
  const paid = jobs.filter(job => isPaidFeatured(job, now))
  return paid.length ? [...paid, ...jobs.filter(job => !isPaidFeatured(job, now))] : [...jobs]
}

/** 이체 내용 — 관리자가 통장에서 어느 공고 입금인지 찾는 글자(은행 앱 호환: 영문·숫자만). */
export const transferCode = (jobId: string, weeks: number) => `NB${jobId.replace(/^sb-/, '')}T${weeks}`

export interface BankAccount { bin: string; bankName: string; account: string; holder: string }

/** 계좌는 코드에 두지 않고 Vercel 환경변수로만 받는다. 하나라도 비면 null → QR 없이 "연락드리겠습니다" 안내. */
export function readBankAccount(env: Record<string, string | undefined>): BankAccount | null {
  const bin = env.VITE_PAY_BANK_BIN?.trim() ?? ''
  const bankName = env.VITE_PAY_BANK_NAME?.trim() ?? ''
  const account = env.VITE_PAY_ACCOUNT?.trim() ?? ''
  const holder = env.VITE_PAY_HOLDER?.trim() ?? ''
  return /^\d{6}$/.test(bin) && /^[A-Za-z0-9]{4,19}$/.test(account) && bankName && holder ? { bin, bankName, account, holder } : null
}

const field = (id: string, value: string) => `${id}${String(value.length).padStart(2, '0')}${value}`

/** CRC-16/CCITT-FALSE (EMVCo QR 검사값) */
function crc16(text: string): string {
  let crc = 0xffff
  for (const ch of text) {
    crc ^= ch.charCodeAt(0) << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc.toString(16).toUpperCase().padStart(4, '0')
}

/** VietQR(NAPAS 계좌이체) 글자. 금액·내용이 있으면 은행 앱에 자동으로 채워진다. 외부 QR 사이트를 부르지 않는다. */
export function vietQrPayload(bank: Pick<BankAccount, 'bin' | 'account'>, amount?: number, content?: string): string {
  const beneficiary = field('00', bank.bin) + field('01', bank.account)
  const merchant = field('00', 'A000000727') + field('01', beneficiary) + field('02', 'QRIBFTTA')
  const body = field('00', '01') + field('01', amount ? '12' : '11') + field('38', merchant) + field('53', '704')
    + (amount ? field('54', String(amount)) : '') + field('58', 'VN')
    + (content ? field('62', field('08', content)) : '') + '6304'
  return body + crc16(body)
}
