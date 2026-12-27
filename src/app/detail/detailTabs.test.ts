import { activeDetailTab, appDetailTabs, appSectionId } from './detailTabs.ts'
import { JOB_TABS } from '../../lib/jobDetailView.ts'

const eq = (a: unknown, b: unknown, note: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${note}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }

// 탭 이름·순서는 웹 jd2-tabs와 같은 lib 한 곳(JOB_TABS)에서 온다. V3 시안은 'Điều kiện' / 'Mô tả công việc' 두 탭.
eq(JOB_TABS.filter((t) => t.key !== 'company').map((t) => t.label), ['Điều kiện', 'Mô tả công việc'], 'V3 시안의 탭 이름(웹과 같음)')
eq(appDetailTabs(['conditions', 'recruit', 'location', 'description']).map((t) => [t.key, t.label, t.sectionId]),
  [['conditions', 'Điều kiện', 'app-sec-conditions'], ['description', 'Mô tả công việc', 'app-sec-description']], '4구역 모두 있으면 탭 2개, 각 탭은 자기 첫 구역으로 이동')
eq(appDetailTabs(['recruit', 'location', 'description'])[0].sectionId, 'app-sec-recruit', '근무조건 구역이 없으면 Điều kiện 탭은 다음 그려진 구역(모집조건)으로')
eq(appDetailTabs(['location', 'description'])[0].sectionId, 'app-sec-location', '근무조건·모집조건이 없으면 근무지역으로')
eq(appDetailTabs(['conditions', 'recruit', 'location']).map((t) => t.key), ['conditions'], '상세요강이 없으면 그 탭은 만들지 않음(웹 visibleTabs와 같음)')
eq(appDetailTabs([]), [], '그려진 구역이 없으면 탭 줄 없음')
eq(appDetailTabs(['conditions', 'description']).some((t) => t.key === 'company'), false, '앱에는 회사 정보 구역이 없어 그 탭은 없음')
eq(appSectionId('description'), 'app-sec-description', '구역 id는 DetailScreen의 section id와 같은 규칙')

// 활성 탭 — 고정 줄(line) 위로 올라온 마지막 구역의 탭
const line = 160
eq(activeDetailTab({ conditions: 300, recruit: 700, location: 1100, description: 1600 }, line, false), 'conditions', '맨 위: 첫 구역이 아직 줄 아래여도 첫 구역의 탭')
eq(activeDetailTab({ conditions: -400, recruit: 100, location: 600, description: 1100 }, line, false), 'conditions', '모집조건(Điều kiện 탭 소속)이 줄 위로 올라와도 Điều kiện')
eq(activeDetailTab({ conditions: -1200, recruit: -800, location: -300, description: 150 }, line, false), 'description', '상세요강이 줄에 닿으면 Mô tả công việc')
eq(activeDetailTab({ conditions: -1200, recruit: -800, location: 20, description: 400 }, line, true), 'description', '맨 아래까지 내려가면 마지막 구역의 탭(상세요강이 짧아 줄에 못 닿아도)')
eq(activeDetailTab({ location: -100, description: 900 }, line, false), 'conditions', '근무조건·모집조건이 없는 공고도 근무지역이 Điều kiện 탭')
eq(activeDetailTab({}, line, false), null, '구역이 없으면 없음')
console.log('app detailTabs: 탭 구성·구역 이동·활성 탭 판정 통과')
