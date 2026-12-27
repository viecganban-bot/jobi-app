import { emptyPostForm, validatePostForm, type PostFieldKey, type PostForm } from '../../lib/postJobSubmit.ts'
import { clampStep, cleanPin, districtsOf, FIELD_STEP, patchLaterSteps, POST_STEP_COUNT, POST_STEPS, stepGate, wardsFor } from './postSteps.ts'

const eq = (a: unknown, b: unknown, note: string) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${note}: ${JSON.stringify(a)} !== ${JSON.stringify(b)}`) }
const blocked = (form: PostForm, step: number) => { const g = stepGate(form, step); return g.ok ? 'ok' : `${g.field}@${g.step}` }

const s1 = { ...emptyPostForm, title: 'Tuyển phục vụ', employmentType: 'full_time' as const, hires: '5' }
const s2 = { ...s1, salaryAmount: '8000000', timeStart: '08:00', timeEnd: '17:00' }
const s3 = { ...s2, company: 'Nhà hàng A', province: 'Bắc Ninh', ward: 'Võ Cường', street: '12 Trần Nhật Duật' }
const s4 = { ...s3, ongoing: true }
const s5 = { ...s4, employerPhone: '0912345678' }
const s6 = { ...s5, work: 'Phục vụ bàn theo ca' }

// 6단계 이름·필수 칸이 걸린 단계
eq(POST_STEP_COUNT, 6, '단계 수 6')
eq(POST_STEPS[0], 'Nội dung tuyển dụng', '1단계 이름')
eq(POST_STEPS[5], 'Mô tả chi tiết tuyển dụng', '6단계 이름')
const keys: PostFieldKey[] = ['title', 'company', 'salary', 'time', 'employment', 'deadline', 'hires', 'age', 'street', 'description', 'phone', 'zalo']
eq(keys.every((k) => FIELD_STEP[k] >= 1 && FIELD_STEP[k] <= 6), true, '모든 필수 칸에 단계가 있음')

// 1단계: 제목·형태·인원만 본다(뒤 단계 칸이 비어도 통과)
eq(blocked(emptyPostForm, 1), 'title@1', '1단계 빈 칸은 제목에서 막힘')
eq(blocked({ ...s1, title: ' ' }, 1), 'title@1', '공백 제목')
eq(blocked({ ...s1, employmentType: '' as PostForm['employmentType'] }, 1), 'employment@1', '형태 없음')
eq(blocked({ ...s1, hires: '' }, 1), 'hires@1', '인원 없음')
eq(blocked(s1, 1), 'ok', '1단계 채우면 뒤 단계가 비어도 통과')

// 2단계: 검사 순서(회사 → 급여)와 달라도 현재 단계의 급여·시간이 비면 막는다
eq(blocked(s1, 2), 'salary@2', '급여 없음(회사도 비었지만 2단계 칸이 먼저 걸림)')
eq(blocked({ ...s1, salaryAmount: '8000000' }, 2), 'time@2', '시간 없음')
eq(blocked({ ...s1, salaryNegotiable: true, hoursNegotiable: true }, 2), 'ok', '급여·시간 협의면 통과')
eq(blocked(s2, 2), 'ok', '2단계 채우면 통과')

// 3단계: 회사·주소
eq(blocked(s2, 3), 'company@3', '회사 없음')
eq(blocked({ ...s2, company: 'A' }, 3), 'street@3', '주소 없음')
eq(blocked(s3, 3), 'ok', '3단계 채우면 통과')

// 4단계: 마감일·나이
eq(blocked(s3, 4), 'deadline@4', '마감일 없음')
eq(blocked({ ...s3, ongoing: true, ageMin: '10' }, 4), 'age@4', '나이 범위 밖')
eq(blocked(s4, 4), 'ok', '4단계 통과')
eq(blocked({ ...s3, applicationDeadline: '2099-01-01' }, 4), 'ok', '마감일 직접 선택도 통과')

// 5단계: 전화
eq(blocked(s4, 5), 'phone@5', '전화 없음')
eq(blocked({ ...s4, employerPhone: '123' }, 5), 'phone@5', '전화 형식 오류')
eq(blocked(s5, 5), 'ok', '5단계 통과')

// 6단계 = 제출 직전 검사 전체(웹과 같은 검사)
eq(blocked(s5, 6), 'description@6', '내용 없음')
eq(blocked(s6, 6), 'ok', '6단계 통과')
eq(validatePostForm(s6, false).ok, true, '제출 검사도 통과')
eq(blocked(emptyPostForm, 6), 'title@1', '앞 단계 칸이 비면 그 단계로 돌려보냄')

// 사본만 바꾸고 원본은 그대로
const before = JSON.stringify(s1)
patchLaterSteps(s1, 1)
eq(JSON.stringify(s1), before, '원본 form은 바뀌지 않음')
eq(patchLaterSteps(s1, 6).work, '', '6단계에서는 아무것도 바꾸지 않음')

eq([clampStep(0), clampStep(1), clampStep(6), clampStep(7), clampStep(Number.NaN)], [1, 1, 6, 6, 1], '단계 번호 범위')
console.log('app postSteps: 6단계 이름·단계별 필수 칸 검사 통과')

// 근무지역 3단계(성/시 → 구/군 → 동·사)와 지도 핀 순수 함수
const prov = 'Thành phố Bắc Ninh'
eq(districtsOf('').length, 0, '성 없으면 구/군 없음')
eq(districtsOf(prov).length > 0, true, '성이 있으면 구/군 목록')
const allWards = wardsFor(prov, '')
eq(allWards.length > 0, true, '구/군 안 고르면 성 전체 동·사')
const d0 = districtsOf(prov)[0]
const some = wardsFor(prov, d0)
eq(some.length > 0 && some.every((w) => allWards.includes(w)), true, '구/군을 고르면 그 구/군의 동·사(성 전체의 부분집합)')
eq(wardsFor(prov, '없는 구').length, allWards.length, '모르는 구/군 이름이면 성 전체로')
eq(wardsFor('', d0).length, 0, '성 없으면 동·사 없음')
eq(cleanPin(null), null, '핀 없음')
eq(cleanPin({ lat: 21.2, lng: 106.07 }), { lat: 21.2, lng: 106.07 }, '베트남 안 좌표 통과')
eq(cleanPin({ lat: NaN, lng: 106 }), null, 'NaN 거절')
eq(cleanPin({ lat: 37.5, lng: 127 }), null, '베트남 밖 좌표 거절')
