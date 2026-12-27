// 로그인 사용자가 직접 고른 지도 지역을 계정에 저장하고 다음 방문 때 되살린다(대표 2026-12-22, PC·모바일 웹 메인 지도 공용).
// 비로그인이면 서버로 아무것도 보내지 않는다. 읽기·쓰기에 실패하면 기본 위치 그대로 쓴다.
import { useEffect, useRef } from 'react'
import { useAuth } from '../../context/AuthContext'
import { loadMapRegion, saveMapRegion } from '../../lib/accountProfileStorage'
import { mapVisit } from '../../lib/mapOrigin'

let visitUser: string | undefined
let saving: Promise<void> = Promise.resolve()

export function useAccountMapRegion(restore: (label: string) => void): (label: string) => void {
  const userId = useAuth().user?.id
  const restoreRef = useRef(restore)
  restoreRef.current = restore
  useEffect(() => {
    // 다른 계정으로 바뀌었으면 앞 계정이 고른 위치를 이어 쓰지 않는다.
    if (visitUser && visitUser !== userId) mapVisit.origin = null
    visitUser = userId
    if (!userId || mapVisit.origin) return
    let alive = true
    loadMapRegion(userId)
      .then((label) => { if (alive && label && !mapVisit.origin) restoreRef.current(label) }) // 그 사이 직접 고른 위치가 우선
      .catch(() => {})
    return () => { alive = false }
  }, [userId])
  return (label) => {
    if (userId) saving = saving.then(() => saveMapRegion(userId, label)).catch(() => {}) // 고른 순서대로 저장
  }
}
