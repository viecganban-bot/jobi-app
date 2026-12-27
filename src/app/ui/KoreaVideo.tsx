import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Volume2, VolumeX } from 'lucide-react'
import { useLang } from '../../lib/i18n'
import { KOREA_SITE_URL } from '../webLink'

const SOUND_ON = { vi: 'Bật tiếng', ko: '소리 켜기', en: 'Turn sound on' }
const SOUND_OFF = { vi: 'Tắt tiếng', ko: '소리 끄기', en: 'Turn sound off' }

/** 앱 첫 화면 한국 일자리 배너(대표 2026-12-24 "앱에는 동영상을 집어넣어야"). 배너 전체가 한국 일자리 링크이고, 영상은 소리 없이 반복한다.
 *  소리 나는 자동 재생은 휴대폰이 막으므로 오른쪽 위 스피커 단추를 누르면 켜진다. 앱을 벗어나면 소리는 꺼진다.
 *  소리: 음악은 직접 만든 것, 목소리는 piper vi_VN-vais1000(CC BY).
 *  움직임 줄이기·데이터 절약이거나 자동 재생이 막히면 첫 장면 그림(CSS)만 보인다. */
export default function KoreaVideo({ children }: { children: ReactNode }) {
  const { lang } = useLang()
  const ref = useRef<HTMLVideoElement>(null)
  const [enabled, setEnabled] = useState(false)
  const [ready, setReady] = useState(false)
  const [sound, setSound] = useState(false)

  useEffect(() => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    setEnabled(!saveData && !window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  }, [])

  useEffect(() => {
    const video = ref.current
    if (!video) return
    const play = () => { video.play().catch(() => { /* 첫 장면 그림이 그대로 보인다 */ }) }
    const onVisibility = () => {
      if (document.hidden) { video.muted = true; setSound(false) } else play()
    }
    video.muted = true
    play()
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [enabled])

  function toggleSound() {
    const video = ref.current
    if (!video) return
    video.muted = sound
    setSound(!sound)
    if (video.paused) video.play().catch(() => { video.muted = true; setSound(false) })
  }

  const label = (sound ? SOUND_OFF : SOUND_ON)[lang]
  return (
    <div className="app-kr-wrap">
      <a className="app-kr" href={KOREA_SITE_URL} aria-label="Việc làm tại Hàn Quốc">
        <span className="app-kr__photo" aria-hidden />
        {enabled && <video ref={ref} className={'app-kr__video' + (ready ? ' app-kr__video--ready' : '')} src="/images/app-hero-workers-sound.mp4"
          muted loop playsInline autoPlay preload="auto" aria-hidden tabIndex={-1} onPlaying={() => setReady(true)} />}
        {children}
      </a>
      {ready && <button type="button" className="app-kr__sound" onClick={toggleSound} aria-label={label}>
        {sound ? <Volume2 size={22} aria-hidden /> : <VolumeX size={22} aria-hidden />}
      </button>}
    </div>
  )
}
