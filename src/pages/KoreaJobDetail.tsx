import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { Bookmark, BookmarkCheck } from 'lucide-react'
import JobLocationMap from '../components/JobLocationMap'
import { useAuth } from '../context/AuthContext'
import { fetchKoreaJob, fetchKoreaJobWorkLocations } from '../lib/koreaJobsApi'
import { formatKoreaSalary, koreaJobDisplayDescription, koreaJobDisplayLocation, koreaJobDisplayTitle, koreaMapView, koreaSavedId } from '../lib/koreaJobFormat'
import { isJobSaved, toggleSavedJobId } from '../lib/storage'
import type { KoreaJob, KoreaJobWorkLocation } from '../types/koreaJob'

function InfoRow({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid #f0f0f0', fontSize: '14px' }}>
      <span style={{ color: '#888' }}>{label}</span>
      <span style={{ color: '#1a1a1a', fontWeight: 600, textAlign: 'right' }}>{value}</span>
    </div>
  )
}

function yesNo(v: boolean | null): string | null {
  if (v === null) return null
  return v ? 'Có' : 'Không'
}

export default function KoreaJobDetail() {
  const { id } = useParams<{ id: string }>()
  const { user } = useAuth()
  const [job, setJob] = useState<KoreaJob | null>(null)
  const [workLocations, setWorkLocations] = useState<KoreaJobWorkLocation[]>([])
  const [loading, setLoading] = useState(true)
  const [saved, setSaved] = useState(() => (id ? isJobSaved(koreaSavedId(Number(id)), user?.id) : false))

  useEffect(() => {
    const numericId = Number(id)
    if (!id || Number.isNaN(numericId)) { setLoading(false); return }
    let cancelled = false
    Promise.all([fetchKoreaJob(numericId), fetchKoreaJobWorkLocations(numericId)]).then(
      ([jobData, locations]) => {
        if (cancelled) return
        setJob(jobData)
        setWorkLocations(locations)
        setLoading(false)
      },
    )
    return () => { cancelled = true }
  }, [id])

  useEffect(() => {
    if (id) setSaved(isJobSaved(koreaSavedId(Number(id)), user?.id))
  }, [id, user?.id])

  const onToggleSave = () => {
    if (!id) return
    setSaved(toggleSavedJobId(koreaSavedId(Number(id)), user?.id))
  }

  if (loading) {
    return <div className="page page--narrow" role="status" style={{ textAlign: 'center', padding: '64px 24px' }}>Đang tải...</div>
  }

  if (!job) {
    return (
      <div className="page page--narrow not-found">
        <h1>Không tìm thấy tin tuyển dụng</h1>
        <p>Tin có thể đã hết hạn hoặc không tồn tại.</p>
        <Link to="/viec-han-quoc" className="btn btn--primary">Quay lại danh sách</Link>
      </div>
    )
  }

  const displayTitle = koreaJobDisplayTitle(job)
  const displayDescription = koreaJobDisplayDescription(job)

  const geocoded = workLocations.filter((l) => typeof l.lat === 'number' && typeof l.lng === 'number')
  // 한국 근무지는 한국 영역 안(koreaMapView)에서 지도 점으로 만든다 — 베트남 전용 jobCoords에 기대지 않는다(#1171).
  const mapView = koreaMapView(geocoded)

  return (
    <div style={{ background: '#f7f8fc', minHeight: '100vh' }}>
      <div style={{ maxWidth: '800px', margin: '0 auto', padding: '20px 16px' }}>
        <Link to="/viec-han-quoc" style={{ color: '#c0392b', fontSize: '14px', fontWeight: 600, textDecoration: 'none' }}>
          ← Quay lại danh sách
        </Link>

        <div style={{ background: '#fff', borderRadius: '16px', padding: '24px', marginTop: '16px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
          <div>
            {job.category && (
              <span style={{ display: 'inline-block', background: '#fff3f3', color: '#c0392b', borderRadius: '20px', padding: '4px 12px', fontSize: '12px', fontWeight: 600, marginBottom: '10px' }}>
                {job.category}
              </span>
            )}
            <h1 style={{ fontSize: '22px', fontWeight: 800, margin: '0 0 8px', lineHeight: 1.3 }}>{displayTitle}</h1>
            {job.company && <p style={{ color: '#555', fontWeight: 600, margin: 0 }}>{job.company}</p>}
          </div>
          <button
            type="button"
            onClick={onToggleSave}
            aria-label={saved ? 'Bỏ lưu tin' : 'Lưu tin'}
            title={saved ? 'Bỏ lưu tin' : 'Lưu tin'}
            style={{
              flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center',
              width: '36px', height: '36px', borderRadius: '10px', cursor: 'pointer',
              border: saved ? '1px solid #f5c6c0' : '1px solid #eee',
              background: saved ? '#fff3f3' : '#fff', color: '#c0392b',
            }}
          >
            {saved ? <BookmarkCheck size={18} strokeWidth={1.8} /> : <Bookmark size={18} strokeWidth={1.8} />}
          </button>
        </div>

        <div style={{ background: '#fff', borderRadius: '16px', padding: '20px', marginTop: '16px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)' }}>
          <h2 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '4px' }}>THÔNG TIN TUYỂN DỤNG</h2>
          <InfoRow label="Mức lương" value={formatKoreaSalary(job)} />
          <InfoRow label="Khu vực" value={koreaJobDisplayLocation(job)} />
          <InfoRow label="Hạn nộp hồ sơ" value={job.deadline} />
          <InfoRow label="Thời gian làm việc" value={job.working_hours} />
          <InfoRow label="Ngày làm việc" value={job.working_days} />
          <InfoRow label="Ngày nghỉ" value={job.days_off} />
          <InfoRow label="Số lượng tuyển" value={job.headcount != null ? String(job.headcount) : null} />
          <InfoRow label="Yêu cầu giới tính" value={job.gender_condition === 'male' ? 'Nam' : job.gender_condition === 'female' ? 'Nữ' : job.gender_condition === 'any' ? 'Không yêu cầu' : null} />
          <InfoRow label="Độ tuổi" value={job.age_condition} />
          <InfoRow label="Yêu cầu tiếng Hàn" value={job.korean_level_required} />
          <InfoRow label="Kinh nghiệm" value={job.experience_required} />
          <InfoRow label="Yêu cầu visa" value={job.visa_status_required} />
          <InfoRow label="Ký túc xá" value={yesNo(job.dormitory)} />
          <InfoRow label="Ăn uống" value={yesNo(job.meals)} />
          <InfoRow label="Đưa đón" value={yesNo(job.transportation)} />
        </div>

        {mapView && (
          <div style={{ background: '#fff', borderRadius: '16px', padding: '20px', marginTop: '16px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)' }}>
            <h2 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '12px' }}>KHU VỰC LÀM VIỆC</h2>
            {geocoded.map((loc) => (
              <p key={loc.id} style={{ fontSize: '14px', color: '#333', marginBottom: '4px' }}>{loc.raw_address}</p>
            ))}
            <JobLocationMap
              lat={mapView.points[0].lat}
              lng={mapView.points[0].lng}
              title={displayTitle ?? ''}
              zoom={mapView.zoom}
              extraMarkers={mapView.points.length > 1 ? mapView.points : undefined}
            />
            <p style={{ fontSize: '12px', color: '#999', marginTop: '8px' }}>
              Vị trí hiển thị là vị trí gần đúng theo khu vực tuyển dụng.
            </p>
          </div>
        )}

        {displayDescription && (
          <div style={{ background: '#fff', borderRadius: '16px', padding: '20px', marginTop: '16px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)' }}>
            <h2 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '12px' }}>MÔ TẢ CÔNG VIỆC</h2>
            <p style={{ fontSize: '14px', color: '#333', lineHeight: 1.7, whiteSpace: 'pre-wrap' }}>{displayDescription}</p>
          </div>
        )}

        <div style={{ background: '#fff', borderRadius: '16px', padding: '20px', marginTop: '16px', marginBottom: '32px', boxShadow: '0 2px 12px rgba(0,0,0,0.08)' }}>
          <h2 style={{ fontSize: '15px', fontWeight: 700, marginBottom: '12px' }}>CÁCH LIÊN HỆ ỨNG TUYỂN</h2>
          {/* 2026-09-30 사용자 지시: 크롤링·수집한 원본 채용사이트로 연결하지 않는다(CLAUDE.md 규칙). */}
          <p style={{ fontSize: '14px', color: '#333', lineHeight: 1.6, marginBottom: 0 }}>
            {job.contact_method && !/원본|tin gốc|trang gốc|website gốc|original/i.test(job.contact_method)
              ? job.contact_method
              : 'Tin này chưa có thông tin liên hệ trực tiếp.'}
          </p>
        </div>
      </div>
    </div>
  )
}
