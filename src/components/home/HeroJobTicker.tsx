import { useEffect, useState } from 'react'
import { useLang } from '../../lib/i18n'
import { fetchHeroJobs, type KoreaHeroJob } from '../../lib/koreaHeroJobs'
import { KOREA_SITE_URL } from '../../lib/koreaSite'

const UNIT = {
  hour: { vi: '/giờ', ko: '/시간', en: '/hour' },
  day: { vi: '/ngày', ko: '/일', en: '/day' },
  month: { vi: '/tháng', ko: '/월', en: '/month' },
}
const VIEW = { vi: 'Xem việc làm Hàn Quốc', ko: '한국 일자리 보기', en: 'View jobs in Korea' }

/** PC 메인 배너의 한국 일자리 한 줄(대표 2026-12-24 "클릭을 하게 할 수 있는 유도 장치"). 배너 전체가 한국 사이트 메인으로 가는 링크 하나다(대표 "메인 화면으로 가라니까" — 공고 화면으로 바로 보내지 않음).
 *  한국 사이트에 지금 올라온 공고가 4초마다 바뀌고, 마우스를 올리거나 키보드로 고르면 멈춘다. 공고를 못 받으면 버튼만 보인다. */
export default function HeroJobTicker() {
  const { lang } = useLang()
  const [jobs, setJobs] = useState<KoreaHeroJob[] | null>(null)
  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)
  const count = jobs?.length ?? 0

  useEffect(() => {
    let alive = true
    const slow = setTimeout(() => setJobs(now => now ?? []), 2500) // 늦어지면 버튼부터 보이고, 공고가 오면 바꾼다
    void fetchHeroJobs().then(list => { if (alive) setJobs(list) })
    return () => { alive = false; clearTimeout(slow) }
  }, [])

  useEffect(() => {
    if (paused || count < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const timer = setInterval(() => setIndex(i => (i + 1) % count), 4000)
    return () => clearInterval(timer)
  }, [paused, count])

  if (!jobs) return null
  const job = jobs[index]
  return (
    <a className={`home-hero-job home-hero-job--${lang}`} href={`${KOREA_SITE_URL}/`}
      onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}>
      {job && <span className="home-hero-job__line" key={job.id}>
        <strong>{job.pay.min.toLocaleString(lang === 'vi' ? 'vi-VN' : 'en-US')}{lang === 'ko' ? '원' : ' won'}<small>{UNIT[job.pay.unit][lang]}</small></strong>
        <span className="home-hero-job__what">{job.role[lang]} · {job.place[lang]}</span>
      </span>}
      <span className="home-hero-job__go">{VIEW[lang]}<i aria-hidden>→</i></span>
    </a>
  )
}
