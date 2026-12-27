import { useEffect, useState, type CSSProperties } from 'react'

// 두 그림을 같은 칸에 겹친다. 좌우 여백은 높이의 36/260.
const LAYER: CSSProperties = { gridArea: '1 / 1', maxWidth: 'none', marginInline: 'calc(var(--logo-h) * -36 / 260)' }
// 움직이는 동안 멈춘 그림의 i·파랑이·도넛 부분(오른쪽 18.3%)은 가린다 — 글자 Ô에서 조금 겹쳐 틈이 없게.
const HIDE_RIGHT = 'inset(0 18.3% 0 0)'

/** 머리 줄 로고(PC 대표 2026-12-26 "이 영상 적용", 휴대폰 웹·앱 첫 화면 12-27): 서 있던 파랑이가 앉으며 i에 기대면 도넛이 떨어져 글자를 한 바퀴 굴러 파랑이 앞에 서고, 파랑이가 먹는다. 소리 없음, 약 18초 + 4초 쉼 반복.
 *  멈춘 첫 장면을 먼저 보여 주고, 화면이 다 뜬 뒤 움직이는 그림을 받아 같은 자리에 겹친다. 도넛이 글자 밖으로 도는 만큼 그림 좌우에 여백이 있어(780 중 36씩) 당겨 맞춘다. 높이(--logo-h)는 쓰는 화면이 정한다(웹 siteChrome.css, 앱 app.css).
 *  동작 줄이기·데이터 절약을 켠 사람, 그림을 못 받은 때는 멈춘 첫 장면 그대로. */
export function AnimatedLogo() {
  const [load, setLoad] = useState(false)
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
    if (saveData || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let timer = 0
    const start = () => { timer = window.setTimeout(() => setLoad(true), 800) }
    if (document.readyState === 'complete') start()
    else window.addEventListener('load', start, { once: true })
    return () => { window.clearTimeout(timer); window.removeEventListener('load', start) }
  }, [])
  return (
    <span className={`site-logo${ready ? ' site-logo--moving' : ''}`} style={{ display: 'inline-grid', flex: 'none', pointerEvents: 'none' }}>
      <img src="/images/logo-donut-still.webp" alt="Việc gần tôi" width="780" height="260" className="header-top__logo" style={{ ...LAYER, clipPath: ready ? HIDE_RIGHT : undefined }} />
      {load && <img src="/images/logo-donut-anim.webp" alt="" width="780" height="260" className="header-top__logo" style={{ ...LAYER, visibility: ready ? 'visible' : 'hidden' }} onLoad={() => setReady(true)} onError={() => { setLoad(false); setReady(false) }} />}
    </span>
  )
}
