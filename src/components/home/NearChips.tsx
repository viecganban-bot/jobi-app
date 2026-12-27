import { BusFront, Sun } from 'lucide-react'
import type { ExtraConditionKey } from '../../lib/homeMapFilters'
import { T } from '../../lib/i18n'

/** 반경·낮 근무·통근버스 빠른 선택(대표 2026-12-23 시안) */
export default function NearChips({ radiusKm, extras, onRadius, onExtra }: { radiusKm: number | null; extras: readonly ExtraConditionKey[]; onRadius: (km: number) => void; onExtra: (key: ExtraConditionKey) => void }) {
  return <div className="near-chips">
    {[1, 3, 5, 10].map(km => <button key={km} type="button" aria-pressed={radiusKm === km} onClick={() => onRadius(km)}>{km} km</button>)}
    <button type="button" aria-pressed={extras.includes('shift_day')} onClick={() => onExtra('shift_day')}><Sun size={14} aria-hidden /> <T>Ca ngày</T></button>
    <button type="button" aria-pressed={extras.includes('shuttle_bus')} onClick={() => onExtra('shuttle_bus')}><BusFront size={14} aria-hidden /> <T>Xe đưa đón</T></button>
  </div>
}
