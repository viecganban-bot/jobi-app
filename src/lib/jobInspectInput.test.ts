import { inspectInput } from './jobInspectInput.ts'
function assert(ok: boolean, name: string) { if (!ok) throw new Error(name) }
// 공고 줄 → 검사표 입력(inspectInput): 정기 검사표(job-inspect)와 받는 곳(저장 즉시 공개, #1503 5-1)이 같은 식을 쓴다.
{
  const input = inspectInput({ id: '12', title: 'T', company: 'C', hours: '8h - 17h', work_days: 'T2 - T7', work_period: 'Toàn thời gian', employment_type: '', location: 'Lô A1, Bắc Ninh', addresses: ['Lô A1'],
    employer_phone: '0912345678', contact_zalo: null, image_count: 2, ocr_status: 'ok', pin: 'exact', unclassified: ['x'], still_missing: [], shuttle_bus: true })
  assert(input.id === 12 && input.postingFields!.employment_type === 'Toàn thời gian' && input.postingFields!.reviewOnly === true, '고용형태는 employment_type이 없으면 work_period, 누락은 경고만')
  assert(JSON.stringify(input.addresses) === JSON.stringify(['Lô A1, Bắc Ninh', 'Lô A1']) && JSON.stringify(input.phones) === JSON.stringify(['0912345678', null]), '주소 = 공고 지역 + 근무지 줄, 연락처 = 전화·Zalo')
  assert(JSON.stringify(input.valueGroups) === JSON.stringify([['8h - 17h', 'T2 - T7']]) && JSON.stringify(input.unclassified_lines) === JSON.stringify(['x']) && input.shuttle_bus === true, '근무시간·근무일 한 묶음, 미분류 줄·복리후생 칸 그대로')
  assert(!('screen' in input) && !('photo' in input), '화면 대조·사진 출처는 부르는 쪽이 따로 넣는다(받는 곳은 넣지 않음)')
  assert(JSON.stringify(inspectInput({ id: 1 }).addresses) === JSON.stringify([undefined]), '근무지 줄이 없어도 던지지 않음')
  console.log('jobInspectInput.test.ts: 검사표 입력(inspectInput) 통과')
}
