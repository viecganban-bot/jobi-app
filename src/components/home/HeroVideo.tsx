import { useEffect, useRef, useState } from 'react'
import { useLang } from '../../lib/i18n'

const SOUND_ON = { vi: 'Bật tiếng', ko: '소리 켜기', en: 'Turn sound on' }
const SOUND_OFF = { vi: 'Tắt tiếng', ko: '소리 끄기', en: 'Turn sound off' }

/** PC 메인 배너 영상(대표 2026-12-24). 소리 없이 반복하며(브라우저가 소리 나는 자동 재생을 막음) 오른쪽 아래 스피커 단추를 누르면 음악·대화 소리가 난다.
 *  소리: 음악은 직접 만든 것, 목소리는 piper vi_VN-vais1000(CC BY).
 *  휴대폰 폭·움직임 줄이기·데이터 절약에서는 받지 않고 첫 장면 그림(CSS)만 보인다. */
export default function HeroVideo() {
  const { lang } = useLang()
  const ref = useRef<HTMLVideoElement>(null)
  const [enabled, setEnabled] = useState(false)
  const [ready, setReady] = useState(false)
  const [sound, setSound] = useState(false)

  useEffect(() => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    setEnabled(!saveData
      && window.matchMedia('(min-width: 769px)').matches
      && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }, [])

  useEffect(() => {
    const video = ref.current
    if (!video) return
    video.muted = true
    video.play().catch(() => { /* 자동 재생이 막히면 첫 장면 그림이 그대로 보인다 */ })
  }, [enabled])

  function toggleSound() {
    const video = ref.current
    if (!video) return
    video.muted = sound
    setSound(!sound)
    if (video.paused) video.play().catch(() => { video.muted = true; setSound(false) })
  }

  if (!enabled) return null
  const label = (sound ? SOUND_OFF : SOUND_ON)[lang]
  return (
    <>
      <video ref={ref} className={`home-brand-hero__video${ready ? ' is-ready' : ''}`} src="/images/home-hero-workers.mp4"
        muted loop playsInline autoPlay preload="auto" aria-hidden tabIndex={-1} onPlaying={() => setReady(true)} />
      {ready && <button type="button" className="home-hero-sound" onClick={toggleSound} aria-label={label} title={label}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" />
          {sound ? <path d="M15 9a4 4 0 0 1 0 6M18 6a8 8 0 0 1 0 12" /> : <path d="m16 9 6 6M22 9l-6 6" />}
        </svg>
      </button>}
    </>
  )
}
