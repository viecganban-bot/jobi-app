import { FormEvent, useMemo, useState } from 'react'
import qrcode from 'qrcode-generator'
import { supabase } from '../lib/supabase'
import { cardSalary } from '../lib/mainJobCards'
import { FEATURED_PLANS, formatVnd, readBankAccount, transferCode, vietQrPayload, type FeaturedPlan } from '../lib/featuredPlacement'
import type { Job } from '../types/job'
import './FeatureJobModal.css'

const BANK = readBankAccount(import.meta.env as unknown as Record<string, string | undefined>)

/** Lee 2026-12-28: 「Việc làm nổi bật」 유료 신청. 신청은 기존 1:1 문의(support_inquiries)로 들어가고, 입금은 관리자가 통장에서 확인한다. */
export function FeatureJobModal({ job, onClose }: { job: Job; onClose: () => void }) {
  const [plan, setPlan] = useState<FeaturedPlan>(FEATURED_PLANS[0])
  const [contact, setContact] = useState(job.employerPhone ?? '')
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle')
  const [error, setError] = useState('')
  const code = transferCode(job.id, plan.weeks)
  const qr = useMemo(() => {
    if (!BANK) return ''
    const q = qrcode(0, 'M')
    q.addData(vietQrPayload(BANK, plan.amount, code))
    q.make()
    return q.createDataURL(6, 24)
  }, [plan, code])
  // 메인 카드는 금액이 있는 공고만 보여 준다(mainCardJobs) — 돈을 받고도 안 보이는 일이 없게 먼저 막는다.
  const blocked = !cardSalary(job) ? 'Tin cần ghi mức lương cụ thể (có số tiền) mới hiển thị được ở mục này.' : ''

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (contact.trim().length < 8) return setError('Vui lòng nhập số điện thoại hoặc Zalo.')
    setError(''); setState('sending')
    const { error: failed } = await supabase.from('support_inquiries').insert({
      audience: 'employer', category: 'Việc làm nổi bật', name: (job.company.trim() || 'Nhà tuyển dụng').slice(0, 100), contact: contact.trim().slice(0, 200),
      message: `Tin #${job.id.replace(/^sb-/, '')} — ${job.title}\nGói: ${plan.label} – ${formatVnd(plan.amount)}\nNội dung chuyển khoản: ${code}`.slice(0, 4000),
    })
    if (failed) { setState('idle'); setError('Gửi chưa được. Vui lòng thử lại sau.'); return }
    setState('done')
  }

  return (
    <div className="modal-backdrop" role="presentation" onClick={onClose}>
      <div className="modal-panel" role="dialog" aria-modal="true" aria-labelledby="feature-job-title" onClick={(e) => e.stopPropagation()}>
        <div className="modal-panel__head">
          <h2 id="feature-job-title" className="modal-panel__title">Đưa tin lên “Việc làm nổi bật”</h2>
          <p className="modal-panel__subtitle">{job.title}</p>
          <button type="button" className="modal-panel__close" onClick={onClose} aria-label="Đóng">×</button>
        </div>
        {blocked ? <p className="feature-job__note" role="alert">{blocked}</p> : state === 'done' ? (
          <div className="feature-job__done" role="status">
            <p><strong>Đã nhận đăng ký.</strong> {BANK ? 'Quét mã bằng ứng dụng ngân hàng để chuyển khoản. Tin sẽ lên sau khi chúng tôi xác nhận đã nhận tiền.' : 'Chúng tôi sẽ liên hệ để hướng dẫn chuyển khoản.'}</p>
            {BANK && <>
              <img className="feature-job__qr" src={qr} alt="Mã QR chuyển khoản" />
              <dl className="feature-job__bank">
                <dt>Ngân hàng</dt><dd>{BANK.bankName}</dd>
                <dt>Số tài khoản</dt><dd>{BANK.account}</dd>
                <dt>Chủ tài khoản</dt><dd>{BANK.holder}</dd>
                <dt>Số tiền</dt><dd>{formatVnd(plan.amount)}</dd>
                <dt>Nội dung</dt><dd>{code}</dd>
              </dl>
            </>}
            <button type="button" className="btn btn--primary btn--block" onClick={onClose}>Đóng</button>
          </div>
        ) : (
          <form className="modal-panel__form" onSubmit={submit} noValidate>
            <fieldset className="feature-job__plans">
              <legend className="field__label">Thời gian hiển thị</legend>
              {FEATURED_PLANS.map((p) => (
                <label key={p.weeks} className={`feature-job__plan${p === plan ? ' is-on' : ''}`}>
                  <input type="radio" name="feature-plan" checked={p === plan} onChange={() => setPlan(p)} />
                  <span>{p.label}</span><strong>{formatVnd(p.amount)}</strong>
                </label>
              ))}
            </fieldset>
            <label className="field">
              <span className="field__label">Số điện thoại / Zalo</span>
              <input className="field__input" type="tel" value={contact} onChange={(e) => setContact(e.target.value)} />
            </label>
            {error && <p className="form-error" role="alert">{error}</p>}
            <button type="submit" className="btn btn--primary btn--block" disabled={state === 'sending'}>{state === 'sending' ? 'Đang gửi...' : 'Gửi đăng ký'}</button>
          </form>
        )}
      </div>
    </div>
  )
}
