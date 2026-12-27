import { lazy, Suspense, useEffect, useMemo, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ImagePlus, X } from 'lucide-react'
import { useJobs } from '../../context/JobsContext'
import { ALL_CATEGORIES, CATEGORY_LABELS } from '../../data/categories'
import { JOB_DURATION_OPTIONS } from '../../data/jobDuration'
import { SUBCATEGORY_LABELS } from '../../data/subcategories'
import { VN_PROVINCES } from '../../data/vnProvinces'
import { shrinkImage } from '../../lib/imageResize'
import { EMPTY_CONDITIONS, type JobConditions } from '../../lib/jobConditions'
import { publishedNotice } from '../../lib/jobPolicyWrite'
import { BENEFIT_TAG_OPTIONS, loadSavedPostContact, normalizeVnPhone, savePostContact } from '../../lib/postJobForm'
import { addDays, buildJobFields, emptyPostForm, saveJobPin, uploadJobPhotos, validatePostForm, type PostFieldKey, type PostForm } from '../../lib/postJobSubmit'
import type { JobCategory } from '../../types/job'
import { WizardBar, WizardHeader, WizardProgress } from '../ui/WizardShell'
import '../wizard.css'
import BizGate from './BizGate'
import { findRegionCenter } from '../../lib/jobCoords'
import { clampStep, cleanPin, districtsOf, FIELD_STEP, POST_STEP_COUNT, POST_STEPS, stepGate, wardsFor, type PinPoint } from './postSteps'
import { appWebHref } from '../webLink'

const PinPickerMap = lazy(() => import('../ui/PinPickerMap'))
const DAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
const APPLY_METHODS = ['Ứng tuyển online', 'Nhắn Zalo', 'Email', 'Gọi điện', 'Đến trực tiếp']
const TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)
const MAX_PHOTOS = 4
const DRAFT_KEY = 'vgb:postjob-draft' // 웹 공고 등록과 같은 이름·같은 모양(같은 브라우저에서 이어 쓸 수 있음)

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return <section className="app-pj__sec" id={id} aria-label={title}>{children}</section>
}
function Field({ label, req, children }: { label: string; req?: boolean; children: ReactNode }) {
  return <div className="app-field"><span>{label}{req && <b className="app-pj__req"> *</b>}</span>{children}</div>
}
function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return <label className="app-pj__check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{children}</label>
}
function Chips({ options, value, onPick, label }: { options: { v: string; t: string }[]; value: string | string[]; onPick: (v: string) => void; label: string }) {
  const on = (v: string) => (Array.isArray(value) ? value.includes(v) : value === v)
  return <div className="app-chip-row app-chip-row--wrap" role="group" aria-label={label}>{options.map((o) => <button key={o.v} type="button" className={'app-chip' + (on(o.v) ? ' app-on' : '')} aria-pressed={on(o.v)} onClick={() => onPick(o.v)}>{o.t}</button>)}</div>
}

// 공고 등록(기업) — 웹 PostJob과 같은 항목·같은 필수 검사·같은 저장 칸(lib/postJobSubmit)·같은 저장 입구(JobsContext.addPostedJob → ingest_job).
// 순서는 확정 체크리스트 그대로: 모집내용 → 근무조건 → 근무지 정보 → 접수기간·방법 → 담당자정보 → 상세모집요강.
// V3 시안 d13: 이 6칸을 6단계 화면으로 나눠 보여 준다(칸·필수 검사·저장 입구는 그대로, 단계 이동 규칙은 postSteps.ts).
function PostJob({ userId }: { userId: string }) {
  const navigate = useNavigate()
  const { addPostedJob } = useJobs()
  const [form, setForm] = useState<PostForm>(emptyPostForm)
  const [conditions, setConditions] = useState<JobConditions>(EMPTY_CONDITIONS)
  const [photos, setPhotos] = useState<{ file: File; url: string }[]>([])
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [done, setDone] = useState<{ id: string; published: boolean; pinFailed: boolean } | null>(null)
  const [district, setDistrict] = useState('')
  const [pin, setPin] = useState<PinPoint | null>(null)
  const [step, setStep] = useState(1)
  const [focusField, setFocusField] = useState<PostFieldKey | null>(null)
  const [draftAt, setDraftAt] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [saveContactOn, setSaveContactOn] = useState(true) // V3 5단계: "Lưu thông tin người liên hệ"가 처음부터 체크
  // 웹 공고 등록과 같이, 전에 저장한 담당자가 있으면 비어 있는 칸에만 미리 채운다.
  useEffect(() => { const c = loadSavedPostContact(); if (c) setForm((f) => ({ ...f, contactName: f.contactName || c.name, employerPhone: f.employerPhone || c.phone })) }, [])
  useEffect(() => { try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); if (d?.at) setDraftAt(d.at) } catch { /* 저장소를 못 쓰면 넘어간다 */ } }, [])
  const saveDraft = () => {
    const at = new Date().toLocaleString('vi-VN')
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ at, form, conditions })); setDraftAt(at); setNotice('Đã lưu tạm trên thiết bị này') } catch { setNotice('Không lưu được trên thiết bị này') }
  }
  const loadDraft = () => {
    try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); if (d) { setForm({ ...emptyPostForm, ...d.form }); setConditions({ ...EMPTY_CONDITIONS, ...d.conditions }) } } catch { /* 무시 */ }
  }
  const dropDraft = () => { try { localStorage.removeItem(DRAFT_KEY) } catch { /* 무시 */ } setDraftAt(null) }

  const set = <K extends keyof PostForm>(k: K, v: PostForm[K]) => setForm((f) => ({ ...f, [k]: v }))
  const toggleIn = (k: 'workDays' | 'benefitTags' | 'applyMethods', v: string) => setForm((f) => ({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : [...f[k], v] }))
  const subOptions = SUBCATEGORY_LABELS[form.category]
  const districts = useMemo(() => districtsOf(form.province), [form.province])
  const wards = useMemo(() => wardsFor(form.province, district), [form.province, district])
  // 지도는 보는 중심만 정한다(핀 아님): 동·성 이름으로 찾은 중심, 없으면 기본 중심. 핀은 작성자가 지도에서 직접 누른 곳만.
  const mapCenter = useMemo(() => findRegionCenter([form.ward, form.province].filter(Boolean).join(', ')) ?? { lat: 21.1861, lng: 106.0763 }, [form.ward, form.province])
  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.url)), []) // eslint-disable-line react-hooks/exhaustive-deps

  const goTo = (field: PostFieldKey) => {
    const el = document.getElementById('app-pj-' + field)
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    ;(el as HTMLElement | null)?.focus?.()
  }
  useEffect(() => { window.scrollTo(0, 0) }, [step])
  useEffect(() => { if (focusField) { goTo(focusField); setFocusField(null) } }, [focusField, step])
  // 걸린 칸이 있는 단계로 돌아가 그 칸으로 간다(단계 화면은 한 번에 한 단계만 그려진다).
  const stop = (message: string, field: PostFieldKey) => { setError(message); setStep(FIELD_STEP[field]); setFocusField(field) }
  const next = () => {
    const g = stepGate(form, step)
    if (!g.ok) { stop(g.message, g.field); return }
    setError(null); setStep(clampStep(step + 1))
  }
  const back = () => { if (step > 1) { setError(null); setStep(clampStep(step - 1)) } else navigate(-1) }
  const onPhotos = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).slice(0, MAX_PHOTOS - photos.length)
    e.target.value = ''
    if (!files.length) return
    try {
      const added = await Promise.all(files.map(async (file) => { const small = await shrinkImage(file); return { file: small, url: URL.createObjectURL(small) } }))
      setPhotos((ps) => [...ps, ...added].slice(0, MAX_PHOTOS))
    } catch (err) { setError(err instanceof Error ? err.message : 'Không đọc được ảnh.') }
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (step < POST_STEP_COUNT) { next(); return } // 앞 단계에서 Enter를 눌러도 다음 단계로만 간다
    setError(null)
    const checked = validatePostForm(form, false)
    if (!checked.ok) { stop(checked.message, checked.field); return }
    setSubmitting(true)
    try {
      const { imageUrl, imagePaths } = await uploadJobPhotos(photos.map((p) => p.file))
      const fields = buildJobFields(form, conditions, checked.composed, { imageUrl, imagePaths })
      const deadline = form.ongoing ? '' : (form.applicationDeadline.trim() || addDays(14))
      const job = await addPostedJob({ ...fields, applicationDeadline: deadline, employerId: userId })
      photos.forEach((p) => URL.revokeObjectURL(p.url))
      setPhotos([])
      if (saveContactOn) savePostContact({ name: form.contactName, phone: form.employerPhone })   // 공고가 올라간 뒤에만 저장(실패해도 공고는 그대로)
      // 작성자 핀은 기존 DB 쓰기 함수(set_job_pinned_location → poster_pin)로만 저장한다. 실패해도 공고는 유지하고 안내만 한다.
      const picked = cleanPin(pin)
      const pinFailed = picked ? !(await saveJobPin(job.id, null, checked.composed.location, picked)) : false
      setDone({ id: job.id, published: job.active === true, pinFailed })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đã xảy ra lỗi. Vui lòng thử lại.')
    } finally { setSubmitting(false) }
  }

  if (done) {
    return (
      <div className="app-page" data-testid="app-pj-done"><header className="app-pagebar"><h1 className="app-pagebar__title">Đăng tin thành công!</h1></header>
        <div className="app-pj__done"><p>{publishedNotice(done.published)}</p>
          {done.pinFailed && <p role="status">Chưa lưu được vị trí trên bản đồ. Bạn có thể chọn lại ở trang quản lý tin.</p>}
          <Link className="app-btn app-btn--primary app-btn--block" to={`/viec-lam/${done.id}`}>Xem tin đã đăng</Link>
          <Link className="app-btn app-btn--block" to="/biz/quan-ly-tin">Quản lý tin</Link></div></div>
    )
  }

  const phoneBad = !!form.employerPhone.trim() && !normalizeVnPhone(form.employerPhone)
  const tri = (k: 'shuttleBus' | 'dormitory' | 'mealProvided' | 'immediateStart') => conditions[k] === true
  const setTri = (k: 'shuttleBus' | 'dormitory' | 'mealProvided' | 'immediateStart', v: boolean) => setConditions((c) => ({ ...c, [k]: v ? true : null }))

  return (
    <div className="app-page app-wz" data-testid="app-pj">
      <WizardHeader title="Đăng tin" step={step} total={POST_STEP_COUNT} onBack={back} />
      <WizardProgress step={step} total={POST_STEP_COUNT} label={POST_STEPS[step - 1]} />
      <form className="app-form app-pj" onSubmit={submit} noValidate>
        {notice && <p className="app-cv__hint" role="status" data-testid="app-pj-notice">{notice}</p>}
        {error && <p className="app-form__error" role="alert" id="app-pj-error">{error}</p>}
        {step === 1 && draftAt && <p className="app-cv__hint" data-testid="app-pj-draft">Có bản lưu tạm lúc {draftAt}. <button type="button" className="app-link-btn" onClick={loadDraft}>Mở lại</button> · <button type="button" className="app-link-btn" onClick={dropDraft}>Xoá</button></p>}

        {step === 1 && (
          <Section id="app-pj-s1" title="1. Nội dung tuyển dụng">
            <Field label="Tiêu đề" req><input id="app-pj-title" maxLength={40} value={form.title} onChange={(e) => set('title', e.target.value)} placeholder="VD: Tuyển 05 nhân viên phục vụ" /><small className="app-pj__count">{form.title.length}/40</small></Field>
            <Field label="Ngành nghề" req>
              <select aria-label="Ngành nghề" value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value as JobCategory, subcategory: '' }))}>{ALL_CATEGORIES.map((c) => <option key={c} value={c}>{c === 'khac' && form.category === 'khac' && !form.subcategory ? 'Chọn ngành nghề' : CATEGORY_LABELS[c]}</option>)}</select>   {/* V3: 아직 고르지 않았으면 "Khác"가 미리 골라진 것처럼 보이지 않고 안내(웹도 khac+세부 없음 = 미선택) */}
              {subOptions && <select aria-label="Chi tiết ngành nghề" value={form.subcategory} onChange={(e) => set('subcategory', e.target.value)}><option value="">-- Chọn chi tiết --</option>{Object.entries(subOptions).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>}
            </Field>
            <Field label="Hình thức làm việc" req>
              <span id="app-pj-employment" tabIndex={-1}><Chips label="Hình thức làm việc" value={form.employmentType} onPick={(v) => set('employmentType', v as PostForm['employmentType'])} options={[{ v: 'full_time', t: 'Chính thức' }, { v: 'seasonal', t: 'Thời vụ' }, { v: 'part_time', t: 'Part-time' }]} /></span>
              <Chips label="Hình thức khác" value={form.employmentTypeExtra} onPick={(v) => set('employmentTypeExtra', (form.employmentTypeExtra === v ? '' : v) as PostForm['employmentTypeExtra'])} options={[{ v: 'contract', t: 'Hợp đồng' }, { v: 'internship', t: 'Thực tập' }, { v: 'collaborator', t: 'Cộng tác viên' }]} />
            </Field>
            <Field label="Số lượng tuyển" req>
              <input id="app-pj-hires" inputMode="numeric" value={form.hires} disabled={form.hiresUndecided} onChange={(e) => set('hires', e.target.value.replace(/\D/g, ''))} placeholder="Số người" />
              <Check checked={form.hiresUndecided} onChange={(v) => set('hiresUndecided', v)}>Chưa xác định</Check>
              <Check checked={form.withFriends} onChange={(v) => set('withFriends', v)}>Có thể đi làm cùng bạn bè</Check>
            </Field>
            <Field label="Ưu tiên"><input value={form.preference} onChange={(e) => set('preference', e.target.value)} placeholder="Ưu tiên khác (tuỳ chọn)" /><Check checked={tri('immediateStart')} onChange={(v) => setTri('immediateStart', v)}>Đi làm ngay</Check></Field>
          </Section>
        )}

        {step === 2 && (
          <Section id="app-pj-s2" title="2. Điều kiện làm việc">
            <Field label="Lương" req>
              <Chips label="Hình thức trả lương" value={form.salaryNegotiable ? 'negotiable' : form.salaryUnit} onPick={(v) => setForm((f) => (v === 'negotiable' ? { ...f, salaryNegotiable: true } : { ...f, salaryNegotiable: false, salaryUnit: v as PostForm['salaryUnit'] }))} options={[{ v: 'hour', t: 'Theo giờ' }, { v: 'day', t: 'Theo ngày' }, { v: 'month', t: 'Theo tháng' }, { v: 'negotiable', t: 'Thỏa thuận' }]} />
              <input id="app-pj-salary" inputMode="decimal" disabled={form.salaryNegotiable} value={form.salaryAmount} onChange={(e) => set('salaryAmount', e.target.value)} placeholder="Ví dụ: 8.000.000" aria-label="Mức lương" />
              <Check checked={form.salaryIncludesOvertime} onChange={(v) => set('salaryIncludesOvertime', v)}>Đã gồm tăng ca</Check>
              <input value={form.allowance} onChange={(e) => set('allowance', e.target.value)} placeholder="Phụ cấp · Thưởng (tuỳ chọn)" aria-label="Phụ cấp, thưởng" />
              <input value={form.payMethod} onChange={(e) => set('payMethod', e.target.value)} placeholder="Trả lương: hình thức, kỳ lương (tuỳ chọn)" aria-label="Trả lương" />
              <Check checked={form.mealAllowance} onChange={(v) => set('mealAllowance', v)}>Phụ cấp ăn riêng</Check>
              <Check checked={form.probation} onChange={(v) => set('probation', v)}>Có thời gian thử việc</Check>
            </Field>
            <Field label="Giờ làm việc" req>
              <div className="app-pj__pair"><select id="app-pj-time" aria-label="Giờ bắt đầu" disabled={form.hoursNegotiable} value={form.timeStart} onChange={(e) => set('timeStart', e.target.value)}><option value="">Bắt đầu</option>{TIME_OPTIONS.map((t) => <option key={t}>{t}</option>)}</select>
                <select aria-label="Giờ kết thúc" disabled={form.hoursNegotiable} value={form.timeEnd} onChange={(e) => set('timeEnd', e.target.value)}><option value="">Kết thúc</option>{TIME_OPTIONS.map((t) => <option key={t}>{t}</option>)}</select></div>
              <input inputMode="numeric" disabled={form.hoursNegotiable} value={form.breakMinutes} onChange={(e) => set('breakMinutes', e.target.value.replace(/\D/g, ''))} placeholder="Nghỉ giữa giờ (phút, tuỳ chọn)" aria-label="Nghỉ giữa giờ" />
              <Check checked={form.hoursNegotiable} onChange={(v) => set('hoursNegotiable', v)}>Thỏa thuận</Check>
            </Field>
            <Field label="Ngày làm việc">
              <Chips label="Ngày làm việc" value={form.workDays} onPick={(v) => toggleIn('workDays', v)} options={DAYS.map((d) => ({ v: d, t: d }))} />
              <Check checked={form.daysNegotiable} onChange={(v) => set('daysNegotiable', v)}>Thỏa thuận</Check>
            </Field>
            <Field label="Thời hạn làm việc"><Chips label="Thời hạn làm việc" value={form.jobDuration} onPick={(v) => set('jobDuration', form.jobDuration === v ? '' : v)} options={[...JOB_DURATION_OPTIONS.map((d) => ({ v: d, t: d.replace(' - ', '~') })), { v: 'Thỏa thuận', t: 'Thỏa thuận' }]} /></Field>
            <Field label="Phúc lợi">
              <Check checked={tri('shuttleBus')} onChange={(v) => setTri('shuttleBus', v)}>Xe đưa đón</Check>
              <Check checked={tri('dormitory')} onChange={(v) => setTri('dormitory', v)}>Ký túc xá</Check>
              <Check checked={tri('mealProvided')} onChange={(v) => setTri('mealProvided', v)}>Ăn ca</Check>
              <Chips label="Phúc lợi khác" value={form.benefitTags} onPick={(v) => toggleIn('benefitTags', v)} options={BENEFIT_TAG_OPTIONS.map((t) => ({ v: t, t }))} />
              <Check checked={form.insurance} onChange={(v) => set('insurance', v)}>Bảo hiểm</Check>
              <Check checked={form.laborContractPledge} onChange={(v) => set('laborContractPledge', v)}>Cam kết ký hợp đồng lao động</Check>
            </Field>
          </Section>
        )}

        {step === 3 && (
          <Section id="app-pj-s3" title="3. Nơi làm việc">
            <Field label="Tên công ty / đơn vị" req><input id="app-pj-company" value={form.company} onChange={(e) => set('company', e.target.value)} autoComplete="organization" /></Field>
            <Field label="Tỉnh / Thành phố" req>
              <select aria-label="Tỉnh / Thành phố" value={form.province} onChange={(e) => { setDistrict(''); setForm((f) => ({ ...f, province: e.target.value, ward: '' })) }}><option value="">-- Tỉnh / Thành phố --</option>{VN_PROVINCES.map((p) => <option key={p}>{p}</option>)}</select>
            </Field>
            <Field label="Quận / Huyện / Thị xã">
              <select aria-label="Quận / Huyện / Thị xã" value={district} disabled={!form.province || !districts.length} onChange={(e) => { setDistrict(e.target.value); set('ward', '') }}><option value="">-- Quận / Huyện (tuỳ chọn) --</option>{districts.map((d) => <option key={d}>{d}</option>)}</select>
            </Field>
            <Field label="Phường / Xã" req>
              <select aria-label="Phường / Xã" value={form.ward} disabled={!form.province} onChange={(e) => set('ward', e.target.value)}><option value="">-- Phường / Xã --</option>{wards.map((w) => <option key={w}>{w}</option>)}</select>
            </Field>
            <Field label="Địa chỉ cụ thể" req>
              <input id="app-pj-street" value={form.street} onChange={(e) => set('street', e.target.value)} placeholder="Số nhà, đường" aria-label="Số nhà, đường" />
              <input value={form.park} onChange={(e) => set('park', e.target.value)} placeholder="Khu công nghiệp / nhà máy (tuỳ chọn)" aria-label="Khu công nghiệp, nhà máy" />
            </Field>
            <Field label="Vị trí trên bản đồ (tuỳ chọn)">
              <div className="app-pj__map" data-testid="app-pj-map">
                <p className="app-pj__map-hint">{pin ? `Đã chọn: ${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}` : 'Bấm vào bản đồ để chọn đúng nơi làm việc'}{pin && <> <button type="button" className="app-pj__map-reset" onClick={() => setPin(null)}>Đặt lại</button></>}</p>
                <Suspense fallback={<p className="app-pj__map-hint">Đang tải bản đồ…</p>}><PinPickerMap value={pin} center={mapCenter} onChange={setPin} /></Suspense>
              </div>
            </Field>
          </Section>
        )}

        {step === 4 && (
          <Section id="app-pj-s4" title="4. Hạn nộp · Cách ứng tuyển">
            <Field label="Hạn nộp" req>
              <input id="app-pj-deadline" type="date" disabled={form.ongoing} min={addDays(0)} value={form.applicationDeadline} onChange={(e) => set('applicationDeadline', e.target.value)} />
              <Check checked={form.ongoing} onChange={(v) => set('ongoing', v)}>Tuyển liên tục</Check>
            </Field>
            <Field label="Cách ứng tuyển"><Chips label="Cách ứng tuyển" value={form.applyMethods} onPick={(v) => toggleIn('applyMethods', v)} options={APPLY_METHODS.map((m) => ({ v: m, t: m }))} /></Field>
            <Check checked={form.urgent} onChange={(v) => set('urgent', v)}>Tuyển gấp</Check>
            <Field label="Giới tính">
              <Chips label="Giới tính" value={form.gender} onPick={(v) => set('gender', v as PostForm['gender'])} options={[{ v: '', t: 'Không yêu cầu' }, { v: 'Nam', t: 'Nam' }, { v: 'Nữ', t: 'Nữ' }, { v: 'Nam/nữ', t: 'Nam và nữ' }]} />
              {form.gender === 'Nam/nữ' && <div className="app-pj__pair"><input inputMode="numeric" aria-label="Số nam" placeholder="Số nam" value={form.genderMale} onChange={(e) => set('genderMale', e.target.value.replace(/\D/g, ''))} /><input inputMode="numeric" aria-label="Số nữ" placeholder="Số nữ" value={form.genderFemale} onChange={(e) => set('genderFemale', e.target.value.replace(/\D/g, ''))} /></div>}
            </Field>
            <Field label="Độ tuổi"><div className="app-pj__pair"><input id="app-pj-age" inputMode="numeric" aria-label="Tuổi từ" placeholder="Tuổi từ (18)" value={form.ageMin} onChange={(e) => set('ageMin', e.target.value.replace(/\D/g, ''))} /><input inputMode="numeric" aria-label="Tuổi đến" placeholder="Đến (45)" value={form.ageMax} onChange={(e) => set('ageMax', e.target.value.replace(/\D/g, ''))} /></div></Field>
            <Field label="Học vấn"><select aria-label="Học vấn" value={form.education} onChange={(e) => set('education', e.target.value)}><option value="">Không yêu cầu học vấn</option><option>THCS</option><option>THPT</option><option>Trung cấp</option><option>Cao đẳng</option><option>Đại học</option></select></Field>
            <Field label="Kinh nghiệm"><Check checked={form.beginner} onChange={(v) => set('beginner', v)}>Không cần kinh nghiệm</Check></Field>
          </Section>
        )}

        {step === 5 && (
          <Section id="app-pj-s5" title="5. Người liên hệ">
            <Field label="Tên người liên hệ"><input value={form.contactName} onChange={(e) => set('contactName', e.target.value)} placeholder="Tên người liên hệ (tuỳ chọn)" autoComplete="name" /></Field>
            <Field label="Số điện thoại" req><input id="app-pj-phone" type="tel" value={form.employerPhone} onChange={(e) => set('employerPhone', e.target.value)} placeholder="0912 345 678" autoComplete="tel" aria-invalid={phoneBad} />{phoneBad && <small className="app-pj__bad">Số điện thoại chưa đúng định dạng.</small>}</Field>
            <Check checked={form.zaloSameAsPhone} onChange={(v) => set('zaloSameAsPhone', v)}>Zalo cùng số điện thoại</Check>
            {!form.zaloSameAsPhone && <Field label="Số Zalo"><input id="app-pj-zalo" type="tel" value={form.zalo} onChange={(e) => set('zalo', e.target.value)} /></Field>}
            <Check checked={saveContactOn} onChange={setSaveContactOn}>Lưu thông tin người liên hệ</Check>
          </Section>
        )}

        {step === 6 && (
          <Section id="app-pj-s6" title="6. Mô tả công việc">
            <Field label="Mô tả chi tiết tuyển dụng" req><textarea id="app-pj-description" rows={5} value={form.work} onChange={(e) => set('work', e.target.value)} placeholder="Nội dung công việc, yêu cầu ứng viên, thu nhập và phụ cấp..." /></Field>
            <Field label="Tăng ca"><textarea rows={2} value={form.overtime} onChange={(e) => set('overtime', e.target.value)} placeholder="Tiền tăng ca, hệ số (tuỳ chọn)" /></Field>
            <Field label="Môi trường làm việc"><textarea rows={2} value={form.environment} onChange={(e) => set('environment', e.target.value)} /></Field>
            <Field label="Quy trình tuyển dụng"><textarea rows={2} value={form.process} onChange={(e) => set('process', e.target.value)} /></Field>
            <Field label={`Ảnh (tối đa ${MAX_PHOTOS})`}>
              <div className={'app-upload' + (photos.length >= MAX_PHOTOS ? ' app-upload--off' : '')}>
                <input type="file" accept="image/*" multiple aria-label="Thêm ảnh" disabled={photos.length >= MAX_PHOTOS} onChange={onPhotos} />
                <ImagePlus size={26} aria-hidden />
                <span>{photos.length >= MAX_PHOTOS ? `Đã đủ ${MAX_PHOTOS} ảnh` : 'Thêm ảnh'} hoặc <a className="app-upload__poster" href={appWebHref('/lam-poster')} target="_blank" rel="noopener">làm poster</a></span>
              </div>
              {photos.length > 0 && <div className="app-com__previews">{photos.map((p, i) => <span key={p.url}><img src={p.url} alt="" /><button type="button" aria-label="Xoá ảnh" onClick={() => { URL.revokeObjectURL(p.url); setPhotos((ps) => ps.filter((_, j) => j !== i)) }}><X size={14} aria-hidden /></button></span>)}</div>}
            </Field>
          </Section>
        )}

        <WizardBar>
          {step === POST_STEP_COUNT ? (
            <>
              <button key="draft" type="button" className="app-btn app-btn--ghost" disabled={submitting} onClick={saveDraft}>Lưu tạm</button>
              <button key="submit" type="submit" className="app-btn app-btn--primary" disabled={submitting}>{submitting ? 'Đang đăng…' : 'Đăng tin'}</button>
            </>
          ) : (
            <>
              {step > 1 && <button key="back" type="button" className="app-btn app-btn--ghost" onClick={back}>Quay lại</button>}
              <button key="draft" type="button" className="app-btn app-btn--ghost" onClick={saveDraft}>Lưu tạm</button>
              <button key="next" type="button" className="app-btn app-btn--primary" onClick={next}>Tiếp tục</button>
            </>
          )}
        </WizardBar>
      </form>
    </div>
  )
}

export default function PostJobScreen() { return <BizGate>{(userId) => <PostJob userId={userId} />}</BizGate> }
