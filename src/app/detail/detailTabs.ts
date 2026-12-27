import { JOB_SECTION_ORDER, JOB_TABS, tabOfSection, type JobTabKey } from '../../lib/jobDetailView'
import type { JobSection } from '../../data/jobSchema'

/** 공고 상세 탭 줄 — V3 시안(docs/design/app-v3.html '탭 · 기존(Điều kiện / Mô tả)', JOBI 유지·대표 확정)과 웹 jd2-tabs(pages/JobDetail.tsx)의 같은 규칙.
 *  탭 이름·구역 대응은 웹과 같은 lib/jobDetailView(JOB_TABS·tabOfSection) 한 곳을 쓴다. 앱에는 'Thông tin công ty' 구역이 없어 그 탭은 만들지 않는다(V3도 2개).
 *  탭은 내용을 숨기지 않고 구역으로 스크롤만 한다. 이 파일은 순수 함수만 둔다(DOM 접근은 DetailTabs.tsx). */
export const appSectionId = (s: JobSection) => `app-sec-${s}`

export interface AppDetailTab { key: JobTabKey; label: string; sectionId: string }

/** 실제로 화면에 그려진 구역(present)만으로 탭을 만든다 — 탭의 이동 대상은 그 탭 구역 중 앞에서 처음 그려진 것. 그려진 구역이 없는 탭은 빼고, 그려진 구역이 없으면 탭 줄도 없다. */
export function appDetailTabs(present: readonly JobSection[]): AppDetailTab[] {
  const tabs: AppDetailTab[] = []
  for (const t of JOB_TABS) {
    const first = t.sections.find((s) => present.includes(s))
    if (first) tabs.push({ key: t.key, label: t.label, sectionId: appSectionId(first) })
  }
  return tabs
}

/** 현재 탭 — 고정 줄(line, 화면 위 기준 px) 위로 올라온 마지막 구역의 탭. 맨 아래까지 내려가면 마지막 구역의 탭(웹과 같은 규칙). */
export function activeDetailTab(tops: Partial<Record<JobSection, number>>, line: number, atBottom: boolean): JobTabKey | null {
  const present = JOB_SECTION_ORDER.filter((s) => typeof tops[s] === 'number')
  if (present.length === 0) return null
  let current = present[0]
  for (const s of present) if ((tops[s] as number) <= line) current = s
  if (atBottom) current = present[present.length - 1]
  return tabOfSection(current)
}
