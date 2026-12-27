import { FormEvent, RefObject, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import './PostJob.css'
import { ALL_CATEGORIES, CATEGORY_LABELS } from '../data/categories'
import { JOB_DURATION_OPTIONS } from '../data/jobDuration'
import { VN_PROVINCES } from '../data/vnProvinces'
import { VN_WARDS_BY_PROVINCE } from '../data/vnWards'
import { SUBCATEGORY_LABELS } from '../data/subcategories'
import { useAuth } from '../context/AuthContext'
import { useJobs } from '../context/JobsContext'
import { publishedNotice } from '../lib/jobPolicyWrite'
import { checkIsEmployer } from '../lib/accountRoles'
import { supabase } from '../lib/supabase'
import VietMapPinPicker from '../components/job-form/VietMapPinPicker'
import { findRegionCenter } from '../lib/jobCoords'
import { shrinkImage } from '../lib/imageResize'
import { RECRUITMENT_LABELS, SHIFT_LABELS } from '../lib/jobConditions'
import { BENEFIT_TAG_OPTIONS, composeAge, composeDescription, composeHires, composeHours, composeLocation, composeSalary, normalizeVnPhone, type PayUnit } from '../lib/postJobForm'
import type { PinPoint } from '../components/job-form/LocationPinPicker'
import { PREVIEW_KEY } from '../lib/postJobPreview'
import { addDays, buildJobFields, emptyPostForm, occupationNotice, preferenceText as preferenceTextOf, processText as processTextOf, workText, salaryNoteText as salaryNoteTextOf, saveJobPin, uploadJobPhotos, validatePostForm, type PostFieldKey } from '../lib/postJobSubmit'
import { AlbamonTemplateEditor } from '../components/template/AlbamonTemplate'
import { sanitizeTemplateHtml } from '../lib/templateHtml'
import { EMPTY_CONDITIONS, type JobConditions } from '../lib/jobConditions'
import type { JobCategory, ShiftType } from '../types/job'
import { T, useT } from '../lib/i18n'

// 2026-10-30 Lee: 공고 작성 체크리스트 순서(① 근무조건 ② 모집조건 ③ 근무지역 ④ 상세요강). 필수 9개 = 급여·근무시간·고용형태·업직종·모집마감·모집인원·주소·업무 내용·연락처.
const emptyForm = emptyPostForm

type EmployerCheck = 'checking' | 'employer' | 'guest'
type PostMode = 'quick' | 'email'

function randomPassword(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  return btoa(String.fromCharCode(...bytes))
}

// 화면 부품은 컴포넌트 밖에 둔다(안에 두면 입력할 때마다 칸이 새로 만들어져 커서가 빠진다).
const Row = ({ label, req, count, children }: { label: string; req?: boolean; count?: string; children: ReactNode }) => (
  <div className="pj-row">
    <div className="pj-row__label">{label}{req && <span className="pj-req">*</span>}{count && <span className="pj-count">{count}</span>}</div>
    <div className="pj-row__body">{children}</div>
  </div>
)
const Check = ({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) => (
  <label className="pj-check"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{children}</label>
)

// Lee 2026-11-08 승인(알바몬 공고등록 따라 하기 5번): 임시저장 = 이 브라우저에만 보관(서버·DB 저장 없음). 사진·지도 핀은 넣지 않는다.
const DRAFT_KEY = 'vgb:postjob-draft'
const OWN_WARD = '__own'
const CONTACT_KEY = 'vgb:postjob-contact'

// (키는 lib/postJobPreview.ts 한 곳)
const APPLY_METHODS = ['Ứng tuyển online', 'Nhắn Zalo', 'Email', 'Gọi điện', 'Đến trực tiếp']
// 알바몬 우대조건 묶음(한글 문서 등 한국 전용은 빼고 베트남에 맞게). 최대 7개.
const PREF_GROUPS = [
  ['Biết tiếng Anh', 'Biết tiếng Trung', 'Biết tiếng Hàn', 'Biết tiếng Nhật'],
  ['Biết vi tính', 'Biết Photoshop', 'Biết Word', 'Biết Excel', 'Biết PowerPoint'],
  ['Có chứng chỉ liên quan', 'Có kinh nghiệm tương tự', 'Ở gần', 'Sinh viên đang học', 'Sinh viên bảo lưu'],
  ['Có xe máy', 'Có bằng lái ô tô', 'Người khuyết tật'],
]

const TIME_OPTIONS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)

// 업직종 선택 창(알바몬 '업직종을 선택해주세요.'): 검색 + 대분류 | 세부 두 칸 + 취소·확인. 우리 공고는 업직종 1개만 저장.
function CategoryPicker({ category, subcategory, customJob, onClose, onPick }: {
  category: JobCategory, subcategory: string, customJob: string, onClose: () => void, onPick: (c: JobCategory, sub: string, custom: string) => void
}) {
  const [cat, setCat] = useState<JobCategory>(category)
  const [sub, setSub] = useState(subcategory)
  const [custom, setCustom] = useState(customJob)
  const [q, setQ] = useState('')
  const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase()
  const hits = q.trim() ? ALL_CATEGORIES.flatMap((c) => [
    ...(norm(CATEGORY_LABELS[c]).includes(norm(q)) ? [{ c, id: '', label: CATEGORY_LABELS[c] }] : []),
    ...Object.entries(SUBCATEGORY_LABELS[c] ?? {}).filter(([, l]) => norm(l).includes(norm(q))).map(([id, l]) => ({ c, id, label: `${CATEGORY_LABELS[c]} › ${l}` })),
  ]) : null
  const subs = SUBCATEGORY_LABELS[cat]
  return (
    <div className="pj-modal" role="dialog" aria-modal aria-label="Chọn ngành nghề" onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section className="pj-modal__box">
        <header className="pj-modal__h">
          <button type="button" aria-label="Đóng" onClick={onClose}>×</button>
          <h1>Chọn ngành nghề</h1>
        </header>
        <input className="pj-input pj-cat__search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Tìm ngành nghề" />
        {hits ? (
          <ul className="pj-cat__hits">
            {hits.length ? hits.map((h) => (
              <li key={h.c + h.id}><button type="button" aria-pressed={cat === h.c && sub === h.id} onClick={() => { setCat(h.c); setSub(h.id); setCustom(''); setQ('') }}>{h.label}</button></li>
            )) : <li className="pj-cat__none">Không tìm thấy</li>}
          </ul>
        ) : (
          <div className="pj-cat">
            <div className="pj-cat__col">
              <div className="pj-cat__h">Ngành</div>
              <ul>{ALL_CATEGORIES.map((c) => <li key={c}><button type="button" aria-pressed={cat === c} onClick={() => { setCat(c); if (c !== cat) setSub('') }}><T>{CATEGORY_LABELS[c]}</T></button></li>)}</ul>
            </div>
            <div className="pj-cat__col">
              <div className="pj-cat__h">Chi tiết</div>
              {subs ? <ul>{Object.entries(subs).map(([id, l]) => <li key={id}><button type="button" aria-pressed={sub === id} onClick={() => { setSub(sub === id ? '' : id); setCustom('') }}>{l}</button></li>)}</ul>
                : <p className="pj-cat__none">Ngành này không có phân loại chi tiết.</p>}
            </div>
          </div>
        )}
        {/* 목록에 없는 업종은 직접 쓴다(대표 2026-12-26) — 목록을 내리지 않아도 늘 보이는 한 줄 */}
        <label className="pj-cat__own">
          <span>Không có trong danh sách?</span>
          <input className="pj-input" maxLength={40} value={custom} placeholder="Tự nhập ngành nghề, ví dụ: Thợ sửa khóa"
            onChange={(e) => { setCustom(e.target.value); if (e.target.value.trim()) setSub('') }} />
        </label>
        <div className="pj-cat__foot">
          <button type="button" className="pj-btn-ghost" onClick={onClose}>Hủy</button>
          <button type="button" className="pj-btn-main" onClick={() => onPick(cat, sub, custom.trim())}>Xác nhận</button>
        </div>
      </section>
    </div>
  )
}

export function PostJob() {
  const tr = useT()
  const navigate = useNavigate()
  const { user } = useAuth()
  const { addPostedJob } = useJobs()
  const [form, setForm] = useState(emptyForm)
  const [conditions, setConditions] = useState<JobConditions>(EMPTY_CONDITIONS)
  const [pin, setPin] = useState<PinPoint | null>(null)
  const [pinWarning, setPinWarning] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  // 사진 최대 4장(알바몬 '공고사진' 4칸과 같음, 2026-11-09 Lee). 첫 장이 대표 사진.
  const [photos, setPhotos] = useState<{ file: File, url: string }[]>([])
  const imagePreview = photos[0]?.url ?? null
  const clearPhotos = () => setPhotos([])
  const [catOpen, setCatOpen] = useState(false)
  // 동·읍·면이 목록에 없으면(옛 이름 등) 직접 쓴다(대표 2026-12-26). 임시 저장을 불러온 값도 목록에 없으면 직접 쓴 것으로 본다.
  const wardList = VN_WARDS_BY_PROVINCE[form.province] ?? []
  const [wardTyping, setWardTyping] = useState(false)
  const wardOwn = !!form.province && (wardTyping || (!!form.ward && !wardList.includes(form.ward)))
  const fileInputRef = useRef<HTMLInputElement>(null)
  const errorRef = useRef<HTMLParagraphElement>(null)

  const titleRef = useRef<HTMLInputElement>(null)
  const companyRef = useRef<HTMLInputElement>(null)
  const salaryRef = useRef<HTMLInputElement>(null)
  const timeRef = useRef<HTMLSelectElement>(null)
  const employmentRef = useRef<HTMLButtonElement>(null)
  const deadlineRef = useRef<HTMLInputElement>(null)
  const hiresRef = useRef<HTMLInputElement>(null)
  const ageRef = useRef<HTMLInputElement>(null)
  const streetRef = useRef<HTMLInputElement>(null)
  const employerPhoneRef = useRef<HTMLInputElement>(null)
  const zaloRef = useRef<HTMLInputElement>(null)
  const descriptionRef = useRef<HTMLTextAreaElement>(null)
  const guestEmailRef = useRef<HTMLInputElement>(null)

  // 폼이 길어서(제출 버튼은 맨 아래) 에러가 폼 맨 위에만 뜨면 사용자가
  // 못 보고 "버튼이 안 눌린다"고 느낀다 — 에러가 뜰 때마다 그쪽으로 스크롤한다.
  useEffect(() => {
    if (error) errorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
  }, [error])

  const fieldRefs: Record<PostFieldKey, RefObject<HTMLElement | null>> = { title: titleRef, company: companyRef, salary: salaryRef, time: timeRef, employment: employmentRef, deadline: deadlineRef, hires: hiresRef, age: ageRef, street: streetRef, description: descriptionRef, phone: employerPhoneRef, zalo: zaloRef }
  function goToField(ref: RefObject<HTMLElement | null>) {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    ref.current?.focus()
  }
  // 'khac'(기타)는 classifier.py/SUBCATEGORY_LABELS 둘 다 소분류 규칙 자체가
  // 없어 undefined — 그 경우 소분류 select를 아예 숨긴다.
  const subcategoryOptions = SUBCATEGORY_LABELS[form.category]
  const mapCenter = useMemo(() => findRegionCenter([form.ward, form.province].filter(Boolean).join(', ')) ?? { lat: 21.1861, lng: 106.0763 }, [form.ward, form.province])
  const useMyLocation = () => {
    if (!navigator.geolocation) return
    navigator.geolocation.getCurrentPosition((pos) => setPin({ lat: pos.coords.latitude, lng: pos.coords.longitude }), () => { /* 거부 시 지도에서 직접 */ }, { timeout: 10000 })
  }

  // 2026-09-20 사용자 지시("가입 자체가 너무 귀찮다는 의견이 많아" — 로그인
  // 없이도 채용공고를 올릴 수 있게) — 이전엔 이 페이지 전체가
  // <RequireEmployer>로 감싸여 있어 비로그인/비기업 계정은 아예 못 들어왔다.
  // 이제 페이지 자체는 항상 열려있고, 실제 기업 계정인지만 이 안에서
  // 확인해서 세 갈래로 나눈다: 기업 계정(기존 그대로) / 이메일로 등록(뒤에서
  // 계정 자동 생성) / 등록 없이 빠르게 게시(guest_manage_token 방식).
  const [employerCheck, setEmployerCheck] = useState<EmployerCheck>('checking')
  const [postMode, setPostMode] = useState<PostMode>('quick')
  const quickGuestMode = employerCheck === 'guest' && postMode === 'quick'
  const [showDemog, setShowDemog] = useState(false)
  const [showBenefits, setShowBenefits] = useState(false)
  // 임시저장(5번) — 저장 시각만 보여 주고 'Mở lại'를 눌러야 채운다(알바몬처럼 자동으로 덮어쓰지 않음)
  const [draftAt, setDraftAt] = useState<string | null>(null)
  const [toast, setToast] = useState('')
  // 상세모집요강 간편 템플릿(Lee 2026-11-08 B안): 결과 모양 HTML → local_jobs.description_html, 상세 ④에 그대로
  const [tplHtml, setTplHtml] = useState('')
  const [prefOpen, setPrefOpen] = useState(false)
  const [prefDraft, setPrefDraft] = useState<string[]>([])
  useEffect(() => {
    try {
      const c = JSON.parse(localStorage.getItem(CONTACT_KEY) || 'null')
      if (c) setForm((f) => ({ ...f, contactName: f.contactName || c.name || '', employerPhone: f.employerPhone || c.phone || '' }))
    } catch { /* 저장소를 못 쓰면 넘어간다 */ }
  }, [])
  useEffect(() => {
    try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); if (d?.at) setDraftAt(d.at) } catch { /* 저장소를 못 쓰면 넘어간다 */ }
  }, [])
  const flash = (t: string) => { setToast(t); window.setTimeout(() => setToast(''), 2000) }
  const clearForm = () => {
    if (!window.confirm(tr('Xoá toàn bộ nội dung đã nhập?'))) return
    setForm(emptyForm); setConditions(EMPTY_CONDITIONS); setPin(null); clearPhotos()
  }
  const saveDraft = () => {
    const at = new Date().toLocaleString('vi-VN', { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit' })
    try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ at, form, conditions })); flash('Đã lưu tạm trên trình duyệt này') } catch { flash('Không lưu được trên trình duyệt này') }
  }
  const loadDraft = () => {
    try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); if (d) { setForm({ ...emptyForm, ...d.form }); setConditions({ ...EMPTY_CONDITIONS, ...d.conditions }) } } catch { /* 무시 */ }
    setDraftAt(null)
  }
  const dropDraft = () => { try { localStorage.removeItem(DRAFT_KEY) } catch { /* 무시 */ } setDraftAt(null) }
  const [guestEmail, setGuestEmail] = useState('')
  const [guestSuccess, setGuestSuccess] = useState<{ jobId: string; manageUrl: string; published: boolean } | null>(null)
  const [emailSuccess, setEmailSuccess] = useState<{ jobId: string; email: string; published: boolean } | null>(null)

  useEffect(() => {
    if (!user) { setEmployerCheck('guest'); return }
    let cancelled = false
    checkIsEmployer(user.id)
      .then((isEmployer) => { if (!cancelled) setEmployerCheck(isEmployer ? 'employer' : 'guest') })
      .catch(() => { if (!cancelled) setEmployerCheck('guest') })
    return () => { cancelled = true }
  }, [user])

  const onImageChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []).slice(0, 4 - photos.length)
    e.target.value = ''
    if (!files.length) return
    try {
      const added = await Promise.all(files.map(async (file) => { const small = await shrinkImage(file); return { file: small, url: URL.createObjectURL(small) } }))
      setPhotos((ps) => [...ps, ...added].slice(0, 4))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không đọc được ảnh.')
    }
  }

  // 4번: 기존 칸에 넣을 글(제출·미리보기 공용)
  const preferenceText = () => preferenceTextOf(form)
  const processText = () => processTextOf(form)
  const salaryNoteText = () => salaryNoteTextOf(form)
  const saveContact = () => { try { localStorage.setItem(CONTACT_KEY, JSON.stringify({ name: form.contactName.trim(), phone: form.employerPhone.trim() })); flash('Đã lưu thông tin người liên hệ') } catch { flash('Không lưu được trên trình duyệt này') } }

  // 3번 미리보기: 지금 입력값으로 상세 화면을 새 창에 그대로(저장·등록 없음). 빈 칸은 빈 채로.
  const openPreview = (mobile: boolean) => {
    const salary = composeSalary(form.salaryAmount, form.salaryUnit, form.salaryNegotiable)
    const hours = form.hoursNegotiable ? 'Thỏa thuận' : composeHours(form.timeStart, form.timeEnd, form.breakMinutes)
    const phone = normalizeVnPhone(form.employerPhone) ?? form.employerPhone.trim()
    const zalo = form.zaloSameAsPhone ? phone : form.zalo.trim()
    const job = {
      id: 'preview', postedAt: new Date().toISOString(),
      title: form.title.trim(), company: form.company.trim(), category: form.category, subcategory: form.subcategory || undefined,
      salary: salary?.salary ?? '', salaryPeriod: salary?.salaryPeriod,
      salaryBasis: form.salaryIncludesOvertime && !form.salaryNegotiable ? 'total_with_overtime' : undefined,
      salaryNote: salaryNoteText() || undefined,
      location: composeLocation(form.street, form.ward, form.province, form.park) ?? [form.street, form.ward, form.province].filter(Boolean).join(', '),
      description: composeDescription({ work: workText(form), overtime: form.overtime, environment: form.environment, process: processText(), benefitOther: form.benefitOther }) ?? '',
      hours: hours || undefined, jobDuration: form.jobDuration || undefined, employmentType: form.employmentType || undefined,
      employmentTypeExtra: form.employmentTypeExtra || undefined, descriptionHtml: tplHtml || undefined,
      workDays: form.daysNegotiable ? 'Thỏa thuận' : (form.workDays.length ? form.workDays.join(', ') : undefined),
      benefitTags: form.benefitTags.length ? form.benefitTags : undefined,
      numHires: composeHires(form.hires, form.hiresUndecided, form.gender, form.genderMale, form.genderFemale) || undefined,
      genderRequirement: form.gender || undefined, ageRequirement: composeAge(form.ageMin, form.ageMax) || undefined,
      education: form.education || undefined, preference: preferenceText() || undefined,
      laborContractPledge: form.laborContractPledge || undefined, socialInsurancePledge: form.insurance || undefined,
      employerPhone: phone, zalo: zalo || undefined, urgent: form.urgent, imageUrl: imagePreview || undefined,
      applicationDeadline: form.ongoing ? '' : form.applicationDeadline.trim(),
      ...conditions,
    }
    try { localStorage.setItem(PREVIEW_KEY, JSON.stringify(job)) } catch { flash('Không mở được bản xem trước trên trình duyệt này'); return }
    const w = window.open('/xem-truoc-tin', 'vgb-preview', mobile ? 'width=420,height=860' : 'width=1280,height=900')
    if (!w) flash('Trình duyệt đã chặn cửa sổ mới — hãy cho phép cửa sổ bật lên')
  }

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault()
    setError(null)

    const checked = validatePostForm(form, quickGuestMode)
    if (!checked.ok) {
      setError(checked.message)
      goToField(fieldRefs[checked.field])
      return
    }
    const { composed } = checked
    const location = composed.location
    if (employerCheck === 'guest' && postMode === 'email' && !guestEmail.trim()) {
      setError('Vui lòng nhập email để đăng ký.')
      goToField(guestEmailRef)
      return
    }

    setSubmitting(true)
    try {
      const { imageUrl, imagePaths } = await uploadJobPhotos(photos.map((p) => p.file))
      const baseFields = buildJobFields(form, conditions, composed, { descriptionHtml: sanitizeTemplateHtml(tplHtml), imageUrl, imagePaths })
      const deadlineOr = (days: number) => form.ongoing ? '' : (form.applicationDeadline.trim() || addDays(days))

      // 근무지 핀은 공고 저장 뒤 소유 확인 RPC로 저장한다(실패해도 공고는 유지 — 관리 화면에서 다시 지정 가능).
      const savePin = async (jobId: string, token: string | null) => {
        if (!pin) return
        if (!(await saveJobPin(jobId, token, location, pin))) setPinWarning(true)
      }
      const resetForm = () => { setForm(emptyForm); setConditions(EMPTY_CONDITIONS); setPin(null); dropDraft() }

      if (employerCheck === 'guest' && postMode === 'email') {
        // "이메일로 등록" — 화면엔 별도 가입 단계를 안 보여주고, 뒤에서
        // 무작위 비밀번호로 계정을 만든 뒤 비밀번호 설정 이메일을 보낸다.
        const email = guestEmail.trim()
        const { data: signUpData, error: signUpError } = await supabase.auth.signUp({
          email,
          password: randomPassword(),
          options: { data: { name: form.company.trim(), role: 'employer' } },
        })
        if (signUpError) {
          if (signUpError.message.toLowerCase().includes('already registered') || signUpError.status === 422) {
            throw new Error('Email này đã có tài khoản. Vui lòng đăng nhập trước khi đăng tin.')
          }
          throw new Error(signUpError.message)
        }
        const newUserId = signUpData.user?.id
        if (!newUserId || !signUpData.session) {
          // 예상과 달리 이메일 인증이 필요한 상태였던 경우 — 계정은 생겼지만
          // 지금 당장 세션이 없어 공고를 그 계정으로 저장할 수 없다.
          throw new Error('Không thể tạo tài khoản tự động. Vui lòng thử lại hoặc đăng ký thủ công.')
        }
        const deadline = deadlineOr(14)
        const job = await addPostedJob({ ...baseFields, applicationDeadline: deadline, employerId: newUserId })
        await savePin(job.id, null)
        await supabase.auth.resetPasswordForEmail(email, {
          redirectTo: `${window.location.origin}/dat-lai-mat-khau`,
        })
        resetForm()
        clearPhotos()
        setEmailSuccess({ jobId: job.id, email, published: job.active === true })
      } else if (employerCheck === 'guest' && postMode === 'quick') {
        // "Đăng nhanh, không cần đăng ký" — 계정 없이, 클라이언트가 만든
        // 무작위 토큰만으로 등록(local_jobs_guest_insert RLS 참고). 관리자
        // 손길 없이도 자연히 정리되도록 마감일을 14일이 아니라 7일로
        // 짧게 잡는다(관리 링크를 잃어버려도 방치 기간이 짧음).
        const token = crypto.randomUUID()
        const deadline = deadlineOr(7)
        const job = await addPostedJob({
          ...baseFields,
          applicationDeadline: deadline,
          employerId: undefined,
          guestManageToken: token,
        })
        await savePin(job.id, token)
        const rawId = job.id.replace(/^sb-/, '')
        resetForm()
        clearPhotos()
        setGuestSuccess({
          jobId: job.id,
          manageUrl: `${window.location.origin}/quan-ly-tin/${rawId}?token=${token}`,
          published: job.active === true,
        })
      } else {
        // 기존 기업 계정 경로 — 그대로 유지.
        const deadline = deadlineOr(14)
        const job = await addPostedJob({ ...baseFields, applicationDeadline: deadline, employerId: user?.id })
        await savePin(job.id, null)
        resetForm()
        clearPhotos()
        navigate(`/viec-lam/${job.id}`, { replace: true })
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Đã xảy ra lỗi. Vui lòng thử lại.')
    } finally {
      setSubmitting(false)
    }
  }

  if (guestSuccess) {
    return (
      <div className="page page--narrow post-job">
        <header className="page-header">
          <h1 className="page-header__title">Đăng tin thành công!</h1>
        </header>
        <div className="form-card">
          <p>{publishedNotice(guestSuccess.published)}</p>
          {pinWarning && <p className="jcf-help">Chưa lưu được vị trí trên bản đồ. Bạn có thể chọn lại ở trang quản lý tin.</p>}
          <p>
            <strong>Lưu lại link này để sau này chỉnh sửa hoặc ngừng đăng tin</strong> — vì bạn đăng không qua tài
            khoản, đây là cách duy nhất để quản lý tin sau này:
          </p>
          <div className="post-job-manage-link">
            <input className="field__input" readOnly value={guestSuccess.manageUrl}
              onFocus={(e) => e.currentTarget.select()} />
            <button type="button" className="btn btn--ghost btn--sm"
              onClick={() => navigator.clipboard.writeText(guestSuccess.manageUrl)}>
              Sao chép
            </button>
          </div>
          <div className="form-actions" style={{ marginTop: '1rem' }}>
            <button type="button" className="btn btn--primary" onClick={() => navigate(`/viec-lam/${guestSuccess.jobId}`)}>
              Xem tin đã đăng
            </button>
            <button type="button" className="btn btn--ghost" onClick={() => setGuestSuccess(null)}>
              Đăng tin khác
            </button>
          </div>
        </div>
      </div>
    )
  }

  if (emailSuccess) {
    return (
      <div className="page page--narrow post-job">
        <header className="page-header">
          <h1 className="page-header__title">Đăng tin thành công!</h1>
        </header>
        <div className="form-card">
          <p>{publishedNotice(emailSuccess.published)}</p>
          <p>
            Chúng tôi đã gửi một email đến <strong>{emailSuccess.email}</strong> để bạn đặt mật khẩu — dùng email
            đó để đăng nhập và quản lý tin đăng trong bảng điều khiển nhà tuyển dụng sau này.
          </p>
          <div className="form-actions">
            <button type="button" className="btn btn--primary" onClick={() => navigate(`/viec-lam/${emailSuccess.jobId}`)}>
              Xem tin đã đăng
            </button>
          </div>
        </div>
      </div>
    )
  }

  // 2026-10-30 Lee: 알바몬 일반공고와 같은 디자인(PostJob.css). 순서: 모집내용 → 근무조건 → 근무지 정보 → 접수기간·방법 → 담당자정보 → 상세모집요강.
  const set = <K extends keyof typeof emptyForm>(k: K, v: (typeof emptyForm)[K]) => setForm((f) => ({ ...f, [k]: v }))
  const DAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN']
  const phoneBad = !!form.employerPhone.trim() && !normalizeVnPhone(form.employerPhone)
  const demogText = [form.gender ? (form.gender === 'Nam/nữ' ? 'Nam và nữ' : form.gender) : 'Không yêu cầu giới tính',
    composeAge(form.ageMin, form.ageMax) || 'Không yêu cầu tuổi', form.education || 'Không yêu cầu học vấn'].join(', ')
  const benefitText = [conditions.shuttleBus && 'Xe đưa đón', conditions.dormitory && 'Ký túc xá', conditions.mealProvided && 'Ăn ca',
    ...form.benefitTags, form.insurance && 'Bảo hiểm'].filter(Boolean).join(', ')

  // Lee 2026-11-08 승인(6번): PC 오른쪽 체크 목록 — 필수 칸이 채워진 구역에 체크, 누르면 그 구역으로 이동
  const sections: [string, string, boolean][] = [
    ['pj-s1', 'Nội dung tuyển dụng', !!form.title.trim() && !!form.employmentType && (!!form.hires || form.hiresUndecided)],
    ['pj-s2', 'Điều kiện làm việc', (form.hoursNegotiable || (!!form.timeStart && !!form.timeEnd)) && (form.salaryNegotiable || !!form.salaryAmount.trim())],
    ['pj-s3', 'Nơi làm việc', !!form.street.trim() && !!form.province && !!form.company.trim()],
    ['pj-s4', 'Hạn nộp · Cách ứng tuyển', form.ongoing || !!form.applicationDeadline || quickGuestMode],
    ['pj-s5', 'Người liên hệ', !!normalizeVnPhone(form.employerPhone)],
    ['pj-s6', 'Mô tả công việc', !!form.work.trim()],
    ['pj-s7', 'Mô tả chi tiết', !!tplHtml],
  ]
  const goSection = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })

  return (
    <div className="pj pj--side">
      <div className="pj__main">
      <h1 className="pj__title">Đăng tin tuyển dụng</h1>
      {draftAt && (
        <div className="pj-draft">Có bản lưu tạm lúc {draftAt}.
          <button type="button" className="pj-link" onClick={loadDraft}>Mở lại</button>
          <button type="button" className="pj-link" onClick={dropDraft}>Xoá</button>
        </div>
      )}

      <form id="pj-form" onSubmit={onSubmit} noValidate>
        {error && <p className="pj-form-error" role="alert" ref={errorRef}>{error}</p>}

        {employerCheck === 'guest' && (
          <div className="pj-mode">
            <div className="pj-seg" role="group" aria-label="Cách đăng tin">
              <button type="button" aria-pressed={postMode === 'quick'} onClick={() => setPostMode('quick')}>Đăng nhanh, không cần đăng ký</button>
              <button type="button" aria-pressed={postMode === 'email'} onClick={() => setPostMode('email')}>Đăng ký bằng email</button>
            </div>
            {postMode === 'quick' ? (
              <p className="pj-hint" style={{ marginTop: 10 }}>Không chọn hạn nộp: tin hết hạn sau 7 ngày. Hãy lưu link quản lý nhận được sau khi đăng.</p>
            ) : (
              <div className="pj-line" style={{ marginTop: 10 }}>
                <input ref={guestEmailRef} className="pj-input pj-input--grow" type="email" value={guestEmail}
                  onChange={(e) => setGuestEmail(e.target.value)} placeholder="Email (gửi link đặt mật khẩu)" autoComplete="email" />
              </div>
            )}
          </div>
        )}

        <section className="pj-sec" id="pj-s1">
          <h2 className="pj-sec__h">Nội dung tuyển dụng</h2>
          <Row label="Tiêu đề" req>
            <div className="pj-line">
              <input ref={titleRef} className="pj-input pj-input--grow" maxLength={40} value={form.title} onChange={(e) => set('title', e.target.value)}
                placeholder="Nhập tiêu đề (tối đa 40 ký tự / ví dụ: Tuyển công nhân lắp ráp linh kiện)" />
              <span className="pj-count">{form.title.length}/40</span>
            </div>
          </Row>
          <Row label="Ngành nghề" req>
            {/* 알바몬 '업직종 추가하기'처럼 짧은 버튼 → 선택 창(대분류·세부 두 칸). 고르면 버튼 옆에 고른 이름 */}
            <div className="pj-line">
              <button type="button" className="pj-btn-line pj-btn-line--add" onClick={() => setCatOpen(true)}>+ {form.category === 'khac' && !form.subcategory && !form.customJob ? 'Chọn ngành nghề' : 'Đổi ngành nghề'}</button>
              {(form.category !== 'khac' || form.subcategory || form.customJob) && (
                <span className="pj-picked"><T>{CATEGORY_LABELS[form.category]}</T>{form.subcategory && subcategoryOptions?.[form.subcategory] ? ` › ${subcategoryOptions[form.subcategory]}` : ''}{form.customJob && ` › ${form.customJob}`}</span>
              )}
            </div>
            {/* #717 B(Lee 2026-11-25): 업직종 아래 직업분류 안내 한 줄 — 저장 때와 같은 판정(lib/postJobSubmit.occupationNotice). 틀·순서 그대로. */}
            {occupationNotice(form) && <p className="pj-hint">{occupationNotice(form)}</p>}
            <Check checked={form.beginner} onChange={(v) => set('beginner', v)}>Không cần kinh nghiệm</Check>
          </Row>
          <Row label="Hình thức" req count={`${(form.employmentType ? 1 : 0) + (form.employmentTypeExtra || conditions.recruitmentType === 'agency' ? 1 : 0)}/2`}>
            <div className="pj-chips" role="group" aria-label="Hình thức làm việc">
              {([['full_time', 'Chính thức'], ['seasonal', 'Thời vụ'], ['part_time', 'Part-time']] as const).map(([v, t], i) => (
                <button key={v} ref={i === 0 ? employmentRef : undefined} type="button" aria-pressed={form.employmentType === v} onClick={() => set('employmentType', v)}>{t}</button>
              ))}
              <button type="button" aria-pressed={conditions.recruitmentType === 'agency'}
                onClick={() => setConditions((c) => ({ ...c, recruitmentType: c.recruitmentType === 'agency' ? null : 'agency' }))}>{RECRUITMENT_LABELS.agency}</button>
              {([['contract', 'Hợp đồng'], ['internship', 'Thực tập'], ['collaborator', 'Cộng tác viên']] as const).map(([v, t]) => (
                <button key={v} type="button" aria-pressed={form.employmentTypeExtra === v} onClick={() => set('employmentTypeExtra', form.employmentTypeExtra === v ? '' : v)}>{t}</button>
              ))}
            </div>
          </Row>
          <Row label="Số lượng tuyển" req>
            <div className="pj-line">
              <input ref={hiresRef} inputMode="numeric" className="pj-input pj-input--num" value={form.hires} disabled={form.hiresUndecided}
                onChange={(e) => set('hires', e.target.value.replace(/\D/g, ''))} />
              <span className="pj-suffix">người</span>
              <Check checked={form.hiresUndecided} onChange={(v) => set('hiresUndecided', v)}>Chưa xác định</Check>
              <Check checked={form.withFriends} onChange={(v) => set('withFriends', v)}>Có thể đi làm cùng bạn bè</Check>
            </div>
          </Row>
          <Row label="Giới tính·Tuổi·Học vấn" req>
            <div className="pj-line">
              <span>{demogText}</span>
              <button type="button" className="pj-link" onClick={() => setShowDemog((v) => !v)}>Thay đổi {showDemog ? '▴' : '▾'}</button>
            </div>
            {showDemog && (
              <div className="pj-panel">
                <div className="pj-chips" role="group" aria-label="Giới tính">
                  {([['', 'Không yêu cầu'], ['Nam', 'Nam'], ['Nữ', 'Nữ'], ['Nam/nữ', 'Nam và nữ']] as const).map(([v, t]) => (
                    <button key={t} type="button" aria-pressed={form.gender === v} onClick={() => set('gender', v)}>{t}</button>
                  ))}
                </div>
                {form.gender === 'Nam/nữ' && (
                  <div className="pj-line">
                    <span>Nam</span><input inputMode="numeric" className="pj-input" style={{ width: 90 }} value={form.genderMale} onChange={(e) => set('genderMale', e.target.value.replace(/\D/g, ''))} aria-label="Số nam" />
                    <span>Nữ</span><input inputMode="numeric" className="pj-input" style={{ width: 90 }} value={form.genderFemale} onChange={(e) => set('genderFemale', e.target.value.replace(/\D/g, ''))} aria-label="Số nữ" />
                    <span className="pj-hint">(tuỳ chọn)</span>
                  </div>
                )}
                <div className="pj-line">
                  <input ref={ageRef} inputMode="numeric" className="pj-input" style={{ width: 90 }} value={form.ageMin} onChange={(e) => set('ageMin', e.target.value.replace(/\D/g, ''))} placeholder="18" aria-label="Tuổi từ" />
                  <span>~</span>
                  <input inputMode="numeric" className="pj-input" style={{ width: 90 }} value={form.ageMax} onChange={(e) => set('ageMax', e.target.value.replace(/\D/g, ''))} placeholder="45" aria-label="Tuổi đến" />
                  <span>tuổi</span>
                  <select className="pj-select" style={{ width: 200 }} value={form.education} onChange={(e) => set('education', e.target.value)} aria-label="Học vấn">
                    <option value="">Không yêu cầu học vấn</option><option>THCS</option><option>THPT</option><option>Trung cấp</option><option>Cao đẳng</option><option>Đại học</option>
                  </select>
                </div>
              </div>
            )}
          </Row>
          <Row label="Ưu tiên">
            <div className="pj-line">
              <input className="pj-input pj-input--grow" readOnly value={form.prefPicks.join(', ')} onClick={() => { setPrefDraft(form.prefPicks); setPrefOpen(true) }}
                placeholder="Ở gần, có kinh nghiệm tương tự... chọn điều kiện ưu tiên" />
              <button type="button" className="pj-btn-dark" onClick={() => { setPrefDraft(form.prefPicks); setPrefOpen(true) }}>Chọn</button>
            </div>
            <input className="pj-input" value={form.preference} onChange={(e) => set('preference', e.target.value)}
              placeholder="Ưu tiên khác (tuỳ chọn)" />
            <Check checked={conditions.immediateStart === true} onChange={(v) => setConditions((c) => ({ ...c, immediateStart: v ? true : null }))}>Đi làm ngay</Check>
          </Row>
        </section>

        <section className="pj-sec" id="pj-s2">
          <h2 className="pj-sec__h">Điều kiện làm việc</h2>
          <Row label="Thời hạn làm việc">
            {/* 알바몬 근무기간처럼 7칸 + '협의가능'은 칸 밖 체크(8칸이면 글자가 잘렸음, 2026-11-09). 체크는 Ngày làm việc처럼 아래 줄. 저장 값은 그대로, 화면만 '~' */}
            <div className="pj-seg pj-seg--fill" role="group" aria-label="Thời hạn làm việc">
              {JOB_DURATION_OPTIONS.map((d) => (
                <button key={d} type="button" aria-pressed={form.jobDuration === d} onClick={() => set('jobDuration', form.jobDuration === d ? '' : d)}>{d.replace(' - ', '~')}</button>
              ))}
            </div>
            <div className="pj-checks">
              <Check checked={form.jobDuration === 'Thỏa thuận'} onChange={(v) => set('jobDuration', v ? 'Thỏa thuận' : '')}>Thỏa thuận</Check>
            </div>
          </Row>
          <Row label="Ngày làm việc">
            <div className="pj-days" role="group" aria-label="Ngày làm việc">
              {DAYS.map((d) => (
                <button key={d} type="button" aria-pressed={form.workDays.includes(d)}
                  onClick={() => set('workDays', form.workDays.includes(d) ? form.workDays.filter((x) => x !== d) : DAYS.filter((x) => x === d || form.workDays.includes(x)))}>{d}</button>
              ))}
            </div>
            <div className="pj-checks">
              <Check checked={form.daysNegotiable} onChange={(v) => set('daysNegotiable', v)}>Thỏa thuận</Check>
            </div>
          </Row>
          <Row label="Giờ làm việc" req>
            <div className="pj-line">
              {/* 2026-10-30 Lee: 브라우저 시계 입력은 언어(예: 한국어 "오전")가 붙는다 → 알바몬처럼 고르기 칸, 30분 단위 24시간. */}
              <select ref={timeRef} className="pj-select pj-select--round" style={{ width: 180 }} value={form.timeStart} disabled={form.hoursNegotiable}
                onChange={(e) => set('timeStart', e.target.value)} aria-label="Giờ bắt đầu">
                <option value="">Giờ bắt đầu</option>
                {TIME_OPTIONS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select className="pj-select pj-select--round" style={{ width: 180 }} value={form.timeEnd} disabled={form.hoursNegotiable}
                onChange={(e) => set('timeEnd', e.target.value)} aria-label="Giờ kết thúc">
                <option value="">Giờ kết thúc</option>
                {TIME_OPTIONS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <span className="pj-suffix">Nghỉ</span>
              <input inputMode="numeric" className="pj-input pj-input--round" style={{ width: 90 }} value={form.breakMinutes} disabled={form.hoursNegotiable}
                onChange={(e) => set('breakMinutes', e.target.value.replace(/\D/g, ''))} placeholder="60" aria-label="Phút nghỉ" />
              <span className="pj-suffix">phút</span>
            </div>
            <div className="pj-chips" role="group" aria-label="Ca làm việc">
              {(['day', 'night', 'rotating'] as ShiftType[]).map((v) => (
                <button key={v} type="button" aria-pressed={conditions.shiftType === v}
                  onClick={() => setConditions((c) => ({ ...c, shiftType: c.shiftType === v ? null : v }))}>{SHIFT_LABELS[v]}</button>
              ))}
            </div>
            <div className="pj-checks">
              <Check checked={form.hoursNegotiable} onChange={(v) => set('hoursNegotiable', v)}>Thỏa thuận</Check>
              <Check checked={conditions.weekendWork === true} onChange={(v) => setConditions((c) => ({ ...c, weekendWork: v ? true : null }))}>Làm cuối tuần</Check>
            </div>
          </Row>
          <Row label="Lương" req>
            <div className="pj-line">
              <select className="pj-select pj-select--round" style={{ width: 140 }} value={form.salaryUnit} disabled={form.salaryNegotiable}
                onChange={(e) => set('salaryUnit', e.target.value as PayUnit)}>
                <option value="hour">Theo giờ</option><option value="day">Theo ngày</option><option value="month">Theo tháng</option>
              </select>
              <input ref={salaryRef} className="pj-input pj-input--round" style={{ flex: '1 1 220px' }} value={form.salaryAmount} disabled={form.salaryNegotiable}
                onChange={(e) => set('salaryAmount', e.target.value)} placeholder="Nhập số tiền (ví dụ 9.000.000 đ)" />
            </div>
            <div className="pj-checks">
              <Check checked={form.salaryNegotiable} onChange={(v) => set('salaryNegotiable', v)}>Thỏa thuận</Check>
              <Check checked={form.salaryIncludesOvertime} onChange={(v) => set('salaryIncludesOvertime', v)}>Đã gồm tăng ca</Check>
              <Check checked={form.payMethod === 'Theo tuần'} onChange={(v) => set('payMethod', v ? 'Theo tuần' : '')}>Trả theo tuần</Check>
              <Check checked={form.payMethod === 'Theo ngày'} onChange={(v) => set('payMethod', v ? 'Theo ngày' : '')}>Trả theo ngày</Check>
              <Check checked={form.mealAllowance} onChange={(v) => set('mealAllowance', v)}>Phụ cấp ăn riêng</Check>
              <Check checked={form.probation} onChange={(v) => set('probation', v)}>Có thời gian thử việc</Check>
            </div>
            {/* Lee 2026-11-08 승인(4번): 알바몬처럼 급여 칸 옆 계산기 링크 — 우리 계산기는 Gross ↔ Net(세후 환산)이라 이름 그대로 */}
            <a className="pj-calc" href="/tinh-luong" target="_blank" rel="noopener">Tính lương Gross ↔ Net ›</a>
            <input className="pj-input pj-input--round" value={form.allowance} onChange={(e) => set('allowance', e.target.value)}
              placeholder="Phụ cấp · Thưởng (tuỳ chọn, ví dụ: Chuyên cần 500.000đ/tháng)" />
          </Row>
          <Row label="Phúc lợi">
            <div className="pj-line">
              <input className="pj-input pj-input--round pj-input--grow" readOnly value={benefitText}
                placeholder="Xe đưa đón, Ký túc xá, Ăn ca, Bảo hiểm... chọn phúc lợi" onClick={() => setShowBenefits(true)} />
              <button type="button" className="pj-btn-dark" onClick={() => setShowBenefits((v) => !v)}>Chọn</button>
            </div>
            {showBenefits && (
              <div className="pj-panel">
                <div className="pj-checks">
                  <Check checked={conditions.shuttleBus === true} onChange={(v) => setConditions((c) => ({ ...c, shuttleBus: v ? true : null }))}>Xe đưa đón</Check>
                  <Check checked={conditions.dormitory === true} onChange={(v) => setConditions((c) => ({ ...c, dormitory: v ? true : null }))}>Ký túc xá</Check>
                  <Check checked={conditions.mealProvided === true} onChange={(v) => setConditions((c) => ({ ...c, mealProvided: v ? true : null }))}>Ăn ca</Check>
                  {BENEFIT_TAG_OPTIONS.map((t) => (
                    <Check key={t} checked={form.benefitTags.includes(t)}
                      onChange={(v) => set('benefitTags', v ? [...form.benefitTags, t] : form.benefitTags.filter((x) => x !== t))}>{t}</Check>
                  ))}
                  <Check checked={form.insurance} onChange={(v) => set('insurance', v)}>Bảo hiểm (BHXH/BHYT)</Check>
                </div>
                <input className="pj-input" value={form.benefitOther} onChange={(e) => set('benefitOther', e.target.value)} placeholder="Phúc lợi khác (tuỳ chọn)" />
              </div>
            )}
          </Row>
        </section>

        <section className="pj-sec" id="pj-s3">
          <h2 className="pj-sec__h">Nơi làm việc</h2>
          <Row label="Địa chỉ" req>
            <input ref={streetRef} className="pj-input" value={form.street} onChange={(e) => set('street', e.target.value)} placeholder="Số nhà, đường (ví dụ: 33 Lý Thái Tổ)" />
            <div className="pj-map">
              <div className="pj-map__bar">
                <span>{pin ? `Đã chọn: ${pin.lat.toFixed(5)}, ${pin.lng.toFixed(5)}` : 'Bấm vào bản đồ để chọn đúng nơi làm việc'}</span>
                <span className="pj-line">
                  <button type="button" onClick={useMyLocation}>◎ Vị trí hiện tại</button>
                  {pin && <button type="button" onClick={() => setPin(null)}>↻ Đặt lại</button>}
                </span>
              </div>
              <VietMapPinPicker value={pin} center={mapCenter} onChange={setPin} />
            </div>
          </Row>
          <Row label="Khu vực" req count={`${[form.province, form.ward].filter(Boolean).length}/2`}>
            <div className="pj-line">
              <select className="pj-select" style={{ flex: '1 1 200px' }} value={form.province} onChange={(e) => { setWardTyping(false); setForm((f) => ({ ...f, province: e.target.value, ward: '' })) }}>
                <option value="">Tỉnh / Thành phố</option>
                {VN_PROVINCES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <select className="pj-select" style={{ flex: '1 1 200px' }} value={wardOwn ? OWN_WARD : form.ward} disabled={!form.province}
                onChange={(e) => { const own = e.target.value === OWN_WARD; setWardTyping(own); set('ward', own ? '' : e.target.value) }}>
                <option value="">Phường / Xã</option>
                {wardList.map((w) => <option key={w} value={w}>{w}</option>)}
                <option value={OWN_WARD}>Không có trong danh sách — tự nhập</option>
              </select>
            </div>
            {wardOwn && <input className="pj-input" style={{ marginTop: 8 }} maxLength={60} autoFocus={wardTyping} value={form.ward} onChange={(e) => { setWardTyping(true); set('ward', e.target.value) }}
              aria-label="Phường / Xã" placeholder="Tự nhập phường / xã, ví dụ: Phường Võ Cường" />}
          </Row>
          <Row label="KCN / Nhà máy">
            <input className="pj-input" value={form.park} onChange={(e) => set('park', e.target.value)} placeholder="Ví dụ: KCN Quế Võ III (tuỳ chọn)" />
          </Row>
          <Row label="Tên công ty" req count={`${form.company.length}/30`}>
            <input ref={companyRef} className="pj-input" maxLength={30} value={form.company} onChange={(e) => set('company', e.target.value)} placeholder="Công ty TNHH ..." />
            <div className="pj-note">Gợi ý: Tên công ty + (chi nhánh). Không ghi quảng cáo quá mức.</div>
          </Row>
          <Row label="Ảnh·Video">
            {/* 알바몬 '사진·동영상': 사진 4칸 + 동영상 2칸. 동영상은 아직 저장 칸이 없어 자리만(Lee 2026-11-09 "구성은 만들 필요") */}
            <div className="pj-photos">
              {[0, 1, 2, 3].map((i) => photos[i] ? (
                <div key={i} className="pj-photos__cell pj-photos__cell--on">
                  <img src={photos[i].url} alt={`Ảnh ${i + 1}`} />
                  {i === 0 && <span className="pj-photos__main">Ảnh đại diện</span>}
                  <button type="button" aria-label={`Xoá ảnh ${i + 1}`} onClick={() => setPhotos((ps) => ps.filter((_, j) => j !== i))}>×</button>
                </div>
              ) : (
                <button key={i} type="button" className="pj-photos__cell" disabled={i > photos.length} onClick={() => fileInputRef.current?.click()}>⊕ Thêm ảnh</button>
              ))}
            </div>
            <div className="pj-videos">
              {[0, 1].map((i) => <div key={i} className="pj-videos__cell" aria-disabled="true">⊕ Thêm video <small>(sắp có)</small></div>)}
            </div>
            <input ref={fileInputRef} type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={(e) => void onImageChange(e)} />
          </Row>
        </section>

        <section className="pj-sec" id="pj-s4">
          <h2 className="pj-sec__h">Hạn nộp · Cách ứng tuyển</h2>
          <Row label="Hạn nộp hồ sơ" req>
            <div className="pj-line">
              <div className="pj-seg" role="group" aria-label="Hạn nộp">
                <button type="button" aria-pressed={!form.ongoing} onClick={() => set('ongoing', false)}>Chọn ngày</button>
                {!quickGuestMode && <button type="button" aria-pressed={form.ongoing} onClick={() => setForm((f) => ({ ...f, ongoing: true, applicationDeadline: '' }))}>Tuyển liên tục</button>}
              </div>
              {!form.ongoing && <input ref={deadlineRef} type="date" className="pj-input" style={{ width: 200 }} value={form.applicationDeadline} onChange={(e) => set('applicationDeadline', e.target.value)} />}
            </div>
          </Row>
          <Row label="Cách ứng tuyển">
            <div className="pj-chips" role="group" aria-label="Cách ứng tuyển">
              {APPLY_METHODS.map((t) => (
                <button key={t} type="button" aria-pressed={form.applyMethods.includes(t)}
                  onClick={() => set('applyMethods', form.applyMethods.includes(t) ? form.applyMethods.filter((x) => x !== t) : APPLY_METHODS.filter((x) => x === t || form.applyMethods.includes(x)))}>{t}</button>
              ))}
            </div>
          </Row>
          <Row label="Quy trình tuyển dụng">
            <input className="pj-input" value={form.process} onChange={(e) => set('process', e.target.value)} placeholder="Ví dụ: Phỏng vấn trực tiếp, mang CCCD (tuỳ chọn)" />
          </Row>
        </section>

        <section className="pj-sec" id="pj-s5">
          <h2 className="pj-sec__h pj-sec__h--act">Người liên hệ<button type="button" className="pj-btn-line" onClick={saveContact}>Lưu thông tin người liên hệ</button></h2>
          <Row label="Tên người liên hệ">
            <input className="pj-input" style={{ width: 320 }} value={form.contactName} onChange={(e) => set('contactName', e.target.value)} placeholder="Ví dụ: Chị Lan" />
          </Row>
          <Row label="Điện thoại" req>
            <div className="pj-line">
              <input ref={employerPhoneRef} className={`pj-input${phoneBad ? ' pj-input--bad' : ''}`} style={{ width: 320 }} value={form.employerPhone}
                onChange={(e) => set('employerPhone', e.target.value)} inputMode="tel" autoComplete="tel" placeholder="0912 345 678" />
              <Check checked={form.zaloSameAsPhone} onChange={(v) => set('zaloSameAsPhone', v)}>Zalo cùng số</Check>
            </div>
            {phoneBad && <p className="pj-error">Số điện thoại không hợp lệ</p>}
            {!form.zaloSameAsPhone && (
              <input ref={zaloRef} className="pj-input" style={{ width: 320 }} value={form.zalo} onChange={(e) => set('zalo', e.target.value)} inputMode="tel" placeholder="Số Zalo" />
            )}
          </Row>
          <Row label="Tuỳ chọn">
            <div className="pj-checks">
              <Check checked={form.urgent} onChange={(v) => set('urgent', v)}>🔥 Tuyển gấp</Check>
              <Check checked={form.laborContractPledge} onChange={(v) => set('laborContractPledge', v)}>Cam kết ký hợp đồng lao động rõ ràng</Check>
            </div>
          </Row>
        </section>

        <section className="pj-sec" id="pj-s6">
          <h2 className="pj-sec__h">Mô tả công việc</h2>
          <Row label="Nội dung công việc" req>
            <textarea ref={descriptionRef} className="pj-textarea" value={form.work} onChange={(e) => set('work', e.target.value)} placeholder="Nhập nội dung công việc" />
          </Row>
          <Row label="Tăng ca">
            <input className="pj-input" value={form.overtime} onChange={(e) => set('overtime', e.target.value)} placeholder="Tiền tăng ca, hệ số (ví dụ: 45.000đ/giờ, x1.5)" />
          </Row>
          <Row label="Môi trường làm việc">
            <input className="pj-input" value={form.environment} onChange={(e) => set('environment', e.target.value)} placeholder="(tuỳ chọn)" />
          </Row>
        </section>

        <section className="pj-sec" id="pj-s7">
          <h2 className="pj-sec__h">Mô tả chi tiết tuyển dụng</h2>
          <AlbamonTemplateEditor company={form.company} onHtml={setTplHtml} outer={{
            title: form.title, roles: [], period: form.jobDuration, days: form.workDays, start: form.timeStart, end: form.timeEnd,
            benefits: benefitText, education: form.education, preferred: preferenceText(),
            applyMethods: form.applyMethods.join(', '), contactName: form.contactName.trim(), contactPhone: form.employerPhone.trim(),
          }} />
        </section>

        <div className="pj-bar">
          <button type="button" className="pj-bar__ghost" disabled={submitting}
            onClick={clearForm}>Xoá form</button>
          <button type="button" className="pj-bar__ghost" disabled={submitting} onClick={saveDraft}>Lưu tạm</button>
          <button type="button" className="pj-bar__ghost" disabled={submitting} onClick={() => openPreview(window.innerWidth < 761)}>Xem trước</button>
          <button type="submit" className="pj-bar__main" disabled={submitting || employerCheck === 'checking'}>{submitting ? 'Đang đăng...' : 'Đăng tin'}</button>
        </div>
      </form>
      </div>

      <aside className="pj-side" aria-label="Tiến độ điền tin">
        <button type="button" className="pj-side__save" onClick={saveDraft} disabled={submitting}>Lưu tạm</button>
        <button type="submit" form="pj-form" className="pj-side__done" disabled={submitting || employerCheck === 'checking'}>{submitting ? 'Đang đăng...' : 'Đăng tin'}</button>
        <ul className="pj-side__list">
          {sections.map(([id, t, done]) => (
            <li key={id} className={done ? 'is-done' : ''}>
              <button type="button" onClick={() => goSection(id)}>
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M3 8.5l3.2 3.2L13 5" fill="none" stroke="currentColor" strokeWidth="1.6" /></svg>{t}
              </button>
            </li>
          ))}
        </ul>
        <div className="pj-side__pv">
          <button type="button" onClick={() => openPreview(false)}><b>Xem trước</b><span>PC</span></button>
          <button type="button" onClick={() => openPreview(true)}><b>Xem trước</b><span>Mobile</span></button>
        </div>
        <button type="button" className="pj-side__clear" onClick={clearForm} disabled={submitting}>Xoá form</button>
      </aside>
      {prefOpen && (
        <div className="pj-modal" role="dialog" aria-modal aria-label="Điều kiện ưu tiên" onClick={(e) => { if (e.target === e.currentTarget) setPrefOpen(false) }}>
          <section className="pj-modal__box">
            <header className="pj-modal__h">
              <button type="button" aria-label="Đóng" onClick={() => setPrefOpen(false)}>×</button>
              <h1>Điều kiện ưu tiên</h1>
            </header>
            <div className="pj-pref">
              {PREF_GROUPS.map((g, i) => (
                <p key={i}>{g.map((t) => (
                  <button key={t} type="button" aria-pressed={prefDraft.includes(t)} disabled={!prefDraft.includes(t) && prefDraft.length >= 7}
                    onClick={() => setPrefDraft(prefDraft.includes(t) ? prefDraft.filter((x) => x !== t) : [...prefDraft, t])}>{t}</button>
                ))}</p>
              ))}
            </div>
            <div className="pj-pref__foot"><span><b>{prefDraft.length}</b>/7</span>
              <button type="button" className="pj-btn-main" onClick={() => { set('prefPicks', prefDraft); setPrefOpen(false) }}>Áp dụng</button>
            </div>
          </section>
        </div>
      )}
      {catOpen && <CategoryPicker category={form.category} subcategory={form.subcategory} customJob={form.customJob} onClose={() => setCatOpen(false)}
        onPick={(category, subcategory, customJob) => { setForm((f) => ({ ...f, category, subcategory, customJob })); setCatOpen(false) }} />}
      {toast && <div className="pj-toast" role="status">{toast}</div>}
    </div>
  )
}
