// 사진만 있는 글(대표 2026-12-23, Zalo 채용 방 포스터)의 원문 만들기 — 글도 설명도 없고 사진만 있으면 사진 글자가 원문이 된다(intakeEngine withPosterText).
// 수집기는 글자를 못 보고 넘기므로, 수집기가 글에서 읽던 칸 중 사전 검사(마감·연락처)에 필요한 것만 같은 기준으로 여기서 읽는다. 나머지 칸은 기존 AI 판독·저장 전 완성이 채운다.
import { phonesIn } from './jobDetailSections.ts'
import { keepSourceTag, stripSourceTags } from './sourceTag.ts'

type Fields = Record<string, unknown>
const str = (v: unknown) => (v == null ? '' : String(v))

/** 원문 글자가 없는 글인가(수집기가 붙인 출처 표시 "[source:zalo] "만 있는 설명은 빈 글이다). */
export const hasNoText = (job: Fields) => !str(job.source_text).trim() && !stripSourceTags(str(job.description))

// 마감 이름표 — crawler/job_quality.DEADLINE_LABEL·crawl_facebook._DEADLINE_DATE와 같은 식(이름표가 붙은 날짜만 마감)
const DEADLINE = /(?:hạn (?:nộp|chót|cuối|ứng tuyển|nhận)(?: hồ sơ)?|(?:ngày )?hết hạn|(?:nhận|nộp) hồ sơ (?:đến|trước)(?: ngày)?|deadline)[^\n\d]{0,25}(\d{1,2})[/-](\d{1,2})[/-](\d{4})/i
function deadlineIn(text: string): string | null {
  const m = DEADLINE.exec(text)
  if (!m) return null
  const day = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`, d = new Date(`${day}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === day ? day : null
}
// 0으로 가린 번호(…000000)는 번호가 아니다(crawler/job_quality.extract_phones와 같음)
const phones = (line: string) => phonesIn(line).filter((d) => d.length >= 10 && !d.endsWith('000000'))

/** 사진 글자를 원문으로 넣은 사본. _source_from_poster = 원문이 사진 판독에서 왔다는 출처 표시 — 포스터 대조(R7)가 원문을 근거로 치지 않게 한다. */
export function fromPosterText<T extends Fields>(job: T, text: string): T {
  const lines = text.normalize('NFC').split(/\r?\n/)
  const phone = lines.flatMap(phones)[0], zalo = lines.filter((l) => /zalo/i.test(l)).flatMap(phones)[0], deadline = deadlineIn(text.normalize('NFC'))
  return { ...job, source_text: text, description: keepSourceTag(str(job.description), text), _poster_text: text, _source_from_poster: true,
    ...(!str(job.employer_phone).trim() && phone ? { employer_phone: phone } : {}),
    ...(!str(job.contact_zalo).trim() && zalo ? { contact_zalo: zalo } : {}),
    ...(!str(job.application_deadline).trim() && deadline ? { application_deadline: deadline } : {}) }
}
