import { emailApplyUrl, recruitingEmailOf } from './emailApply.ts'

function eq<T>(a: T, e: T, l: string): void { if (a !== e) throw new Error(`${l}: expected ${String(e)}, got ${String(a)}`) }

function testFindsEmail(): void {
  eq(recruitingEmailOf('Gửi CV về: Tuyendung.HR@congty.com.vn. Liên hệ'), 'Tuyendung.HR@congty.com.vn', 'email with trailing dot')
  eq(recruitingEmailOf('Không có email, SĐT 0900000000'), undefined, 'no email')
  eq(recruitingEmailOf(''), undefined, 'empty')
  eq(recruitingEmailOf('x', 'CV gửi hr@a.vn'), 'hr@a.vn', 'second text (source_text) handled the same as description')
}

function testMailto(): void {
  const url = emailApplyUrl('hr@congty.vn', 'Công nhân & lái xe', 'Công ty A')
  eq(url.startsWith('mailto:hr@congty.vn?subject='), true, 'mailto recipient + subject')
  const q = new URLSearchParams(url.split('?')[1])
  eq(q.get('subject'), 'Ứng tuyển Công nhân & lái xe', 'subject decoded')
  eq((q.get('body') ?? '').includes('"Công nhân & lái xe" của Công ty A'), true, 'body has title and company')
  eq(/https?:/.test(url), false, 'no web link in mailto')
}

for (const t of [testFindsEmail, testMailto]) { t(); console.log(`✅ ${t.name}`) }
