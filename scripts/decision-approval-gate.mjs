// 결정 0003 강제 보강(Lee 2026-10-28, 방법 A): 결정 문서(docs/decisions/)나 .github/CODEOWNERS를 바꾼 PR은
// 현재 head 커밋에 대한 Lee 계정(KHOAILANG0926) 승인이 있어야 봇이 병합한다. 다른 PR은 영향 없음.
// master 보호 설정이 승인 수 0이라 코드 소유자 승인이 실제로 막지 못한 문제(2026-10-28 #295)의 보완이다.
// 승인 근거: 현재 head SHA에 대한 Lee 계정의 APPROVED 리뷰만(S3-2: 댓글 승인 폐지). 다른 SHA에 대한 승인은 무효(새 커밋이 오면 다시 승인).
// PR 작성자는 작업 계정(viecganban-bot)이라 Lee가 리뷰할 수 있다. Lee 계정이 만든 예전 PR은 Lee가 자기 승인을 못 하므로 보류된다(닫힌 실패).
import { OWNER_PATHS, DECISION_DIR, matchesOwnerPath } from './ci/protected-paths.mjs'
import { isExceptionLine, exceptionCodeFile, isNameExceptionLine, engineBypassHits, engineOwnersFromDisk, movedEngineNames } from './ci/policy-registry.mjs'
import { readFileSync as readFileSyncNode } from 'node:fs'
import { sqlScope } from './ops/run-sql-plan.mjs'
export const OWNER = 'KHOAILANG0926'
export const PROTECTED = (path) => path.startsWith('docs/decisions/') || path === '.github/CODEOWNERS'
// R2 자동 병합 통제 강화(Lee 2026-11-13 승인): 승인 대상은 파일 내용으로 자동 감지한다 — 라벨·Claude 답글·작성자 말이 아니라 실제 변경 파일이 기준이라 라벨을 빼거나 답글을 달아도 우회되지 않는다.
//  ① 결정 문서·CODEOWNERS(기존, 결정 0003)
//  ② 승인된 PC 화면 틀(기존 잠금 scripts/test-desktop-baseline.mjs의 파일 목록 — 목록을 따로 만들지 않고 그 파일에서 읽음, CLAUDE.md '승인된 공고 틀 보존'):
//     (예전에는 댓글 승인도 인정 — S3-2에서 폐지, 아래)
//  ③ `needs-lee` 라벨이 붙은 PR(이슈 라벨 정의: Lee 결정 대기): 같은 승인이 현재 head에 있어야 병합
// 한계: 이 저장소의 자동화·세션은 Lee 계정 열쇠를 쓰므로 승인 댓글을 사람이 달았는지 AI가 달았는지는 GitHub 기록으로 구분되지 않는다(계정 분리는 별도 승인 사항).
export const NEEDS_LEE_LABEL = 'needs-lee'
// S3-2(#808, Lee 2026-11-14 결정 6①): 승인은 현재 head 커밋에 대한 Lee 계정의 GitHub 승인 리뷰(Approve)만 인정한다.
// 예전 `LEE-APPROVE <sha>`·`LEE-DEMO-APPLY <sha>` 댓글은 AI가 Lee 계정 열쇠로 달 수 있어(S1 F11) 폐지 — AI가 Lee 승인을 대신 기록하지 않는다.
// ④ 검사·보호 장치 변경(검사 약화 가능): 워크플로·검사/판정 스크립트·검토 기준을 바꾸는 PR도 Lee 승인 대상(#807 '검사 약화는 대표님 결정').
// 검사 장치 파일 = Lee 승인 대상 경로 단일 목록(scripts/ci/protected-paths.mjs)에서 결정 문서 폴더(PROTECTED가 따로 봄)를 뺀 것 — 목록을 여기에 따로 적지 않는다(CODEOWNERS·승인 범위 검사와 항상 같음).
// ⑩ STRICT 보안 경로(CLAUDE.md '작업 등급' STRICT: 인증·RLS·권한·결제·계정·저장소·Edge 함수·배포) — 이 목록이 단일 정의다(check-repository-policy가 이걸 가져다 씀).
//    바뀐 줄 내용 검사(⑦)는 `if (user.isAdmin || true)`·`canPay = true`처럼 신호어 없는 인증 우회·결제 권한 변경을 놓칠 수 있어, 이 경로는 내용과 상관없이 대표 승인 대상이다.
//    정책 검사(checks)는 이 경로라는 이유만으로 실패시키지 않는다(S1, Lee 2026-11-20) — 승인 여부는 여기서만 판정한다.
export const STRICT_PATHS = [
  /^supabase\/functions\//,
  /^src\/.*(?:auth|Auth|rls|RLS)/, /^\.github\/workflows\/deploy/,
  /^src\/lib\/(?:account|storage|payment)/i,
]
const STATUS_WORKFLOW_PATH = /^\.github\/workflows\/status-[^/]*\.ya?ml$/
export const GATE_CODE = (path) => matchesOwnerPath(path, OWNER_PATHS.filter((p) => p !== DECISION_DIR))
// ⑤ 의존성·검증 약화(S4, Lee 2026-11-15 "package.json 전체를 고위험으로 지정하지 말 것"): package.json을 바꿨다고 다 승인 대상이 아니다.
//    승인 대상 = 새 의존성 / 설치 스크립트(직접·의존성 lockfile hasInstallScript) / 패키지 출처 변경(registry 밖 주소·git·file·npm 별칭·.npmrc·overrides)
//               / 검증 약화(test·build·typecheck 등 scripts 변경, 시험 파일 삭제·이름 바꿈, 시험 실행기·tsconfig 변경).
//    기존 의존성의 일반 업데이트(같은 이름, registry 버전 범위·lockfile 버전만 바뀜)는 자동 검증(필수 검사)으로 진행한다.
//    package.json·lockfile 내용을 받지 못하면 판단할 수 없으므로 승인 대상으로 본다(닫힌 실패).
const DEP_SECTIONS = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'preprepare', 'postprepare', 'prepack', 'postpack']
const SAFE_SCRIPTS = ['dev', 'preview', 'start']  // 개발 서버만 — 검사·빌드에 쓰이지 않음
const REGISTRY = 'https://registry.npmjs.org/'
// registry 버전 범위만 '일반'(^1.2.3 ~1.2 >=1 <2 1.x * 1.2.3-beta.1 …). git·github 줄임(user/repo)·URL·file:·link:·npm: 별칭·
// 'latest' 같은 태그(가리키는 버전을 바꿀 수 있음)는 출처·버전 방식 변경으로 본다(검토 지적 6).
const plainRange = (spec) => typeof spec === 'string' && /^\s*[\^~<>=]*\s*(\d+|[xX*])(\.(\d+|[xX*])){0,2}(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?(\s*(\|\||-|\s)\s*[\^~<>=]*\s*(\d+|[xX*])(\.(\d+|[xX*])){0,2}(-[0-9A-Za-z.-]+)?)*\s*$|^\s*[*xX]\s*$/.test(spec)
// 루트 밖 의존성 목록·설치 설정(하위 폴더 package.json·lockfile·.npmrc, yarn/pnpm lock)은 드물고 판정이 어려워 바뀌면 승인 대상(검토 지적 6).
const OTHER_MANIFEST = (path) => /(^|\/)(package(-lock)?\.json|\.npmrc|\.yarnrc(\.yml)?|yarn\.lock|pnpm-lock\.yaml|npm-shrinkwrap\.json|pyproject\.toml|poetry\.lock|Pipfile(\.lock)?|bunfig\.toml|bun\.lockb?)$/.test(path)
  && path !== 'package.json' && path !== 'package-lock.json'
// Python 의존성(VPS 수집기 등 비밀값 있는 곳에서 설치됨): 새 이름·버전 고정 해제·패키지 출처 지정 줄만 승인 대상, 같은 이름 버전 변경은 자동.
const PY_REQ = (path) => /(^|\/)requirements[^/]*\.txt$/.test(path)
const pyName = (line) => (line.match(/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/)?.[1] ?? '').toLowerCase().replace(/[-_.]+/g, '-')
export function pythonReqRisks(f) {
  if (typeof f.patch !== 'string') return [`${f.filename}: 변경 내용을 받지 못함(판단 불가)`]
  const lines = f.patch.split('\n')
  const added = lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1).split('#')[0].trim()).filter(Boolean)
  const removed = new Set(lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).map((l) => pyName(l.slice(1))).filter(Boolean))
  const out = []
  for (const l of added) {
    if (/^(-|--)|:\/\/|@|git\+|\.whl\b|\.tar\.gz\b|^\.|^\//.test(l)) out.push(`${f.filename}: 패키지 출처·설치 방식 줄: ${l.slice(0, 80)}`)
    else if (!removed.has(pyName(l))) out.push(`${f.filename}: 새 의존성: ${pyName(l)}`)
    else if (!/[=<>~!]=?/.test(l)) out.push(`${f.filename}: 버전 고정 해제: ${pyName(l)}`)
  }
  return out
}
export const VERIFY_CONFIG = (path) => /^tsconfig[^/]*\.json$/.test(path) || /^scripts\/(?:run-tests|ts-extensionless-[^/]+)\.mjs$/.test(path)
  || /^\.npmrc$|^\.yarnrc(\.yml)?$/.test(path)
const isTestFile = (path) => /(^|\/)[^/]+\.test\.[cm]?[jt]sx?$|(^|\/)tests?\//.test(path)
const deps = (pkg) => Object.fromEntries(DEP_SECTIONS.flatMap((s) => Object.entries(pkg?.[s] ?? {})))
const lockPackages = (lock) => lock?.packages ?? {}

export function dependencyRisks({ files, basePkg, headPkg, baseLock, headLock }) {
  const out = []
  const list = files.map((f) => (typeof f === 'string' ? { filename: f, status: 'modified' } : f))
  const names = list.map((f) => f.filename)
  for (const f of list) {
    if (isTestFile(f.filename) && (f.status === 'removed' || f.status === 'renamed')) out.push(`시험 파일 ${f.status === 'removed' ? '삭제' : '이름 바꿈'}: ${f.filename}`)
    if (f.status === 'renamed' && f.previous_filename && isTestFile(f.previous_filename) && !isTestFile(f.filename)) out.push(`시험 파일이 시험 밖으로: ${f.previous_filename}`)
    if (VERIFY_CONFIG(f.filename)) out.push(`검증·설치 설정 변경: ${f.filename}`)
    if (OTHER_MANIFEST(f.filename) || (f.previous_filename && OTHER_MANIFEST(f.previous_filename))) out.push(`루트 밖 의존성·설치 설정 변경: ${f.filename}`)
    if (PY_REQ(f.filename)) out.push(...pythonReqRisks(f))
  }
  const pkgChanged = names.includes('package.json'), lockChanged = names.includes('package-lock.json')
  if (!pkgChanged && !lockChanged) return out
  if (!basePkg || !headPkg || (lockChanged && (!baseLock || !headLock))) return [...out, '의존성 파일 내용을 확인하지 못함(판단 불가)']
  const b = deps(basePkg), h = deps(headPkg)
  for (const [name, spec] of Object.entries(h)) {
    if (!(name in b)) out.push(`새 의존성: ${name}@${spec}`)
    else if (!plainRange(spec) && spec !== b[name]) out.push(`패키지 출처 변경: ${name} → ${spec}`)
  }
  for (const s of DEP_SECTIONS) for (const [name, spec] of Object.entries(headPkg[s] ?? {})) {
    if (name in b && !(name in (basePkg[s] ?? {}))) out.push(`의존성 구분 이동: ${name} → ${s}`)
  }
  const bs = basePkg.scripts ?? {}, hs = headPkg.scripts ?? {}
  for (const k of new Set([...Object.keys(bs), ...Object.keys(hs)])) {
    if (bs[k] === hs[k]) continue
    if (INSTALL_SCRIPTS.includes(k)) out.push(`설치 스크립트 변경: ${k}`)
    else if (!SAFE_SCRIPTS.includes(k)) out.push(`검사·빌드 명령 변경: scripts.${k}`)
  }
  for (const k of ['overrides', 'resolutions', 'workspaces', 'bundleDependencies', 'bundledDependencies', 'publishConfig', 'packageManager']) {
    if (JSON.stringify(basePkg[k] ?? null) !== JSON.stringify(headPkg[k] ?? null)) out.push(`패키지 출처·설치 방식 변경: ${k}`)
  }
  const bl = lockPackages(baseLock), hl = lockPackages(headLock)
  for (const [path, p] of Object.entries(hl)) {
    if (!path) continue
    const old = bl[path]
    if (p.hasInstallScript && !old?.hasInstallScript) out.push(`설치 스크립트가 있는 의존성: ${path.replace(/^node_modules\//, '')}`)
    if (p.resolved && !p.resolved.startsWith(REGISTRY) && p.resolved !== old?.resolved) out.push(`registry 밖에서 받는 의존성: ${path.replace(/^node_modules\//, '')} (${p.resolved.split('/')[2] ?? p.resolved})`)
    if (p.link && !old?.link) out.push(`로컬 연결 의존성: ${path}`)
    // 검토 2차 지적 7: 바뀌었거나 새로 생긴 항목은 registry 주소·정확한 버전이 있어야 한다(주소를 지우고 버전 칸에 git 주소를 넣는 우회 차단).
    if (JSON.stringify(p) !== JSON.stringify(old) && !p.link && !p.inBundle && !p.bundled) {
      if (!p.resolved || !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?$/.test(String(p.version ?? ''))) out.push(`lockfile 항목에 registry 주소·정확한 버전 없음: ${path.replace(/^node_modules\//, '')}`)
    }
    // 검토 지적 6: registry 주소여도 '다른 패키지 tarball'을 가리키게 바꿀 수 있다 → 주소의 패키지 이름·버전이 설치 경로·version과 같아야 한다.
    if (p.resolved?.startsWith(REGISTRY) && p.resolved !== old?.resolved) {
      const name = path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length)
      const want = `${REGISTRY}${name}/-/${name.split('/').pop()}-${p.version}.tgz`
      if (p.resolved !== want) out.push(`lockfile 받는 파일이 이름·버전과 다름: ${name} (${p.resolved.slice(REGISTRY.length, REGISTRY.length + 80)})`)
    }
  }
  return [...new Set(out)]
}

export function approvedFramePaths(baselineSource) {
  return [...String(baselineSource ?? '').matchAll(/"path":\s*"([^"]+)"/g)].map((m) => m[1])
}
export const frameApproved = (path, framePaths) => framePaths.includes(path)
// ⑫ 앱 화면 디자인(대표 2026-11-29): 앱 화면(`src/app/**`의 .tsx·.css)을 바꾼 PR은 대표가 실제 Preview 화면을 직접 확인하고 현재 커밋에 Approve해야 병합된다 — 자동 검사 통과만으로 시안 일치를 인정하지 않는다(CLAUDE.md 「앱 디자인 변경과 완료 판정」).
//    기존 판정 경로(같은 Approve 리뷰·같은 댓글·같은 봇 병합 보류)를 그대로 쓴다. 시험 파일·데이터/훅(.ts)은 화면 모양이 아니라 대상이 아니다.
// 통제 구조 C(대표 2026-12-06 "검사기 자체의 약화 방지"): 필수 화면 검사(app-screen-check.yml)가 실행하는 기존 검사기 스크립트의 기준을 바꾸는 PR은 대표 승인.
//  - 목록은 따로 적지 않고 신뢰 사본(기준 브랜치)의 app-screen-check.yml에서 읽는다(보호 경로 목록을 늘리지 않음). 검사 장치 경로(⑥ GATE_CODE)·실행 보조(VERIFY_CONFIG)는 이미 따로 본다.
//  - 기준 변경 = 기존 줄을 지우거나 바꿈 · 건너뛰기 줄(continue·.skip(·if (…) return·process.exit(0)) 추가 · 검사기 삭제·이름 바꿈. 새 검사기 추가·기존 검사기에 확인 줄만 더하기(강화)는 자동.
//  - 같은 PR 안의 자기 검증은 app-screen-check.yml이 바뀐 기존 검사기를 기준(BASE) 사본으로 돌려 막고, 이 판정은 약화한 검사기를 병합해 다음 PR부터 쓰는 길을 막는다.
export const skipLines = (patch = '') => String(patch).split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++') && !/^\+\s*(?:\/\/|\*|\/\*|#)/.test(l)
  && /\bcontinue\b|\.skip\s*\(|process\.exit\(\s*0\s*\)|\bif\s*\(.*\)\s*return\b/.test(l))
const changedOldLines = (patch = '') => String(patch).split('\n').filter((l) => l.startsWith('-') && !l.startsWith('---') && !/^-\s*$/.test(l) && !/^-\s*(?:\/\/|\*|\/\*)/.test(l) && !/^-\s*(?:import|from)\b/.test(l))
export function requiredCheckerPaths(workflowText) {
  return [...new Set([...String(workflowText ?? '').matchAll(/\b(scripts\/[A-Za-z0-9_./-]+\.mjs)\b/g)].map((m) => m[1]))].filter((f) => !GATE_CODE(f) && !VERIFY_CONFIG(f))
}
let diskCheckers
const checkersFromDisk = () => {
  if (diskCheckers === undefined) { try { diskCheckers = requiredCheckerPaths(readFileSyncNode(new URL('../.github/workflows/app-screen-check.yml', import.meta.url), 'utf8')) } catch { diskCheckers = null } }
  return diskCheckers
}
// 통제 구조 C 보완(대표 2026-12-07 "줄을 삭제하지 않고 우회 조건을 추가하여 검사 기준을 약화하는 경우"): 기존 줄을 그대로 두고 줄만 더해 기존 검사를 비켜 가는 모양.
//  ① 기존 검사 줄을 새 조건·반복·try 블록으로 감쌈(추가한 여는 줄과 닫는 줄 사이에 기존 줄이 있음)
//  ② 건너뛰기(continue·break·return·.skip(·if(…)return)를 넣었는데 같은 블록 안에서 그 뒤에 기존 줄이 이어짐(새로 만든 함수·블록 안의 return은 아님)
//  ③ 실패 목록 비우기(failures·errors·problems·issues·missing·lost = []·.length = 0·splice·pop·shift — 새 선언 const x = [] 제외)·같은 실패 목록을 filter로 다시 담기
//  ④ 실패를 성공으로 끝내기(process.exit(0)·process.exitCode = 0)
//  정상 강화(새 확인 줄·새 블록·새 함수가 모두 추가 줄로만 이루어짐)는 해당 없음. 정답 시험(B)의 skipLines는 그대로 둔다.
const braceDelta = (line) => (line.match(/[{(\[]/g)?.length ?? 0) - (line.match(/[})\]]/g)?.length ?? 0)
const isCloserOnly = (code) => /^[\s})\];,]*$/.test(code)
const RESULT_LIST = '(?:failures|errors|problems|issues|missing|lost|fails|bad)'
const SKIP_STMT = /\bcontinue\b|\bbreak\b|\.skip\s*\(|\bif\s*\(.*\)\s*return\b|^\s*return\b\s*;?\s*$/
export function checkerBypass(patch = '') {
  const reasons = []
  for (const hunk of String(patch).split(/\n(?=@@ )/)) {
    const lines = hunk.split('\n').filter((l) => !/^@@ /.test(l) && !/^(?:\+\+\+|---) /.test(l))
    lines.forEach((l, i) => {
      if (!l.startsWith('+')) return
      const code = l.slice(1)
      if (/^\s*(?:\/\/|\*|\/\*)/.test(code)) return
      if (/process\.exit\(\s*0\s*\)|process\.exitCode\s*=\s*0\b/.test(code)) reasons.push(`성공으로 끝내기: ${code.trim()}`)
      const declares = /\b(?:const|let|var)\b/.test(code)   // 새 목록 선언(const failures = [])은 비우기가 아님
      if (!declares && new RegExp(`\\b${RESULT_LIST}\\s*(?:=\\s*\\[\\s*\\]|\\.length\\s*=\\s*0|\\.(?:splice|pop|shift)\\s*\\()`).test(code)) reasons.push(`실패 목록 비우기: ${code.trim()}`)
      const re = code.match(new RegExp(`^\\s*(${RESULT_LIST})\\s*=\\s*(${RESULT_LIST})\\s*\\.filter\\s*\\(`))
      if (re && re[1] === re[2]) reasons.push(`같은 실패 목록을 filter로 다시 담기: ${code.trim()}`)
      const opens = /\{\s*$/.test(code) && braceDelta(code) > 0
      const skips = SKIP_STMT.test(code)
      if (!opens && !skips) return
      // 이 줄 뒤를 따라가며, 같은 블록이 닫히기 전에 기존 줄(문맥 줄)이 나오는지 본다.
      let depth = opens ? braceDelta(code) : 0
      for (let k = i + 1; k < lines.length; k++) {
        const n = lines[k]
        if (n.startsWith('-')) continue
        const body = n.slice(1)
        if (n.startsWith('+')) { depth += braceDelta(body); if (depth < 0 || (opens && depth <= 0)) break; continue }
        if (!body.trim()) continue
        if (isCloserOnly(body)) { depth += braceDelta(body); if (depth < 0) break; continue }
        reasons.push(opens ? `기존 줄을 새 조건·블록으로 감쌈: ${code.trim()}` : `건너뛰기 뒤에 기존 줄이 이어짐: ${code.trim()}`)
        break
      }
    })
  }
  return reasons
}
export function checkerWeakening(files, checkerPaths) {
  const out = []
  for (const f of files) {
    if (typeof f === 'string') continue
    const names = [f.filename, f.previous_filename].filter(Boolean)
    if (!names.some((n) => checkerPaths.includes(n))) continue
    if (f.status === 'removed' || f.status === 'renamed') { out.push(f.previous_filename ?? f.filename); continue }
    if (typeof f.patch !== 'string' || changedOldLines(f.patch).length || checkerBypass(f.patch).length) out.push(f.filename)
  }
  return out
}
// ⑭ 판정 정책 데이터(대표 2026-12-10 "실제 판정 정책 변경은 승인 없이 병합 차단", 같은 날 정정 "새 낱말·조건을 더해도 추출·제외·등록 기준이 달라지면 승인"):
//    공고 기준 값의 단일 원천(job-criteria.json)·정책 판정 규칙(job-posting-rules.json)의 값 줄은 더하기·바꾸기·지우기 모두 기준 변경 → 대표 승인.
//    자동은 설명 글("note") 줄만 바뀐 경우뿐. 파일 삭제/이름 바꿈·내용 미확인은 판정할 수 없으므로 대표 승인(자동 승인하지 않음).
//    판정 코드의 정책 변경은 기존 장치가 막는다: 판정 코드(guarded)는 회귀 시험 변경 없이 못 고치고, 정답 시험의 변경 전 사본이 새 코드에서 실패하면
//    규정 근거 없이는 checks가 막는다(check-repository-policy, 통제 구조 보완 ②). AI 지시문(프롬프트)은 판정 정책 데이터가 아니다 — 일반 수정.
export const POLICY_DATA = ['policy/job-criteria.json', 'policy/job-posting-rules.json']
const POLICY_NOTE_LINE = /^\s*"note"\s*:\s*".*",?\s*$/
export function policyDataChanged(files) {
  return files.filter((f) => typeof f === 'object' && (POLICY_DATA.includes(f.filename) || POLICY_DATA.includes(f.previous_filename))).filter((f) => {
    if (f.status !== 'modified' || f.previous_filename || typeof f.patch !== 'string') return true
    const changed = f.patch.split('\n').filter((l) => /^[+-]/.test(l) && !/^(?:\+\+\+|---)/.test(l)).map((l) => l.slice(1))
    return !changed.length || changed.some((l) => !POLICY_NOTE_LINE.test(l))
  }).map((f) => f.filename)
}
export const APP_DESIGN = (path) => /^src\/app\/.+\.(?:tsx|css)$/.test(path) && !/\.test\.[a-z]+$/.test(path)
// ⑥ 위험도 판단 불가(S4, Lee 2026-11-15 "위험도를 명확히 판단할 수 없는 변경은 자동 보류"): 위 ①~⑤에 걸리지 않으면서
//    아래 '일반으로 확인된 곳'에도 없는 파일은 고위험으로 올려 Lee 승인 대상으로 둔다(새 최상위 폴더·배포/빌드 설정·서버 접속 파일 등).
//    일반 = 평소 작업(화면·서버 함수·수집기·운영 스크립트·규칙 데이터·시험·문서·DB migration — 파괴적 migration·STRICT 경로는 검사가 따로 막음).
//    목록은 '일반'을 적고 나머지를 판단 불가로 본다(새 파일 종류가 생겨도 빠뜨리지 않게 — 닫힌 실패).
export const NORMAL_PATH = (path) => [
  /^src\//, /^api\//, /^public\//, /^crawler\//, /^scripts\//, /^policy\//, /^test-fixtures\//, /^data\//,
  /^docs\//, /^supabase\/(?:migrations|tests|pending)\//,
  /^[A-Za-z0-9_-]+\.md$/, /^\.claude\/RULES_CORE\.md$/, /^tsconfig\.tsbuildinfo$/, /^package(?:-lock)?\.json$/,
].some((re) => re.test(path))

// ⑦ 바뀐 줄 내용 위험(S4, Lee 2026-11-15 "파일 경로 + 실제 바뀐 줄 내용으로 판정"): 경로가 일반이어도 코드 파일의 추가·삭제된 줄에
//    DB 권한(RLS·policy·grant·security definer)·인증/비밀값(service_role·토큰·Authorization)·실행(exec·eval)·새 외부 주소가 있으면 고위험.
//    코드 파일인데 변경 내용(patch)을 받지 못했으면(큰 변경·잘림) 판단 불가 → 닫힌 실패. 문서·데이터·시험 파일은 내용 검사 대상이 아님(시험 약화는 ⑤가 봄).
const CODE_EXT = /\.(?:[cm]?[jt]sx?|py|sql|sh|ya?ml)$/
// 검토 지적: supabase/tests/*_production_check.sql은 시험이 아니라 migrations-apply가 운영 DB에서 실행하는 파일 → 내용 검사 대상. 로컬 전용(*.local.sql·*.setup.sql)만 제외.
// 검토 지적 2회: 운영에서 실행·배포되는 폴더(api/ = Vercel 함수, crawler/ = 수집기, supabase/tests/*_production_check.sql = 운영 DB 실행)는 파일 이름·하위 폴더(tests/·*.test.*)와 상관없이 항상 내용 검사.
// 시험·fixture 제외는 그 밖 경로에서만 적용한다.
const DEPLOYED = (path) => /^(?:api|crawler)\//.test(path)
// 시험 파일(*.test.*·test_*.py·tests/·fixtures)의 exec·KEY·fetch 같은 단순 문자열은 수동 승인 사유가 아니다(Lee 2026-11-23). 시험 약화는 ⑤(삭제·이름 바꿈)가 따로 본다.
// 예외 둘: ① supabase/tests/*_production_check.sql은 시험이 아니라 운영 DB에서 실행되는 파일 ② Vercel이 함수로 배포하는 api/ 아래 파일(밑줄로 시작하는 파일·폴더 제외)은 이름이 .test.여도 실제 배포 코드다 — 둘은 계속 검사한다.
const TEST_FILE = (path) => /(^|\/)[^/]+\.test\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|(^|\/)[^/]+_test\.py$|\.fixtures?\.[^/]+$|(^|\/)(?:tests?|fixtures?)\/|^test-fixtures\//.test(path)
const DEPLOYED_FUNCTION = (path) => /^api\/(?:[^/_][^/]*\/)*[^/_][^/]*$/.test(path)
const CONTENT_SCAN = (path) => CODE_EXT.test(path) && !/^docs\//.test(path)
  && (/^supabase\/tests\/[^/]*_production_check\.sql$/.test(path) || DEPLOYED_FUNCTION(path) || !TEST_FILE(path))
export const CONTENT_SIGNALS = [
  ['DB 권한·보안 설정', /\b(?:create|alter|drop)\s+(?:or\s+replace\s+)?(?:policy|role|user|extension)\b|row\s+level\s+security|\b(?:grant|revoke)\s+\w|security\s+definer|\bauth\.(?:users|uid\(|jwt\(|role\()|\bset\s+role\b|pgsodium|vault\./i],
  ['인증·비밀값', /service_role|SERVICE_ROLE|\bauth\.admin\b|\.auth\.admin\b|verify_jwt|jsonwebtoken|\bjwt\.(?:sign|verify)\b|\bAuthorization\b\s*[:=]|\bBearer\s+\$|process\.env\.[A-Za-z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD)\b|os\.environ(?:\.get)?\W+["'][A-Za-z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD)\b|secrets\.[A-Z_]+|-----BEGIN [A-Z ]*PRIVATE KEY|timingSafeEqual|createHmac|signInWith|resetPasswordForEmail/],
  ['명령 실행·위험 API', /\bchild_process\b|(?<![\w.])exec(?:Sync|File|FileSync)?\s*\(|\.exec(?:Sync|File|FileSync)\s*\(|\.exec\s*\(\s*['\"`]|\bspawn(?:Sync)?\s*\(|(?<![\w$.])eval\s*\(|new\s+Function\s*\(|dangerouslySetInnerHTML|\.innerHTML\s*=|\bos\.system\b|\bsubprocess\.|\bpickle\.loads?\b|Access-Control-Allow-Origin/],
]
// 이미 쓰는 것으로 확인된 외부 주소(표준·문서·이 서비스가 쓰는 지도/DB/배포/소셜) — 이 밖의 새 주소가 추가되면 '새 외부 API'로 본다
// 정확히 같은 주소만 인정한다(검토 지적: 누구나 만들 수 있는 하위 도메인 — *.vercel.app·*.supabase.co — 까지 허용하면 데이터를 빼내는 새 주소가 통과). 우리가 소유한 viecganban.vn 하위와 예약 도메인(example.*·.invalid·.test)만 하위까지 허용.
const KNOWN_HOST_SET = new Set(['edhuesdnuxlbcfephutq.supabase.co', 'maps.vietmap.vn', 'www.google.com', 'places.googleapis.com', 'maps.googleapis.com', 'www.facebook.com', 'm.facebook.com', 'www.w3.org', 'schema.org', 'www.sitemaps.org',
  'github.com', 'api.github.com', 'registry.npmjs.org', 'api.anthropic.com', 'www.openstreetmap.org', 'overpass-api.de', 'zalo.me', 'maps.geoapify.com', 'api.geoapify.com', 'www.geoapify.com', 'rsapi.goong.io',
  'vieclam24h.vn', 'cdn.vieclam24h.vn', 'www.vietnamworks.com', 'www.topcv.vn', 'www.vieclamtot.com', 'www.timviecnhanh.com', 'localhost', '127.0.0.1'])
const KNOWN_HOSTS = { test: (h) => KNOWN_HOST_SET.has(h) || /(?:^|\.)viecganban\.vn$|(?:^|\.)example\.(?:com|org|net)$|\.(?:invalid|test|example)$/.test(h) }
// 주소 뽑기(Codex·검토관 지적: 'https://www.google.com@evil.io'는 실제 접속지가 @ 뒤, 'wss://'·'//host'도 주소): 어떤 scheme://도, 따옴표·괄호·= 뒤의 //host.도메인도 본다.
// '@'가 든 주소는 접속지를 속이는 형태라 허용 목록과 상관없이 판단 불가로 올린다(hostsOf가 tricky로 돌려줌).
const hostsOf = (text) => {
  const hosts = [], tricky = []
  for (const m of String(text).matchAll(/(?:\b[a-z][a-z0-9+.-]*:\/\/|(?:^|["'`(=\s,])\/\/(?=[A-Za-z0-9.-]+\.[A-Za-z]{2,}))([^\s/?#"'`)<>\\]*)/gi)) {
    const auth = m[1]; if (!auth) continue
    if (auth.includes('@')) tricky.push(auth.slice(0, 60))
    hosts.push(auth.slice(auth.lastIndexOf('@') + 1).replace(/:\d*$/, '').toLowerCase())
  }
  return { hosts, tricky }
}
const DDL_STRUCTURE = /\b(?:create|alter|drop)\s+(?:unlogged\s+|temporary\s+|temp\s+|materialized\s+)?(?:table|schema|type|domain|index|trigger|view|sequence|policy)\b|\b(?:add|drop|rename)\s+(?:column|constraint)\b|\balter\s+column\b/i
/** engineOwners: 판독 함수 소유 파일(기준 사본, policy-registry engineOwnersFromDisk). 넘기지 않거나 null이면 소유 확인 불가 → 새 판독 함수는 모두 검토 필요(닫힌 방향). */
// 비밀키 참조(코드의 환경변수 읽기·워크플로의 secrets.X)에서 이름만 뽑는다. CONTENT_SIGNALS '인증·비밀값'의 같은 모양과 맞춘다.
export const SECRET_REF = /process\.env\.([A-Za-z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|PASSWD))\b|os\.environ(?:\.get)?\W+["']([A-Za-z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD))\b|\bsecrets\.([A-Za-z0-9_]+)/g
export const secretNames = (text) => new Set([...String(text ?? '').matchAll(SECRET_REF)].map((m) => m[1] ?? m[2] ?? m[3]))
// 기준 사본 읽기: 승인 판정기는 신뢰 master 사본에서 돈다(CLI·approval-checks) — 그 파일의 현재(기준) 내용. 경로가 이상하거나 없으면 null.
const readBase = (name) => { if (!/^[A-Za-z0-9_.\/-]+$/.test(name) || name.split('/').includes('..')) return null; try { return readFileSyncNode(new URL(`../${name}`, import.meta.url), 'utf8') } catch { return null } }
export function contentRisks(files, { engineOwners = null, baseText = readBase } = {}) {
  const out = []
  const moved = movedEngineNames(files)  // 같은 PR에서 운영 코드 파일의 판독 함수가 실제로 사라짐 = 옮기기
  for (const f of files) {
    if (typeof f === 'string') continue  // 이름만 있는 목록(예전 호출·시험)은 내용을 볼 수 없다 — 실제 호출(CLI)은 항상 patch가 든 목록
    const name = f.filename
    if (!CONTENT_SCAN(name)) continue
    if (typeof f.patch !== 'string') {
      // 이름만 바뀐 파일(변경 0줄)은 내용이 같다 — 그 밖에 patch가 없으면 읽지 못한 것
      if (f.status === 'renamed' && f.changes === 0) continue
      out.push(`${name}: 변경 내용을 받지 못함(판단 불가)`); continue
    }
    const lines = f.patch.split('\n').filter((l) => /^[+-]/.test(l) && !/^(?:\+\+\+|---)/.test(l))
    const text = lines.map((l) => l.slice(1)).join('\n')
    // ⑭ 같은 비밀키 다시 참조(대표 2026-12-10): 이 파일이 이미 쓰던 비밀키 이름(지운 줄·문맥 줄·기준 사본)을 그대로 다시 쓰는 줄은 접근 범위가 같다 → 그 참조만으로는 승인 사유가 아니다.
    //    새 이름(이 파일이 처음 읽는 비밀키)·DB 관리자 열쇠(SERVICE_ROLE)·그 밖의 인증 신호(Authorization·서명 등)는 그대로 승인 대상. 기준 사본을 못 읽으면 지운 줄·문맥 줄만 본다(닫힌 방향).
    const prior = secretNames([f.patch.split('\n').filter((l) => /^[- ]/.test(l) && !/^---/.test(l)).join('\n'), baseText(name) ?? ''].join('\n'))
    const scanned = text.replace(SECRET_REF, (m, ...g) => { const k = g.slice(0, 3).find(Boolean); return prior.has(k) && !/SERVICE_ROLE/i.test(k) ? '(같은 비밀키)' : m })
    for (const [label, re] of CONTENT_SIGNALS) if (re.test(label === '인증·비밀값' ? scanned : text)) out.push(`${name}: ${label}`)
    // 덧대기 관리(결정 0008): 코드에 예외(공고 번호·id 비교)를 새로 넣는 것은 지정 관리 영역 밖 예외 추가 → 대표 승인. 지우는 줄은 대상 아님(예외 제거는 일반 변경).
    if (exceptionCodeFile(name) && lines.some((l) => l[0] === '+' && isExceptionLine(l.slice(1).trim(), name))) out.push(`${name}: 관리 영역 밖 예외 코드 추가(결정 0008)`)
    // 검토 필요(자동 판정 불가, Lee 2026-12-03): 회사·직종·지역 값을 글자 그대로 비교하는 줄 — checks는 경고만, 병합은 대표 확인
    else if (exceptionCodeFile(name) && !/\.sql$/.test(name) && lines.some((l) => l[0] === '+' && isNameExceptionLine(l.slice(1).trim()))) out.push(`${name}: 검토 필요 — 회사·직종·지역 값 비교 추가(자동 판정 불가, 결정 0008)`)
    // 검토 필요(자동 판정 불가, Codex P1 보완 Lee 2026-12-04): 공통 엔진 우회 의심 — checks 경고와 같은 판정(policy-registry 한 곳)을 병합 판정에도 건다
    for (const x of engineBypassHits(name, lines.filter((l) => l[0] === '+').map((l) => l.slice(1).trim()), engineOwners, moved).slice(0, 1)) out.push(`${name}: 검토 필요 — 공통 엔진 우회 의심(${x.name}, '${x.d}' 판독${x.owners.length ? `은 ${x.owners.slice(0, 2).join(', ')}에 있음` : ' 소유 파일 확인 불가'}, 결정 0008)`)
    // DB 구조 변경(Lee 2026-11-23 지시: DB 구조는 수동 Approve 유지): 새 표·칸·색인·트리거·뷰 등 구조를 바꾸는 migration. 함수 본문 교체(create or replace function)는 구조가 아니라 제외 — 권한 신호는 위 목록이 따로 본다.
    if (/^supabase\/migrations\//.test(name) && DDL_STRUCTURE.test(text)) out.push(`${name}: DB 구조 변경(DDL)`)
    const added = hostsOf(lines.filter((l) => l[0] === '+').join('\n')), before = new Set(hostsOf(lines.filter((l) => l[0] === '-').join('\n')).hosts)
    for (const t of new Set(added.tricky)) out.push(`${name}: 주소에 @ 포함(접속지 위장 가능·판단 불가) ${t}`)
    for (const h of new Set(added.hosts)) if (h && !KNOWN_HOSTS.test(h) && !before.has(h)) out.push(`${name}: 새 외부 주소 ${h}`)
  }
  return out
}

// ⑧ 고위험 4대 보고(PR 본문 형식) 강제는 Lee 2026-11-21 폐지 — 고위험·판단 불가 PR은 Lee 공식 Approve(최신 커밋)만으로 통과한다.

// 유효한 Lee 승인 하나의 판정(S4-4, Lee 2026-11-15 승인 조건 ③): Lee 계정의 '마지막 결정 리뷰'(승인·변경 요청·철회 — 의견만 단 리뷰는 제외)가
// 승인(APPROVED)이고 그 리뷰가 지금 head 커밋에 대한 것이어야 한다. 예전 커밋 승인·승인 뒤 변경 요청은 무효. PR 작성자가 Lee 계정이면 자기 승인이라 무효.
export function leeApprovedAt(reviews = [], sha, author) {
  if (!sha || !author || author === OWNER) return false  // 작성자를 모르면 자기 승인인지 알 수 없어 승인 없음(닫힌 실패)
  const decisive = reviews.filter((r) => r.user?.login === OWNER && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(r.state))
    .sort((x, y) => String(x.submitted_at ?? '').localeCompare(String(y.submitted_at ?? '')))
  const last = decisive[decisive.length - 1]
  return !!last && last.state === 'APPROVED' && last.commit_id === sha
}

// ⑨ 워크플로 실행 환경·시험 추가(Lee 2026-11-17 "도장 찍기식 대표 승인 문제"): .github/ 아래 파일은 경로만으로 검사·보호 장치(④)였다.
//    그래서 실행 서버 판·Python 판 같은 실행 환경 수정, 시험 단계 추가도 매번 Lee 승인을 기다렸다(#876 crawl.yml runs-on·python-version).
//    기존 워크플로 파일(status modified, 변경 내용 있음)의 바뀐 줄이 '모두' 아래 안전 줄이면 ④로 올리지 않는다(②③⑤⑦ 등 다른 판정은 그대로).
//    한 줄이라도 다르면(실행 조건 if·예약 cron·권한·비밀값·환경·새 action·실행 명령·continue-on-error 등) 예전처럼 Lee 승인 — 판단할 수 없으면 승인(닫힌 실패).
//    · 모든 워크플로: 실행 서버(GitHub 호스트 ubuntu)·Python/Node 판·시간 제한·주석 줄만(추가·삭제 모두)
//    · 시험 전용 워크플로(SAFE_TEST_WORKFLOWS — 열쇠·환경·쓰기 권한·특수 실행 계기 없음, 시험이 확인): 시험 단계 '추가'도 안전(시험 명령·알려진 action·설치 줄).
//      시험 단계를 '지우는' 줄은 검증 약화라 안전이 아니다. 검사·병합·승인을 하는 워크플로(pr-checks·bot-pr-automerge 등)는 이 목록에 없다.
export const SAFE_TEST_WORKFLOWS = ['crawler-cli-tests.yml', 'vn-admin-sync.yml', 'multi-role-presentation.yml'] // S7(#808): job-policy-tests·r7-source-aware-unit·reprocess-queue-ci는 필수 checks로 합쳐 지움
  .map((f) => `.github/workflows/${f}`)
const TAIL = String.raw`(?:\s+#.*)?$`
const ENV_LINES = [String.raw`runs-on:\s*ubuntu-(?:latest|\d{2}\.04)`, String.raw`python-version:\s*'?\d+\.\d+'?`, String.raw`node-version:\s*'?\d+'?`, String.raw`timeout-minutes:\s*\d{1,3}`]
  .map((r) => new RegExp(`^${r}${TAIL}`))
const RESERVED_KEYS = /^(?:permissions|env|secrets|environment|on|jobs|if|needs|outputs|services|container|concurrency|defaults|strategy|uses|with|run|shell|continue-on-error|working-directory|name|runs-on|timeout-minutes|steps|inputs|workflow_call)$/
const TEST_ADD_LINES = [
  String.raw`-\s+name:\s+[^$\x60]+`,
  String.raw`(?:-\s+)?run:\s+python3?(?:\s+-I)?\s+crawler\/test_\w+\.py`,
  String.raw`(?:-\s+)?run:\s+node(?:\s+--test|\s+--experimental-strip-types)?\s+scripts\/[\w\/.-]+\.test\.mjs`,
  // `run: |` 블록 안의 시험 명령 줄(앞에 `run:`이 없는 줄) — 위 한 줄짜리와 같은 명령만. #1063·#1079(시험 명령 줄만 더했는데 Lee 승인 요청됨)에서 확인한 빠짐.
  String.raw`python3?(?:\s+-I)?\s+crawler\/test_\w+\.py`,
  String.raw`node(?:\s+--test|\s+--experimental-strip-types)?\s+scripts\/[\w\/.-]+\.test\.mjs`,
  String.raw`(?:-\s+)?uses:\s+actions\/(?:checkout@v4|setup-python@v5|setup-node@v4)`,
  String.raw`with:`, String.raw`persist-credentials:\s*false`, String.raw`working-directory:\s*crawler`, String.raw`steps:`, String.raw`run:\s*\|`,
  String.raw`python3?\s+-m\s+pip\s+install\s+-r\s+crawler\/requirements\.txt`, String.raw`python3?\s+-m\s+playwright\s+install(?:\s+--with-deps)?\s+chromium`,
  String.raw`(?:-\s+)?run:\s+python3?\s+-c\s+"import\s+[\w, ]+;\s*print\('[\w ]*'\)"`,
].map((r) => new RegExp(`^${r}${TAIL}`))
// 새 시험 잡 이름 줄(값 없는 `이름:`)은 정확한 자리일 때만(검토관 지적 #878: 실행 계기 `pull_request_target:` 같은 줄이 통과하던 것):
//   ① hunk 머리의 위치가 `jobs:` 아래 ② 들여쓰기 정확히 2칸 ③ 실행 계기·예약 키 이름이 아님 ④ 바로 다음 추가 줄이 4칸 `runs-on: ubuntu-…`
const EVENT_NAMES = /^(?:branch_protection_rule|check_run|check_suite|create|delete|deployment|deployment_status|discussion|discussion_comment|fork|gollum|issue_comment|issues|label|merge_group|milestone|page_build|public|pull_request|pull_request_comment|pull_request_review|pull_request_review_comment|pull_request_target|push|registry_package|release|repository_dispatch|schedule|status|watch|workflow_call|workflow_dispatch|workflow_run)$/
const jobIdAt = (lines, k, hunkCtx) => {
  const raw = lines[k].slice(1)
  const m = raw.match(/^ {2}([a-z0-9][a-z0-9_-]*):(?:\s+#.*)?$/)
  if (!m || RESERVED_KEYS.test(m[1]) || EVENT_NAMES.test(m[1]) || hunkCtx[k] !== 'jobs:') return false
  const next = lines.slice(k + 1).find((l) => l[0] === '+' && l.slice(1).trim() !== '' && !l.slice(1).trim().startsWith('#'))
  return !!next && /^\+ {4}runs-on:\s*ubuntu-(?:latest|\d{2}\.04)(?:\s+#.*)?$/.test(next)
}
export function workflowSafeChange(f) {
  const name = f?.filename ?? ''
  if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(name) || f.status !== 'modified' || typeof f.patch !== 'string' || f.previous_filename) return false
  const testWf = SAFE_TEST_WORKFLOWS.includes(name)
  // 바뀐 줄마다 그 hunk 머리의 위치 글(@@ … @@ 뒤, YAML이면 바로 위 최상위 키)을 기억한다
  const lines = [], hunkCtx = []
  let ctx = ''
  for (const l of f.patch.split('\n')) {
    const h = l.match(/^@@[^@]*@@\s?(.*)$/)
    if (h) { ctx = h[1].trim(); continue }
    if (/^[+-]/.test(l) && !/^(?:\+\+\+|---)/.test(l)) { lines.push(l); hunkCtx.push(ctx) }
  }
  if (!lines.length) return false
  return lines.every((l, k) => {
    const t = l.slice(1).trim()
    if (t === '' || t.startsWith('#')) return true
    if (t.includes('${{')) return false
    if (ENV_LINES.some((re) => re.test(t))) return true
    return testWf && l[0] === '+' && (TEST_ADD_LINES.some((re) => re.test(t)) || jobIdAt(lines, k, hunkCtx))
  })
}

// ⑪ 일반 워크플로 수정(Lee 2026-11-23 최종 지시): 권한·비밀값·실행 경계를 바꾸지 않는 워크플로 수정은 자동 병합한다.
//    경계 = on(실행 트리거) · permissions · environment · runs-on · uses(외부 액션) · secrets.* 사용. 기준·head 전체 내용에서 이 경계 표시가 같아야 한다(AST·호출 그래프 없음, 줄 단위 추출).
//    고권한 = 파일 이름이 아니라 실제 설정: environment: 가 있거나 permissions에 write가 있거나 GITHUB_TOKEN 아닌 secrets를 쓰거나 self-hosted. 고권한 워크플로는 실행 명령·대상·인자 변경(안전 줄 밖)이 모두 Lee 승인.
//    바뀐 줄에 바깥 입력(github.event·head_ref·inputs·actor)을 쓰는 식이 있으면 명령 삽입 위험이라 승인. 내용을 받지 못하면 판단 불가 → 자동 재확인(아래 retry).
const stripComments = (t) => String(t ?? '').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
export function workflowPrivileged(text) {
  const t = stripComments(text)
  // pull_request_target(Lee 2026-11-23 지시): 기준 저장소 권한·열쇠 맥락에서 도는 트리거라 권한 설정과 상관없이 고권한으로 본다.
  return /\bpull_request_target\b/.test(t) || /^\s*environment\s*:/m.test(t) || /^\s*permissions\s*:\s*write-all\b/m.test(t) || /^\s*[A-Za-z-]+\s*:\s*write\b/m.test(t)
    || /\bsecrets\.(?!GITHUB_TOKEN\b)[A-Za-z0-9_]+/.test(t) || /\bsecrets\s*:\s*inherit\b/.test(t) || /self-hosted/.test(t)
}
function indentOf(l) { return l.length - l.trimStart().length }
function blocksOf(text, keyRe) {
  const lines = stripComments(text).split('\n'), out = []
  for (let i = 0; i < lines.length; i++) {
    if (!keyRe.test(lines[i])) continue
    const base = indentOf(lines[i]), block = [lines[i].trim()]
    for (let j = i + 1; j < lines.length && (lines[j].trim() === '' || indentOf(lines[j]) > base); j++) if (lines[j].trim() !== '') block.push(lines[j].trim())
    out.push(block.join('\n'))
  }
  return out
}
export function workflowBoundary(text) {
  const t = stripComments(text)
  const lineList = (re) => t.split('\n').filter((l) => re.test(l)).map((l) => l.trim().replace(/\s+#.*$/, ''))
  return JSON.stringify([
    blocksOf(text, /^(?:on|"on")\s*:/), blocksOf(text, /^\s*permissions\s*:/),
    lineList(/^\s*(?:-\s+)?(?:environment|runs-on|uses)\s*:/), [...new Set([...t.matchAll(/\bsecrets\.[A-Za-z0-9_]+|\bsecrets\s*:\s*inherit\b/g)].map((m) => m[0]))].sort(),
  ])
}
// ⑭ 비밀키 접근 범위(대표 2026-12-10): 잡·단계마다 어떤 비밀키를 받는지. 워크플로 전체(env) '*', 잡 단위 'job|*', 단계 'job|id 또는 name 또는 #순번'.
//    같은 단계가 이미 받던 비밀키를 다시 쓰는 것은 범위가 같고, 새 비밀키·새 단계·다른 잡으로 옮김·잡/워크플로 단위로 넓힘은 범위 확대다.
export function secretScope(text) {
  const scope = {}, add = (k, names) => { for (const n of names) (scope[k] ??= new Set()).add(n) }
  let inJobs = false, job = '*', stepIndent = -1, step = null, n = 0
  for (const raw of stripComments(text).split('\n')) {
    if (!raw.trim()) continue
    const ind = indentOf(raw), line = raw.trim()
    if (ind === 0) { inJobs = /^jobs\s*:/.test(line); job = '*'; step = null; stepIndent = -1 }
    else if (inJobs && ind === 2 && /^[A-Za-z0-9_-]+\s*:\s*$/.test(line)) { job = line.replace(/\s*:\s*$/, ''); step = null; stepIndent = -1; n = 0 }
    else if (inJobs && /^-\s/.test(line) && (stepIndent < 0 || ind === stepIndent) && job !== '*') { stepIndent = ind; step = `#${++n}` }
    else if (step && ind <= stepIndent) { step = null; stepIndent = -1 }
    if (step) { const k = line.replace(/^-\s+/, '').match(/^(id|name)\s*:\s*['"]?(.+?)['"]?\s*$/); if (k && step.startsWith('#')) step = `${k[1]}:${k[2]}` }
    const names = secretNames(line); if (/\bsecrets\s*:\s*inherit\b/.test(line)) names.add('(inherit)')
    if (names.size) add(job === '*' ? '*' : `${job}|${step ?? '*'}`, names)
  }
  return JSON.stringify(Object.keys(scope).sort().map((k) => [k, [...scope[k]].sort()]))
}
// 비밀값 말고 다른 고권한(환경 열쇠·쓰기 권한·pull_request_target·secrets: inherit·자체 실행기)은 어떤 수정이든 대표 승인으로 둔다.
export function workflowPrivilegedBeyondSecrets(text) {
  const t = stripComments(text)
  return /\bpull_request_target\b/.test(t) || /^\s*environment\s*:/m.test(t) || /^\s*permissions\s*:\s*write-all\b/m.test(t) || /^\s*[A-Za-z-]+\s*:\s*write\b/m.test(t)
    || /\bsecrets\s*:\s*inherit\b/.test(t) || /self-hosted/.test(t)
}
// 단순 비밀키 참조 줄 = 단계 env의 'NAME: ${{ secrets.X }}' 한 줄(값이 비밀키 하나뿐). 이 줄을 뺀 나머지(실행 명령·인자·조건·순서)가 그대로여야
// '기존 비밀키의 단순 재참조'다(대표 2026-12-10 정정: 같은 비밀키·같은 단계라도 실행 명령의 의미가 바뀌면 대표 승인).
const SIMPLE_SECRET_REF = /^\s*[A-Za-z_][A-Za-z0-9_]*\s*:\s*['"]?\$\{\{\s*secrets\.[A-Za-z0-9_]+\s*\}\}['"]?\s*$/
export function withoutSimpleSecretRefs(text) {
  return stripComments(text).split('\n').filter((l) => l.trim() && !SIMPLE_SECRET_REF.test(l)).map((l) => l.replace(/\s+$/, '')).join('\n')
}
// 필수 검사 구성: 이 이름의 검사(잡 id·잡 name)를 정의하는 워크플로는 이름과 상관없이 실제 정의로 판정한다(병합 조건·승인 게이트 구성 — 바꾸면 Lee 승인).
export const REQUIRED_CHECK_NAMES = ['checks', 'app-screen', 'guard', 'publication-gate', 'migration-postgres', 'approval-gate', 'browser', 'crawl-install', 'sync', 'token-drill', 'publish-checks']
export function workflowDefinesRequiredCheck(text) {
  const names = new Set()
  for (const l of stripComments(text).split('\n')) {
    const id = l.match(/^ {2}([A-Za-z0-9_-]+):\s*$/), nm = l.match(/^ {4}name:\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/)
    if (id) names.add(id[1]); if (nm) names.add(nm[1].trim())
  }
  return REQUIRED_CHECK_NAMES.some((n) => names.has(n))
}
// 내용을 받지 못해도 바뀐 줄 자체가 경계(트리거·권한·환경·실행기·외부 액션·비밀값·실행 조건)를 건드리면 조회 실패가 아니라 바로 승인 대상이다.
const BOUNDARY_LINE = /^\s*(?:-\s+)?(?:on|"on"|permissions|environment|runs-on|uses|secrets|schedule|cron|workflow_dispatch|workflow_run|workflow_call|pull_request(?:_target)?|push|branches|types|if|id-token|contents|actions|checks|statuses|packages|issues|pull-requests|deployments)\s*:|\bsecrets\s*:\s*inherit/
// 비밀키 참조 줄(secrets.X): 내용을 받지 못하면 바로 승인 대상, 내용이 있으면 단계별 접근 범위(secretScope)로 판정한다(⑭).
const SECRET_LINE = /\bsecrets\./
const UNTRUSTED_EXPR = /\$\{\{[^}]*\b(?:github\.event|github\.head_ref|github\.actor|inputs)\b/
// 결과: 'safe' | 'manual' | 'unknown'(내용을 받지 못함). f는 PR 파일 항목, wf는 {base, head} 전체 내용.
export function workflowGeneralChange(f, wf) {
  const name = f?.filename ?? ''
  if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(name) || f.status !== 'modified' || f.previous_filename || STATUS_WORKFLOW_PATH.test(name)) return 'manual'
  if (typeof f.patch !== 'string') return 'unknown'
  const changed = f.patch.split('\n').filter((l) => /^[+-]/.test(l) && !/^(?:\+\+\+|---)/.test(l)).map((l) => l.slice(1))
  if (!changed.length) return 'manual'
  if (changed.some((l) => UNTRUSTED_EXPR.test(l) || BOUNDARY_LINE.test(l))) return 'manual'
  if (typeof wf?.base !== 'string' || typeof wf?.head !== 'string') return changed.some((l) => SECRET_LINE.test(l)) ? 'manual' : 'unknown'
  if (workflowBoundary(wf.base) !== workflowBoundary(wf.head)) return 'manual'
  // ⑭ 비밀키 접근 범위가 넓어지면(새 비밀키·다른 단계/잡·워크플로 단위) 대표 승인. 비밀키를 받는 워크플로(고권한)는 실행 명령·인자 변경이면 대표 승인이고,
  //    자동은 같은 단계가 이미 받던 비밀키를 단순 참조 줄로 다시 받는 것(그 밖의 줄은 그대로)뿐이다.
  if (secretScope(wf.base) !== secretScope(wf.head)) return 'manual'
  if (workflowPrivilegedBeyondSecrets(wf.base) || workflowPrivilegedBeyondSecrets(wf.head)) return 'manual'
  if ((workflowPrivileged(wf.base) || workflowPrivileged(wf.head)) && withoutSimpleSecretRefs(wf.base) !== withoutSimpleSecretRefs(wf.head)) return 'manual'
  if (workflowDefinesRequiredCheck(wf.base) || workflowDefinesRequiredCheck(wf.head)) return 'manual'
  return 'safe'
}

// ⑬ 운영 데이터 변경 SQL(Lee 2026-12-10 승인 구조 개선): scripts/ops/jobs/*.sql은 병합되면 ops-run-sql이 바로 실행한다.
//    읽기 전용 조회(입구 호출 없음)는 일반 — 대표 개입 없이 병합·실행. 입구 호출(기존 공고 고치기)이 든 파일은 대표 Approve 1회 대상이며,
//    승인 요청에 목적·대상 표·대상 행·변경 칸·값·허용 변화·실행 SQL을 보인다. 새로 추가된 파일만 전체 내용(patch)을 볼 수 있으므로
//    고친·이름 바꾼 파일이나 내용을 받지 못한 파일은 고치기로 본다(닫힌 방향 — 병합되면 파일 전체가 다시 실행된다).
export const OPS_SQL = (path) => /^scripts\/ops\/jobs\/[^/]+\.sql$/.test(String(path))
export function opsSqlWrites(files = []) {
  const out = []
  for (const f of files) {
    const name = f?.filename ?? f
    if (!OPS_SQL(name) || f?.status === 'removed') continue
    if (typeof f !== 'object' || f.status !== 'added' || typeof f.patch !== 'string') { out.push({ name, scope: null, text: '' }); continue }
    const text = f.patch.split('\n').filter((l) => l.startsWith('+') && !l.startsWith('+++')).map((l) => l.slice(1)).join('\n')
    const scope = sqlScope(text)
    if (scope.writes) out.push({ name, scope, text })
  }
  return out
}
// 실행 직전 승인 대조(ops-run-sql push 실행이 신뢰 master 사본으로 부름): 고치기 파일이 하나라도 있으면 ① 이 커밋을 만든 병합 PR이 있고
// ② 그 PR head 커밋에 Lee의 유효한 Approve(leeApprovedAt — 다른 커밋 승인·승인 뒤 변경 요청은 무효)가 있으며
// ③ 실행할 파일 내용(blob)이 승인한 head 커밋의 내용과 같아야 한다. 하나라도 아니면 실행하지 않는다(승인 재사용 금지).
export function opsSqlApproval({ writes = [], pr = null, reviews = [], headBlobs = {}, runBlobs = {} }) {
  if (!writes.length) return { ok: true, problems: [] }
  const problems = []
  if (!pr?.head_sha) problems.push('이 커밋을 만든 병합 PR을 찾지 못함(PR 없이 들어온 고치기 SQL은 실행하지 않음)')
  else if (!leeApprovedAt(reviews, pr.head_sha, pr.author)) problems.push(`PR #${pr.number} head ${String(pr.head_sha).slice(0, 7)}에 대표 Approve 없음`)
  for (const w of writes) if (!runBlobs[w] || runBlobs[w] !== headBlobs[w]) problems.push(`${w}: 실행할 내용이 승인한 커밋의 내용과 다름`)
  return { ok: !problems.length, problems }
}
const FENCE = '`'.repeat(3)
export function opsScopeText(writes = []) {
  if (!writes.length) return ''
  const row = (w) => {
    if (!w.scope) return `- \`${safeName(w.name)}\`: 기존 파일 수정·내용 미확인 — 병합되면 파일 전체가 다시 실행됩니다. 변경 내용을 Files 화면에서 확인하세요.`
    const s = w.scope, vals = Object.entries(s.values).map(([k, v]) => `${k} = ${JSON.stringify(v)}`).join(', ')
    return `- \`${safeName(w.name)}\`: 목적 ${s.purpose || '(설명 줄 없음)'} / 대상 ${s.table} id=${s.job_id} / 변경 칸 ${vals} / 그 밖에 바뀌어도 되는 칸: ${s.allow.length ? s.allow.join(', ') : '없음(시스템 기록 칸만)'}` +
      `\n<details><summary>실행 SQL</summary>\n\n${FENCE}sql\n${w.text.split(FENCE).join("'''").slice(0, 3000)}\n${FENCE}\n</details>`
  }
  return `\n\n운영 데이터 변경 SQL 승인 범위 — 병합 즉시 이 내용 그대로 자동 실행합니다. 실행 때 대상 행·변경 칸이 이 범위를 넘거나 승인 뒤 내용이 바뀌면 실행하지 않습니다:\n${writes.map(row).join('\n')}`
}

// 정보 조회 실패 자동 재확인의 상한(Lee 2026-11-23): head 커밋이 이 분 수보다 오래됐는데도 조회가 안 되면 재확인을 멈추고 '판정 불가'로 사유를 기록해 대표 판단에 넘긴다(무한 재시도 금지).
// 재확인 주기는 봇 6분 타이머·approval-checks 5분이라 60분이면 여러 번 다시 본 뒤다.
export const RETRY_LIMIT_MINUTES = 60
export function decisionApproval({ files, reviews, comments, sha, labels = [], framePaths = [], deps: depFiles = {}, author, body = '', repo = '', headAgeMinutes, engineOwners = null, checkerPaths }) {
  const wfContents = depFiles?.workflows ?? {}
  // 이름이 바뀐 파일은 새 경로와 옛 경로(previous_filename) 둘 다 판정한다(검토 지적: 워크플로·검사 스크립트·CODEOWNERS·결정 문서·화면 틀 파일을 일반 경로로 옮겨 우회 불가)
  const names = [...new Set(files.flatMap((f) => [f.filename ?? f, f.previous_filename].filter(Boolean)))]
  const decision = names.filter(PROTECTED)
  const frame = names.filter((f) => !PROTECTED(f) && frameApproved(f, framePaths))
  const appDesign = names.filter((f) => !PROTECTED(f) && !frameApproved(f, framePaths) && !GATE_CODE(f) && APP_DESIGN(f))
  // status-*.yml(STATUS 검증 장치)은 '안전 줄' 예외(⑨)를 적용하지 않는다 — 주석·공백만 바꿔도 대표 승인 대상(정책 검사가 승인 대기를 더는 보지 않으므로 여기가 유일한 승인 판정, S1 독립 검토 지적).
  const generalWf = new Map(files.filter((f) => typeof f === 'object' && !STATUS_WORKFLOW_PATH.test(f.filename) && !STRICT_PATHS.some((re) => re.test(f.filename)) && !workflowSafeChange(f) && /^\.github\/workflows\//.test(f.filename)).map((f) => [f.filename, workflowGeneralChange(f, wfContents[f.filename])]))
  const safeWf = new Set([...files.filter((f) => typeof f === 'object' && !STATUS_WORKFLOW_PATH.test(f.filename) && workflowSafeChange(f)).map((f) => f.filename), ...[...generalWf].filter(([, v]) => v === 'safe').map(([k]) => k)])
  const wfUnknown = [...generalWf].filter(([, v]) => v === 'unknown').map(([k]) => `${k}: 워크플로 내용을 받지 못함(판단 불가)`)
  const gate = names.filter((f) => !PROTECTED(f) && GATE_CODE(f) && !safeWf.has(f) && generalWf.get(f) !== 'unknown')
  const strict = names.filter((f) => !PROTECTED(f) && STRICT_PATHS.some((re) => re.test(f)))  // 새 경로·옛 경로(이름 바꿈) 모두. 워크플로 안전 줄(safeWf)이어도 deploy*는 STRICT
  // 보호 목록(OWNER_PATHS)에 없는 워크플로는 내용 판정(⑪ 일반 워크플로)이 'safe'일 때만 승인 불필요 — 그 밖(경계 변경·새 파일·이름 바꿈·삭제·내용 미확인)은 판단 불가로 승인.
  const unknown = names.filter((f) => !PROTECTED(f) && !frameApproved(f, framePaths) && !GATE_CODE(f) && !NORMAL_PATH(f) && !safeWf.has(f) && generalWf.get(f) !== 'unknown')
  const labeled = labels.includes(NEEDS_LEE_LABEL)
  const depRisk = dependencyRisks({ files, ...depFiles })
  // 경로만으로 이미 고위험인 파일(결정 문서·화면 틀·검사 장치)은 내용 검사를 겹치지 않는다
  const content = contentRisks(files.filter((f) => { const n = f.filename ?? f; return !PROTECTED(n) && !frameApproved(n, framePaths) && !APP_DESIGN(n) && (!GATE_CODE(n) || safeWf.has(n)) && !STRICT_PATHS.some((re) => re.test(n)) }), { engineOwners, baseText: (n) => wfContents[n]?.base ?? readBase(n) })
  const unreadable = content.filter((c) => c.endsWith('(판단 불가)')), realContent = content.filter((c) => !c.endsWith('(판단 불가)'))
  const depUnread = depRisk.filter((c) => c.endsWith('(판단 불가)')), depReal = depRisk.filter((c) => !c.endsWith('(판단 불가)'))
  // 정보 조회 실패(Lee 2026-11-23): 변경 내용·파일 목록·워크플로/의존성 내용을 받지 못한 것은 위험 판정이 아니라 조회 오류다 — 대표 승인을 요청하지 않고 자동 재확인·병합 보류로 처리한다.
  // 다른 승인 사유가 이미 있으면 그대로 대표 승인(조회 실패는 따로 표시만).
  const empty = files.length === 0
  const lookup = [...unreadable, ...depUnread, ...wfUnknown, ...(empty ? ['(변경 파일 목록 비어 있음)'] : [])]
  // 통제 구조 C: 필수 화면 검사기 기준 변경(목록을 못 읽으면 닫힌 방향 — 검사기 경로 후보(scripts/)의 기존 줄 변경을 모두 대상으로)
  const checkers = checkerPaths ?? checkersFromDisk()
  const checkerChanged = checkers ? checkerWeakening(files, checkers) : checkerWeakening(files, names.filter((n) => /^scripts\/.+\.mjs$/.test(n) && !GATE_CODE(n)))
  const opsWrites = opsSqlWrites(files)
  const policyChanged = policyDataChanged(files)
  const secretWiden = files.filter((f) => typeof f === 'object' && typeof wfContents[f.filename]?.base === 'string' && typeof wfContents[f.filename]?.head === 'string'
    && secretScope(wfContents[f.filename].base) !== secretScope(wfContents[f.filename].head)).map((f) => f.filename)
  const manualTouched = [...decision, ...frame, ...appDesign, ...gate, ...strict, ...depReal, ...realContent, ...unknown, ...checkerChanged, ...policyChanged, ...opsWrites.map((w) => w.name)]
  const touched = [...manualTouched, ...lookup]
  if (!touched.length && !labeled) return { required: false, approved: true, touched, reasons: [], risk: 'normal' }
  const ok = leeApprovedAt(reviews, sha, author)
  if (!manualTouched.length && !labeled) {
    if (!ok && Number(headAgeMinutes) > RETRY_LIMIT_MINUTES) return { required: true, approved: false, touched, reasons: [`판정 불가(정보 조회 실패가 ${RETRY_LIMIT_MINUTES}분 재확인 뒤에도 계속됨)`], changed: names, leeApproved: false, risk: 'unknown' }
    return { required: true, approved: ok, retry: !ok, touched, reasons: ['정보 조회 실패(자동 재확인)'], changed: names, leeApproved: ok, risk: 'unknown' }
  }
  const reasons = [...(decision.length ? ['결정 문서'] : []), ...(frame.length ? ['승인된 화면 틀'] : []), ...(appDesign.length ? ['앱 화면 디자인(대표가 Preview에서 직접 확인 후 Approve)'] : []), ...(gate.length ? ['검사·보호 장치'] : []), ...(strict.length ? ['STRICT 보안 경로(인증·권한·결제·계정·저장소·Edge 함수·배포)'] : []), ...(depReal.length ? ['의존성·검증 약화'] : []), ...(realContent.length ? ['변경 내용 위험(DB 구조·권한·인증·실행·외부 주소·관리 영역 밖 예외 코드·회사/직종/지역 값 비교·공통 엔진 우회 검토)'] : []), ...(unknown.length ? ['위험도 판단 불가'] : []), ...(checkerChanged.length ? ['필수 검사기 기준 변경(기존 줄 변경·우회 조건 추가·삭제)'] : []), ...(policyChanged.length ? ['판정 정책 변경(정책 데이터 값 추가·변경·삭제)'] : []), ...(secretWiden.length ? ['비밀키 접근 범위 확대(새 비밀키·다른 단계/잡·워크플로 단위)'] : []), ...(opsWrites.length ? ['운영 데이터 변경 SQL(승인 범위 아래 표시, 병합 즉시 자동 실행)'] : []), ...(lookup.length ? ['정보 조회 실패(자동 재확인)'] : []), ...(labeled ? ['needs-lee 라벨'] : [])]
  return { required: true, approved: ok, touched, reasons, changed: names, opsWrites, leeApproved: leeApprovedAt(reviews, sha, author), risk: decision.length || frame.length || appDesign.length || gate.length || strict.length || depReal.length || realContent.length || checkerChanged.length || policyChanged.length || opsWrites.length || labeled ? 'high' : 'unknown' }
}

export const REQUEST_MARKER = '<!-- decision-approval-request -->'
// S4 9회 지적 3: 승인할 때 무엇이 바뀌었는지 보이게 — 라벨만으로 대상이 된 PR도 이 커밋의 바뀐 파일 전체를 적는다(최대 40개 + 나머지 개수)
// 댓글에 넣는 파일 이름: 코드 칸 안(@ 알림 없음), 백틱·줄바꿈 지움, '<'·'>'는 바꿔서 <!-- 표시 --> 위조 불가(10회 지적 — 표시는 contains()로 찾는 곳이 있음), 200자까지
export const safeName = (f) => String(f).replace(/[`\r\n]/g, '').replace(/</g, '‹').replace(/>/g, '›').slice(0, 200)
export function changedList(changed = []) {
  if (!changed.length) return ''
  const shown = changed.slice(0, 40).map((f) => `- \`${safeName(f)}\``).join('\n')
  return `\n바뀐 파일 ${changed.length}개:\n${shown}${changed.length > 40 ? `\n- …그 밖 ${changed.length - 40}개` : ''}`
}
// #1004(Lee 2026-11-24): 승인 안내가 Lee에게 실제로 닿고 바로 누를 수 있게 — 저장소 주인(Lee) 멘션 + 직접 링크(PR·Files changed의 Review 화면).
// 이 봇이 같은 커밋에 한 번만 남기는 기존 승인 요청 댓글을 그대로 쓴다(새 알림 장치 없음). 멘션은 저장소 주인 로그인(신뢰 입력)만, 파일 이름은 코드 칸이라 멘션 위조 불가.
// repo(owner/name)·PR 번호 형식이 틀리면 링크·멘션 없이 예전 문구 그대로(닫힌 방향).
export function approvalLinks(repo, pr) {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(String(repo ?? '')) || !/^[0-9]{1,9}$/.test(String(pr ?? ''))) return ''
  const url = `https://github.com/${repo}/pull/${pr}`
  return `\n@${repo.split('/')[0]} 직접 링크: ${url}/files (Review changes → Approve) · PR: ${url}`
}
export function requestText(sha, touched, reasons = ['결정 문서'], changed = [], links = '', opsWrites = []) {
  return `${REQUEST_MARKER}\nLee 승인 필요: 이 PR은 ${reasons.join('·')} 대상입니다${touched.length ? `(${touched.slice(0, 20).map((f) => `\`${safeName(f)}\``).join(', ')}${touched.length > 20 ? ' 등' : ''})` : ''}. ` +
    `내용을 확인하고 승인하시면 병합됩니다. 승인 전에는 자동 병합하지 않습니다.\n` +
    `승인 방법: GitHub 앱에서 이 PR을 열고 이 커밋(${sha.slice(0, 7)})에 "Approve" 리뷰. 댓글 승인은 인정하지 않습니다.` +
    links + opsScopeText(opsWrites) + changedList(changed)
}

// CLI (trusted master checkout in bot-pr-automerge.yml): files.json reviews.json comments.json sha
if (process.argv[1]?.endsWith('decision-approval-gate.mjs')) {
  const { readFileSync } = await import('node:fs')
  const [files, reviews, comments] = process.argv.slice(2, 5).map((p) => JSON.parse(readFileSync(p, 'utf8')))
  const sha = process.argv[5]
  // 선택 인자: 라벨 이름 목록 JSON(자리 6). 잠긴 화면 파일 목록은 master의 기존 잠금 파일에서 읽는다.
  const labels = process.argv[6] ? JSON.parse(readFileSync(process.argv[6], 'utf8')) : []
  // 선택 인자 7: {basePkg, headPkg, baseLock, headLock} JSON(package.json·lockfile이 바뀐 PR이면 병합 실행기가 기준·head 내용을 넣는다. 없으면 닫힌 실패)
  const depFiles = process.argv[7] ? JSON.parse(readFileSync(process.argv[7], 'utf8')) : {}
  let framePaths = []
  try { framePaths = approvedFramePaths(readFileSync(new URL('./test-desktop-baseline.mjs', import.meta.url), 'utf8')) } catch { /* 잠금 파일을 못 읽으면 닫힌 실패 */ process.exit(3) }
  // 인자 8: PR 작성자 로그인(병합 실행기가 넘김). 비어 있으면 leeApprovedAt이 승인 없음으로 본다(닫힌 실패, S4-4).
  const author = process.argv[8] ?? ''
  // 인자 9: PR 본문 파일, 인자 10: owner/repo — 입력 형식 유지(4대 보고 강제는 Lee 2026-11-21 폐지, 판정에 쓰지 않음).
  let body = ''
  try { if (process.argv[9]) body = readFileSync(process.argv[9], 'utf8') } catch { body = '' }
  // 인자 11: head 커밋이 만들어진 뒤 지난 분(병합 실행기가 넘김, 없으면 상한 없이 재확인만 — 조회 실패 재확인 상한 RETRY_LIMIT_MINUTES).
  const headAgeMinutes = process.argv[11] ? Number(process.argv[11]) : undefined
  // 판독 함수 소유 파일은 이 실행기의 신뢰 master 사본에서 읽는다(PR 사본 아님). 못 읽으면 null → 새 판독 함수는 검토 필요(닫힌 방향).
  const r = decisionApproval({ files, reviews, comments, sha, labels, framePaths, deps: depFiles, author, body, repo: process.argv[10] ?? '', headAgeMinutes, engineOwners: engineOwnersFromDisk() })
  if (r.retry) { console.log('정보 조회 실패 — 자동 재확인(대표 승인 요청 아님): ' + r.touched.slice(0, 5).join(', ')); process.exit(4) }
  if (!r.approved) console.log(requestText(sha, r.touched, r.reasons, r.changed, approvalLinks(process.argv[10], process.env.PR_NUMBER), r.opsWrites))
  process.exit(r.approved ? 0 : 3)
}
