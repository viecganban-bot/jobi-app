import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import JobApplyButton from './JobApplyButton'
import { useAuth } from '../context/AuthContext'
import { ALL_CATEGORIES, CATEGORY_ICONS, CATEGORY_LABELS } from '../data/categories'
import { REGION_MACRO_TABS } from '../data/jobRegions'
import { SUBCATEGORY_LABELS } from '../data/subcategories'
import { hasAppliedToJob } from '../lib/applicationsStorage'
import { loadJobsViewMode, matchesDateRange, saveJobsViewMode, type DateRangeFilter, type JobsViewMode } from '../lib/jobsListView'
import {
  ALL_TIME_SLOTS,
  TIME_SLOT_LABELS,
  WORK_DAYS_LABELS,
  WORK_PERIOD_LABELS,
  hasPrefs,
  loadPrefs,
  matchJobs,
  savePrefs,
  type JobMatch,
  type RecommendPrefs,
  type TimeSlot,
  type WorkDaysPref,
  type WorkPeriodPref,
} from '../lib/recommendStorage'
import { isJobSaved, toggleSavedJobId } from '../lib/storage'
import type { Job, JobCategory } from '../types/job'
import { useApply } from './useApply'
import ApplyModal from './ApplyModal'
import JobsListToolbar from './JobsListToolbar'
import JobsTable, { type JobsTableRow } from './JobsTable'
import SalaryText from './SalaryText'
import { T, useT } from '../lib/i18n'

const SALARY_OPTIONS = [
  { value: 0, label: 'Không giới hạn' },
  { value: 20_000, label: 'Từ 20.000 đ/giờ' },
  { value: 25_000, label: 'Từ 25.000 đ/giờ' },
  { value: 30_000, label: 'Từ 30.000 đ/giờ' },
  { value: 40_000, label: 'Từ 40.000 đ/giờ' },
  { value: 50_000, label: 'Từ 50.000 đ/giờ' },
]

function ScoreBadge({ score }: { score: number }) {
  const pct = Math.min(100, score)
  const cls =
    pct >= 75 ? 'score-badge--high' : pct >= 55 ? 'score-badge--mid' : 'score-badge--low'
  return (
    <span className={`score-badge ${cls}`} title={`Độ phù hợp: ${pct}%`}>
      {pct}%
    </span>
  )
}

function formatShortDate(iso: string | undefined) {
  if (!iso) return undefined
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return undefined
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })
}

// 표 뷰(JobsTable)의 마지막 열 — RecommendCard와 같은 지원/저장 상태·로직을
// 그대로 쓰되, 카드 전체가 아니라 버튼 2개만 필요해서 별도로 뺐다.
function RecommendRowActions({ job, seekerId, onApply }: { job: Job; seekerId?: string; onApply: (j: Job) => void }) {
  const [saved, setSaved] = useState(() => isJobSaved(job.id, seekerId))
  const [applied, setApplied] = useState(false)

  useEffect(() => {
    setSaved(isJobSaved(job.id, seekerId))
  }, [job.id, seekerId])

  useEffect(() => {
    let cancelled = false
    hasAppliedToJob(job.id, seekerId).then((v) => { if (!cancelled) setApplied(v) })
    return () => { cancelled = true }
  }, [job.id, seekerId])

  const handleSave = (e: React.MouseEvent) => {
    e.preventDefault()
    setSaved(toggleSavedJobId(job.id, seekerId))
  }

  return (
    <div className="jm-table-row-actions">
      <JobApplyButton job={job} applied={applied} onInternalApply={onApply} />
      <button
        className={`job-card__bookmark${saved ? ' job-card__bookmark--saved' : ''}`}
        onClick={handleSave}
        aria-label={saved ? 'Bỏ lưu' : 'Lưu tin'}
        title={saved ? 'Bỏ lưu' : 'Lưu tin'}
      >
        <svg
          className="job-card__bookmark-icon"
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill={saved ? 'currentColor' : 'none'}
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
        </svg>
      </button>
    </div>
  )
}

function RecommendCard({
  match,
  seekerId,
  onApply,
}: {
  match: JobMatch
  seekerId?: string
  onApply: (j: Job) => void
}) {
  const { job, score, reasons } = match
  const [saved, setSaved] = useState(() => isJobSaved(job.id, seekerId))
  const [applied, setApplied] = useState(false)

  useEffect(() => {
    setSaved(isJobSaved(job.id, seekerId))
  }, [job.id, seekerId])

  useEffect(() => {
    let cancelled = false
    hasAppliedToJob(job.id, seekerId).then((v) => { if (!cancelled) setApplied(v) })
    return () => { cancelled = true }
  }, [job.id, seekerId])

  const handleSave = (e: React.MouseEvent) => {
    e.preventDefault()
    setSaved(toggleSavedJobId(job.id, seekerId))
  }

  return (
    <li className="rec-card">
      <div className="rec-card__score-row">
        <ScoreBadge score={score} />
        <div className="rec-card__reasons">
          {reasons.slice(0, 3).map((r) => (
            <span key={r} className="rec-card__reason">
              {r}
            </span>
          ))}
        </div>
      </div>
      <Link to={`/viec-lam/${job.id}`} className="rec-card__link">
        <p className="rec-card__title">{job.title}</p>
        <p className="rec-card__company">{job.company}</p>
        <p className="rec-card__salary"><SalaryText job={job} /></p>
        <p className="rec-card__location">📍 {job.location}</p>
      </Link>
      <div className="rec-card__actions">
        <JobApplyButton job={job} applied={applied} onInternalApply={onApply} />
        <button
          className={`job-card__bookmark${saved ? ' job-card__bookmark--saved' : ''}`}
          onClick={handleSave}
          aria-label={saved ? 'Bỏ lưu' : 'Lưu tin'}
          title={saved ? 'Bỏ lưu' : 'Lưu tin'}
        >
          <svg
            className="job-card__bookmark-icon"
            viewBox="0 0 24 24"
            width="18"
            height="18"
            fill={saved ? 'currentColor' : 'none'}
            stroke="currentColor"
            strokeWidth="2"
          >
            <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
          </svg>
        </button>
      </div>
    </li>
  )
}

export function RecommendSection({ jobs }: { jobs: Job[] }) {
  const tr = useT()
  const { user } = useAuth()
  const [prefs, setPrefs] = useState<RecommendPrefs>(() => loadPrefs())
  const [draft, setDraft] = useState<RecommendPrefs>(() => loadPrefs())
  const [open, setOpen] = useState(false)
  const formRef = useRef<HTMLDivElement>(null)

  const [view, setView] = useState<JobsViewMode>(() => loadJobsViewMode())
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all')
  const [sortValue, setSortValue] = useState<'score' | 'posted'>('score')
  const [pageSize, setPageSize] = useState<number>(20)
  const handleViewChange = (v: JobsViewMode) => { setView(v); saveJobsViewMode(v) }

  const { status, job: applyJob, profile, openApply, confirm, close, retry } = useApply()

  useEffect(() => {
    const onUpdate = () => {
      const p = loadPrefs()
      setPrefs(p)
      setDraft(p)
    }
    window.addEventListener('vgb:recommend-prefs', onUpdate)
    return () => window.removeEventListener('vgb:recommend-prefs', onUpdate)
  }, [])

  // Scroll form into view when opened
  useEffect(() => {
    if (open) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [open])

  const matches = matchJobs(jobs, prefs)
  const filteredMatches = matches.filter((m) => matchesDateRange(m.job.postedAt, dateRange))
  const sortedMatches = sortValue === 'posted'
    ? [...filteredMatches].sort((a, b) => b.job.postedAt.localeCompare(a.job.postedAt))
    : filteredMatches
  const visible = sortedMatches.slice(0, pageSize)
  const active = hasPrefs(prefs)

  const toggleSlot = (slot: TimeSlot) => {
    setDraft((d) => ({
      ...d,
      timeSlots: d.timeSlots.includes(slot)
        ? d.timeSlots.filter((s) => s !== slot)
        : [...d.timeSlots, slot],
    }))
  }

  const toggleCat = (cat: JobCategory) => {
    setDraft((d) => {
      const nextCategories = d.categories.includes(cat)
        ? d.categories.filter((c) => c !== cat)
        : [...d.categories, cat]
      // 대분류 선택 해제 시 그 밑의 소분류 선택도 같이 정리(선택 안 된
      // 대분류의 소분류만 남아있으면 UI에 안 보이는데 실제로는 필터에
      // 살아있는 상태가 되는 것을 방지).
      const nextSubcategories = nextCategories.includes(cat)
        ? d.subcategories
        : d.subcategories.filter((key) => !key.startsWith(`${cat}:`))
      return { ...d, categories: nextCategories, subcategories: nextSubcategories }
    })
  }

  const toggleSubcat = (category: JobCategory, subId: string) => {
    const key = `${category}:${subId}`
    setDraft((d) => ({
      ...d,
      subcategories: d.subcategories.includes(key)
        ? d.subcategories.filter((k) => k !== key)
        : [...d.subcategories, key],
    }))
  }

  const handleSave = () => {
    savePrefs(draft)
    setPrefs(draft)
    setOpen(false)
  }

  const handleReset = () => {
    const empty: RecommendPrefs = {
      regionId: '', minHourlySalary: 0, timeSlots: [], categories: [], subcategories: [], workDays: 'any', workPeriod: 'any',
    }
    setDraft(empty)
    savePrefs(empty)
    setPrefs(empty)
    setOpen(false)
  }

  return (
    <section className="rec-section" aria-label="Gợi ý việc làm phù hợp">
      <div className="rec-section__header">
        <div className="rec-section__title-row">
          <span className="rec-section__icon" aria-hidden>
            ✨
          </span>
          <h2 className="rec-section__title"><T>Gợi ý cho bạn</T></h2>
          {active && matches.length > 0 && (
            <span className="rec-section__count">{matches.length} việc phù hợp</span>
          )}
        </div>
        <button
          className={`rec-section__settings-btn${open ? ' rec-section__settings-btn--active' : ''}`}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-label="Thiết lập điều kiện gợi ý"
        >
          {open ? 'Đóng' : active ? 'Sửa điều kiện' : 'Thiết lập'}
        </button>
      </div>

      {/* ── Preference form ── */}
      {open && (
        <div className="rec-form" ref={formRef}>
          <div className="rec-form__grid">
            {/* Region */}
            <label className="rec-form__field">
              <span className="rec-form__label"><T>📍 Khu vực</T></span>
              <select
                className="field__input rec-form__select"
                value={draft.regionId}
                onChange={(e) => setDraft((d) => ({ ...d, regionId: e.target.value }))}
              >
                <option value="">{tr('Tất cả khu vực')}</option>
                {REGION_MACRO_TABS.flatMap((t) => t.provinces).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>

            {/* Min salary */}
            <label className="rec-form__field">
              <span className="rec-form__label"><T>💰 Lương tối thiểu</T></span>
              <select
                className="field__input rec-form__select"
                value={draft.minHourlySalary}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, minHourlySalary: Number(e.target.value) }))
                }
              >
                {SALARY_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Time slots */}
          <div className="rec-form__field">
            <span className="rec-form__label"><T>🕐 Khung giờ ưu tiên</T></span>
            <div className="rec-form__chips">
              {ALL_TIME_SLOTS.map((ts) => (
                <button
                  key={ts}
                  type="button"
                  className={`rec-chip${draft.timeSlots.includes(ts) ? ' rec-chip--active' : ''}`}
                  onClick={() => toggleSlot(ts)}
                >
                  {TIME_SLOT_LABELS[ts]}
                </button>
              ))}
            </div>
          </div>

          {/* Work days */}
          <div className="rec-form__field">
            <span className="rec-form__label"><T>📅 Ngày làm việc</T></span>
            <div className="rec-form__chips">
              {(['any', 'weekday', 'weekend'] as WorkDaysPref[]).map((wd) => (
                <button
                  key={wd}
                  type="button"
                  className={`rec-chip${draft.workDays === wd ? ' rec-chip--active' : ''}`}
                  onClick={() => setDraft((d) => ({ ...d, workDays: wd }))}
                >
                  {WORK_DAYS_LABELS[wd]}
                </button>
              ))}
            </div>
          </div>

          {/* Work period */}
          <div className="rec-form__field">
            <span className="rec-form__label"><T>⏳ Thời hạn làm việc</T></span>
            <div className="rec-form__chips">
              {(['any', 'long', 'short'] as WorkPeriodPref[]).map((wp) => (
                <button
                  key={wp}
                  type="button"
                  className={`rec-chip${draft.workPeriod === wp ? ' rec-chip--active' : ''}`}
                  onClick={() => setDraft((d) => ({ ...d, workPeriod: wp }))}
                >
                  {WORK_PERIOD_LABELS[wp]}
                </button>
              ))}
            </div>
          </div>

          {/* Categories */}
          <div className="rec-form__field">
            <span className="rec-form__label"><T>🏷 Loại công việc ưu tiên</T></span>
            <div className="rec-form__chips">
              {ALL_CATEGORIES.map(
                (cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`rec-chip${draft.categories.includes(cat) ? ' rec-chip--active' : ''}`}
                    onClick={() => toggleCat(cat)}
                  >
                    {CATEGORY_ICONS[cat]} <T>{CATEGORY_LABELS[cat]}</T>
                  </button>
                ),
              )}
            </div>
          </div>

          {/* Subcategories — 선택된 대분류 아래 소분류만 보여준다(UrgentJobsPage.tsx의
              2단 구조와 동일한 원칙, 단 여기는 스코어링 가점용 소프트 조건). */}
          {draft.categories.length > 0 && (
            <div className="rec-form__field">
              <span className="rec-form__label"><T>🔖 Phân loại chi tiết</T></span>
              <div className="rec-form__chips">
                {draft.categories.flatMap((cat) =>
                  SUBCATEGORY_LABELS[cat]
                    ? Object.entries(SUBCATEGORY_LABELS[cat]!).map(([subId, label]) => {
                        const key = `${cat}:${subId}`
                        return (
                          <button
                            key={key}
                            type="button"
                            className={`rec-chip${draft.subcategories.includes(key) ? ' rec-chip--active' : ''}`}
                            onClick={() => toggleSubcat(cat, subId)}
                          >
                            {label}
                          </button>
                        )
                      })
                    : [],
                )}
              </div>
            </div>
          )}

          <div className="rec-form__actions">
            <button className="btn btn--primary" onClick={handleSave}>
              Lưu &amp; tìm việc phù hợp
            </button>
            {active && (
              <button className="btn btn--ghost btn--sm" onClick={handleReset}>
                Đặt lại
              </button>
            )}
          </div>
        </div>
      )}

      {/* ── Results ── */}
      {!open && !active && (
        <div className="rec-empty">
          <p className="rec-empty__text">
            Cho chúng tôi biết <strong><T>khu vực, mức lương và khung giờ</T></strong> bạn muốn — Việc gần tôi sẽ
            tự động chọn ra những tin tuyển dụng phù hợp nhất.
          </p>
          <button className="btn btn--primary btn--sm" onClick={() => setOpen(true)}>
            Thiết lập ngay
          </button>
        </div>
      )}

      {!open && active && matches.length === 0 && (
        <div className="rec-empty">
          <p className="rec-empty__text">
            Chưa tìm thấy công việc khớp với điều kiện của bạn. Thử điều chỉnh khu vực hoặc mức
            lương.
          </p>
          <button className="btn btn--ghost btn--sm" onClick={() => setOpen(true)}>
            Sửa điều kiện
          </button>
        </div>
      )}

      {!open && active && matches.length > 0 && (
        <>
          <JobsListToolbar
            count={filteredMatches.length}
            countLabel="việc phù hợp"
            dateRange={dateRange}
            onDateRangeChange={setDateRange}
            sortOptions={[
              { value: 'score', label: 'Độ phù hợp cao nhất' },
              { value: 'posted', label: 'Đăng gần đây nhất' },
            ]}
            sortValue={sortValue}
            onSortChange={(v) => setSortValue(v as 'score' | 'posted')}
            pageSize={pageSize}
            onPageSizeChange={setPageSize}
            view={view}
            onViewChange={handleViewChange}
          />
          {view === 'table' ? (
            <JobsTable
              dateColumnLabel="Ngày đăng"
              showTrailingColumn
              rows={visible.map((m): JobsTableRow => ({
                id: m.job.id,
                href: `/viec-lam/${m.job.id}`,
                region: m.job.location,
                title: m.job.title,
                company: m.job.company,
                salary: m.job.salary,
                hours: m.job.hours,
                dateLabel: formatShortDate(m.job.postedAt),
                badge: `${Math.min(100, m.score)}%`,
                trailing: <RecommendRowActions job={m.job} seekerId={user?.id} onApply={openApply} />,
              }))}
            />
          ) : (
            <ul className="rec-list">
              {visible.map((m) => (
                <RecommendCard key={m.job.id} match={m} seekerId={user?.id} onApply={openApply} />
              ))}
            </ul>
          )}
        </>
      )}

      <ApplyModal
        status={status}
        job={applyJob}
        profile={profile}
        onConfirm={confirm}
        onClose={close}
        onRetry={retry}
      />
    </section>
  )
}
