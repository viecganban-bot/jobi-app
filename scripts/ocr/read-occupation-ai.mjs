// 직업분류 AI 읽기(Lee 2026-12-09 "신규 직업분류는 AI가 직무명과 실제 업무를 읽고 판단한다") — 받는 곳(api/intake — src/lib/intakeEngine.ts)이
// 위치 확인 뒤, 코드가 아직 없는 새 공고에만 부른다. 회사 이름 AI 읽기(read-company-ai.mjs)와 같은 틀: 공용 호출(ai-ask.mjs)·답이 원문 글자 그대로 있어야 인정.
// 키워드 규칙은 쓰지 않는다(AI 판단을 규칙이 바꾸지 않음). 시스템 검증은 둘뿐: ① occupation_master(공식 목록)에 있는 코드 ② 근거 구절이 원문에 실제로 있음
// (DB 공개 게이트 job_occupation_publish_reason과 같은 기준). 업무와 코드의 뜻이 맞는지는 시험·실제 공고 사례로 본다(별도 의미 검증 AI 없음).
// 공식 목록이 1,500건이라 한 번에 못 주므로 두 번 묻는다: ① 2단계 큰 묶음(48개) 고르기(헷갈리면 둘째 후보까지) ② 후보 묶음 안 3~5단계 코드 하나 고르기(공식 업무 설명을 보고).
// 같은 글은 같은 답이 나오게(2026-12-24): 이 모델은 답을 고정하는 설정(temperature)을 받지 않는다. 그래서 ① 여러 직무를 뽑는 글의 대표 직무는 AI가 고르지 않고 글에 가장 먼저 나온 직무로 코드가 정하고
//  ② 묶음 경계가 헷갈리는 일은 이름만이 아니라 공식 업무 설명(descriptions.json)을 견줘 고르게 한다(예: CNC 운전 = 공식 설명상 7223, 이름만 보면 8121로 읽히던 사례 #8277).
// 입력(stdin JSON): {"title","text"}. 출력(stdout JSON): {"code","evidence","title","roles":[{code,role}],"reason","calls","ms","tokens_in","tokens_out"} — code가 ''이면 분류 불가(reason: ai_none | ai_invalid_code | ai_not_in_source).
// 오류(열쇠 없음·HTTP·잘림·JSON 깨짐)면 판정하지 않고 종료 코드 1 → 입구는 '지금 확인 못 함'으로 보류(복구 뒤 다시 판정). 오류를 '분류 불가'로 세지 않는다.
// 실행: node --experimental-strip-types --import ./scripts/ts-extensionless-register.mjs scripts/ocr/read-occupation-ai.mjs < input.json
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { askJSON, READ_MAX_TOKENS } from './ai-ask.mjs'
import { PHOTO_CLASS_PROMPT, checkPhotoClass } from '../../src/lib/photoClass.mjs'

// 목록은 파일 읽기가 아니라 가져오기로 둔다 — 서버 묶음(dist/api-lib, 받는 곳 #1503)에도 같은 목록이 함께 들어가게.
import CODES from '../../data/occupations/34-2020/occupation_codes.json' with { type: 'json' }
import DESCRIPTIONS from '../../data/occupations/34-2020/descriptions.json' with { type: 'json' }
const BY_CODE = new Map(CODES.map((c) => [c.code, c]))
const GROUPS = CODES.filter((c) => c.level === 2)

// 묶음 줄에는 그 안의 4단계 이름을, 코드 줄에는 공식 업무 설명을 함께 보여 준다(공식 문서 글자 그대로 — 우리가 만든 낱말표 없음).
const groupList = GROUPS.map((g) => `${g.code} | ${g.name_vi} — includes: ${CODES.filter((c) => c.level === 4 && c.code.startsWith(g.code)).map((c) => c.name_vi).join('; ')}`).join('\n')
const OFFICIAL = new Map(DESCRIPTIONS.flatMap((d) => (d.heading_codes?.length ? d.heading_codes : [d.code]).map((code) => [code, [...(d.description ?? []), ...(d.main_tasks ?? [])].join(' ')])))
const codeList = (groups) => CODES.filter((c) => c.level >= 3 && [groups].flat().some((g) => c.code.startsWith(g)))
  .map((c) => `${c.code} | ${c.name_vi}${c.level === 4 && OFFICIAL.get(c.code) ? ` — official duties: ${OFFICIAL.get(c.code)}` : ''}`).join('\n')
/** 아래 단계가 하나뿐인 공식 코드는 그 하나까지 내려간다(4단계 509개 중 402개가 그렇다 — 2141과 21410은 같은 일). AI가 4자리로 답하든 5자리로 답하든 같은 코드가 되고, 업무를 더 추정하지 않는다. */
const deepen = (code) => { for (;;) { const kids = CODES.filter((c) => c.parent_code === code); if (kids.length !== 1) return code; code = kids[0].code } }
// 어느 단계까지 정하나(대표 2026-12-24 "세부 코드도 고치기"): 직무 이름만 적힌 글에서 답이 5자리와 '없음' 사이를 오갔다. 업무를 추정해 5자리를 채우지 않는 규정은 그대로다.
const DEPTH_RULE = `- How deep to go: choose the 4-digit code whose name or official duties cover the position or duties the post names. Go to a 5-digit code only when the post's own words tell it apart from the other 5-digit codes under the same 4-digit code. If two or more 4-digit codes stay equally possible, give the 3-digit code they share. Do not assume duties the post does not say.
- The list is already the closest group for this work, so choose the closest code in it. A position name alone, without duties, is enough to choose.`
const POST = (title, text) => `Title: ${title}\n\n${text}`

export const GROUP_PROMPT = (title, text) => `Read the Vietnamese job post below. Decide what work the hired person will actually do (the real duties, not the company or the industry park),
then choose the ONE group of the official Vietnamese occupation list (QĐ 34/2020/QĐ-TTg) that contains that work.
A role the post names for the hired person (the position being hired) tells the work even when the duties are not listed: judge that role as it is done at the workplace the post describes.
The workplace decides the kind of work: serving, selling to or taking payment from customers in a shop, store, restaurant or café is service and sales work (not office or clerical work), even when the role name is also used in offices.
"evidence" must be a short phrase (the named role or a duty) copied exactly, character for character, from the post text.
"title" is the job title of this post: the role being hired as the post names it (a role, not a heading, a place, an address or a company name), copied exactly, character for character, from the post text. Use null if the post never names the role.

Groups:
${groupList}

"other_group" is the second closest group when the same work could also belong to another group of the list (for example two groups that both operate machines); otherwise null.

"hiring" is false only when the post clearly offers no job at all (for example an advertisement for a course, a class, a product, a service or a rental, or a person looking for work); otherwise true.
"roles" lists EVERY distinct position this post hires, one entry per position, from the first to the last — read the whole post and leave none out, even when there are 20 or more: "role" is the position's name copied exactly, character for character, from the post text (a position, not a duty, a heading, a benefit or a pay line), in the order the post names them, and "group" is the group from the list that contains that position's work. Use [] if the post names no position.

Answer only JSON: {"hiring": true or false, "group": "<code from the list>", "other_group": "<code from the list or null>", "evidence": "<exact phrase from the post>", "title": "<exact phrase from the post or null>", "roles": [{"group": "<code from the list>", "role": "<exact phrase from the post>"}]} or {"hiring": true or false, "group": null, "evidence": null, "title": "<exact phrase from the post or null>", "roles": []} if the post names neither the role being hired nor the work done.

Post:
"""
${POST(title, text)}
"""`

const ROLE_RULE = (roles) => `- "roles": for each of these positions named in the post — ${roles.length ? roles.map((r) => JSON.stringify(r)).join(', ') : '(none)'} — give {"role": "<the position exactly as listed>", "code": "<the code from the list for the work of that position as the post describes it, or null>"}. Use [] only if there are none; answer every listed position even when "code" is null.`

/** group: 후보 묶음 하나 또는 여럿. main: 여러 직무를 뽑는 글에서 코드를 정할 대표 직무(글에 가장 먼저 나온 직무). */
export const CODE_PROMPT = (title, text, group, roles = [], main = '') => `Read the Vietnamese job post below. Decide what work the hired person will actually do, then choose the ONE code that fits that work from this official list.
Codes:
${codeList(group)}
Rules:
- Judge by the real duties written in the post, not by a single word. A word like a job title can mean something else; the duties decide.
- Compare the work with the "official duties" of the codes, not only with their names.${main ? `\n- This post hires several positions. "code" and "evidence" are for this position only: ${JSON.stringify(main)}.` : ''}
- "evidence" must be a short phrase (job title or duty) copied exactly, character for character, from the post text. Do not translate or correct it.
- "title" is the job title of this post: the role being hired as the post names it (a role, not a heading, a place or an address), copied exactly, character for character, from the post text. Use null if the post never names the role.
${DEPTH_RULE}
- "code" and "evidence" are null only when the post names neither a position nor any duty.
${ROLE_RULE(roles)}
${PHOTO_CLASS_PROMPT}
Answer only JSON: {"code": "<code from the list>", "evidence": "<exact phrase from the post>", "title": "<exact phrase from the post>", "roles": [{"role": "<position>", "code": "<code or null>"}], "env": "<env or null>", "product": "<product or null>", "class_evidence": "<exact phrase or null>"}

Post:
"""
${POST(title, text)}
"""`

/** 다른 큰 묶음에 속한 직무들(첫 읽기가 고른 묶음 밖)의 세부 코드만 묻는다 — 한 글이 여러 묶음의 직무를 뽑을 때만, 묶음마다 한 번(최대 ROLE_GROUPS_MAX). */
export const ROLE_CODE_PROMPT = (title, text, group, roles) => `Read the Vietnamese job post below. For each listed position, choose the code from this official list that fits the work of that position as the post describes it.
Codes:
${codeList(group)}
Rules:
- Judge by the real duties written in the post, not by a single word.
${DEPTH_RULE}
${ROLE_RULE(roles)}
Answer only JSON: {"roles": [{"role": "<position>", "code": "<code or null>"}]}

Post:
"""
${POST(title, text)}
"""`

export const PHOTO_CLASS_ONLY_PROMPT = (title, text) => `Read the Vietnamese job post below.
${PHOTO_CLASS_PROMPT}
Answer only JSON: {"env": "<env or null>", "product": "<product or null>", "class_evidence": "<exact phrase or null>"}

Post:
"""
${POST(title, text)}
"""`

const fold = (s) => String(s ?? '').normalize('NFC').trim().toLowerCase()
export const ROLES_MAX = 8          // 한 글에서 받는 직무 수 — AI에게 줄여 달라고 하지 않고, 다 적은 답을 글 순서로 앞에서부터 자른다(직무 25개 글에서 AI가 매번 다른 8개를 골라 대표 직무가 바뀌던 ADTEK 사례)
export const ROLE_GROUPS_MAX = 3    // 첫 읽기 묶음 밖의 묶음에 대해 더 묻는 횟수 상한(묶음당 한 번)

/** 이 판독기의 판(지시문 전체에서 계산) — 지시문이 바뀌면 저절로 바뀐다. 저장 전(받는 곳 보류 줄)·저장 뒤(occupation-fill 공유)에서
 *  이미 읽은 코드를 다시 쓸 때 같은 판으로 읽은 것만 쓴다(2026-12-16: 예전 지시문이 고른 코드가 다시 확인·같은 글 공고로 그대로 퍼지지 않게, ATINO 계산원 사례). */
export const OCCUPATION_READ_VERSION = createHash('sha256').update(GROUP_PROMPT('', '') + CODE_PROMPT('', '', '51', [], '-') + ROLE_CODE_PROMPT('', '', '51', []) + PHOTO_CLASS_ONLY_PROMPT('', '')).digest('hex').slice(0, 12)

/** AI 두 번 → 공식 목록·원문 대조. ask는 시험에서 바꿔 넣는다. 오류는 그대로 던진다(판정하지 않음). 답 길이는 공용 한도의 2배 — 설명을 견주며 생각하는 글자도 한도에 들어가 답이 잘리지 않게. */
export async function readOccupationByAi({ title, text }, ask = (p, o) => askJSON(p, { strict: true, ...o })) {
  const src = String(text ?? '').slice(0, 20000)
  const head = String(title ?? '').slice(0, 300)
  const stat = { calls: 0, tokens_in: 0, tokens_out: 0 }
  const call = async (prompt) => {
    stat.calls++
    return ask(prompt, { maxTokens: READ_MAX_TOKENS * 2, onUsage: (u) => { stat.tokens_in += u.input_tokens || 0; stat.tokens_out += u.output_tokens || 0 } })   // 한도는 부르는 쪽(받는 곳 등)이 바꿔 넣은 ask에도 같게
  }
  let photo_class
  const exact = src.normalize('NFC')
  const cut = (phrase) => { const at = fold(exact).indexOf(fold(phrase)); return exact.slice(at, at + phrase.normalize('NFC').length) }
  const inSource = (phrase) => !!phrase && fold(src).includes(fold(phrase))
  // 제목(모집 직무 이름)은 세부 코드 판독 성공 여부와 따로 본다(2026-12-16 Trung Nguyên — 세부 코드를 못 고르면 제목도 버려 수집기 첫 줄(주소)이 제목이 됐다).
  //  원문에 글자 그대로 있는 답만, 추가 호출 없이 같은 두 번의 읽기에서 받는다(세부 코드 읽기의 답이 먼저, 없으면 큰 묶음 읽기의 답).
  const named = (t) => { const v = typeof t === 'string' ? t.trim() : ''; return v.length >= 4 && v.length <= 120 && inSource(v) ? cut(v) : '' }
  let named_title = ''
  const none = (reason) => ({ code: '', evidence: '', title: named_title, reason, ...(photo_class ? { photo_class } : {}), ...stat })
  const ga = await call(GROUP_PROMPT(head, src))
  // 채용 글이 아님(대표 2026-12-17 ③ — 학원·상품·서비스 광고 등): 같은 읽기가 답한다(추가 호출 없음). 받는 곳이 수집하지 않는다(not_job_posting).
  if (ga?.hiring === false) return { code: '', evidence: '', title: '', reason: 'ai_not_hiring', not_hiring: true, ...stat }
  named_title = named(ga?.title)
  let g = ga?.group
  if (g === null || g === undefined) return none('ai_none')
  if (typeof g !== 'string') throw new Error('bad_answer')
  if (!GROUPS.some((x) => x.code === g)) return none('ai_invalid_code')
  // 모집 직무 목록(대표 2026-12-18 「최신 공고 우선 중복 판정」): 같은 첫 읽기가 직무마다 이름(원문 글자 그대로)과 큰 묶음을 답한다.
  //  세부 코드는 그 묶음의 코드 읽기가 같이 고른다(첫 읽기 묶음은 추가 호출 없음, 다른 묶음만 묶음당 한 번). 중복 판정이 세부 코드와 직무 이름을 함께 비교한다.
  const asked = []
  for (const r of Array.isArray(ga?.roles) ? ga.roles : []) {
    const role = typeof r?.role === 'string' ? r.role.trim() : ''
    if (role.length < 2 || role.length > 120 || !inSource(role) || !GROUPS.some((x) => x.code === r?.group)) continue
    if (asked.some((x) => fold(x.role) === fold(role))) continue
    asked.push({ group: r.group, role: cut(role) })
  }
  // 대표 직무: 둘 이상을 뽑으면 글(제목 → 본문)에 가장 먼저 나온 직무. AI가 직무를 어떤 순서로 답하든 같은 직무가 된다.
  const place = (role) => { const at = fold(head).indexOf(fold(role)); return at >= 0 ? at : head.length + fold(src).indexOf(fold(role)) }
  const everyRole = asked.map((x) => fold(x.role))
  asked.sort((a, b) => place(a.role) - place(b.role)).splice(ROLES_MAX)
  const main = asked.length > 1 ? asked[0] : null
  const other = ga.other_group !== g && GROUPS.some((x) => x.code === ga.other_group) ? ga.other_group : null
  const near = [main?.group ?? g, ...(main && main.group !== g ? [] : [other])].filter(Boolean)   // 둘째 후보는 첫 묶음과 견줄 때만 뜻이 있다
  if (main) g = main.group
  const roles = []
  const takeRoles = (answer, groups, wanted) => {
    for (const x of Array.isArray(answer?.roles) ? answer.roles : []) {
      const want = wanted.find((w) => fold(w) === fold(x?.role))
      const code = typeof x?.code === 'string' ? x.code.trim() : ''
      if (!want || !BY_CODE.has(code) || !groups.some((x) => code.startsWith(x)) || BY_CODE.get(code).level < 3) continue
      if (!roles.some((y) => y.code === deepen(code) && fold(y.role) === fold(want))) roles.push({ code: deepen(code), role: want })
    }
  }
  const inGroup = (...gr) => asked.filter((x) => gr.includes(x.group)).map((x) => x.role)
  const a = await call(CODE_PROMPT(head, src, near, inGroup(...near), main?.role))
  takeRoles(a, near, inGroup(...near))
  for (const gr of [...new Set(asked.map((x) => x.group))].filter((x) => !near.includes(x)).slice(0, ROLE_GROUPS_MAX)) {
    // 다른 묶음 직무의 세부 코드 — 못 받으면 그 직무만 빠진다(직업코드·공개 판정은 그대로, 중복 판정은 빠진 직무를 겹친다고 보지 않음)
    try { takeRoles(await call(ROLE_CODE_PROMPT(head, src, gr, inGroup(gr))), [gr], inGroup(gr)) } catch { /* 직무 목록만 덜 채운다 */ }
  }
  named_title = named(a?.title) || named_title
  // 제목도 직무 하나를 고른 답이면 대표 직무로 맞춘다(여러 직무를 묶는 제목은 그대로)
  if (main && everyRole.includes(fold(named_title))) named_title = named(main.role) || named_title
  // 대표 직무의 코드를 비우고 직무 목록에는 적었으면 같은 답의 그 코드를 쓴다(근거 = 원문의 직무 이름)
  const mine = main && (a?.code === null || a?.code === undefined) ? roles.find((x) => fold(x.role) === fold(main.role)) : null
  const code = mine?.code ?? a?.code, evidence = mine?.role ?? a?.evidence
  photo_class = checkPhotoClass(a, src)                                        // 같은 호출에서 근무환경·생산 제품도 받는다(추가 호출 없음) — 근거가 원문에 없으면 미확인
  if (code === null || code === undefined) {
    // 세부 코드를 못 골랐어도 AI가 고른 큰 묶음(2단계 공식 코드)과 그 근거가 원문에 있으면 그 단계까지 쓴다(2026-12-14 수집 3단계 —
    //  '원문 근거로 확인 가능한 단계까지의 공식 코드', Lee 2026-10-17·10-18). 근거가 없으면 예전처럼 분류 불가.
    const gev = main ? main.role : typeof ga?.evidence === 'string' ? ga.evidence.trim() : ''
    return inSource(gev) ? { code: deepen(g), evidence: cut(gev), title: named_title, reason: 'ok_group', photo_class, roles, ...stat } : none('ai_none')
  }
  if (typeof code !== 'string' || (evidence !== null && evidence !== undefined && typeof evidence !== 'string')) throw new Error('bad_answer')
  if (!BY_CODE.has(code)) return none('ai_invalid_code')                       // ① 공식 목록(occupation_master)에 있는 코드
  const ev = String(evidence ?? '').trim()
  if (!inSource(ev)) return none('ai_not_in_source')    // ② 근거 구절이 원문에 실제로 있음(DB 게이트와 같은 기준)
  // 제목(2026-12-14 수집 2단계): 같은 읽기가 모집 직무 이름을 원문 글자 그대로 답하면 함께 돌려준다(추가 호출 없음). 원문에 없거나 이상한 답은 버린다 — 제목은 선택 항목.
  return { code: deepen(code), evidence: cut(ev), title: named_title, reason: 'ok', photo_class, roles, ...stat } // 근거·제목·직무 이름은 원문 글자 그대로 잘라 낸다
}

/** 사진 분류만 AI 한 번(직업코드는 이미 있는 공고 — 기존 공고 채우기·코드가 먼저 들어온 등록 경로). 오류는 던진다(분류하지 않음). */
export async function readPhotoClassByAi({ title, text }, ask = (p, o) => askJSON(p, { maxTokens: READ_MAX_TOKENS, strict: true, ...o })) {
  const src = String(text ?? '').slice(0, 20000)
  const stat = { calls: 1, tokens_in: 0, tokens_out: 0 }
  const a = await ask(PHOTO_CLASS_ONLY_PROMPT(String(title ?? '').slice(0, 300), src), { onUsage: (u) => { stat.tokens_in += u.input_tokens || 0; stat.tokens_out += u.output_tokens || 0 } })
  if (!a || typeof a !== 'object') throw new Error('bad_answer')
  return { photo_class: checkPhotoClass(a, src), ...stat }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const input = JSON.parse(readFileSync(0, 'utf8'))
    const t0 = Date.now()
    const out = await readOccupationByAi(input)
    process.stdout.write(JSON.stringify({ ...out, ms: Date.now() - t0 }))
  } catch (e) {
    // 원문·열쇠는 출력하지 않는다. 오류 종류만.
    console.error('occupation_ai_unavailable', String(e?.message ?? '').slice(0, 80))
    process.exit(1)
  }
}
