#!/usr/bin/env node
// Lee 2026-12-04 「프로세스 통합 및 강제화」 B: 세션을 끝내려 할 때 실행 가능한 미완료 항목이 있으면 막는다(CLAUDE.md 「작업 종료 게이트」를 문서가 아니라 훅으로 강제).
// Stop 훅: 판정은 scripts/ci/work-group.mjs stop-gate 한 곳(작업 큐·병합 봇과 같은 판정기). 실행 가능 항목 → 종료 코드 2 + 목록(stderr)을 Claude에게 돌려준다.
// 무한 반복 방지: 같은 세션에서 3번 막은 뒤에는 통과시키고, 그때 남은 항목을 보고에 적어야 한다(대기 사유 표시 방법은 아래 안내에 있음).
// 조회 실패(gh 없음·네트워크·권한)는 위험 판정이 아니다 — 막지 않는다.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

let input = {}
try { input = JSON.parse(readFileSync(0, 'utf8') || '{}') } catch { process.exit(0) }
const root = process.env.CLAUDE_PROJECT_DIR || process.cwd()
const script = join(root, 'scripts/ci/work-group.mjs')
if (!existsSync(script)) process.exit(0)

const counterFile = join(tmpdir(), `jobi-stop-gate-${String(input.session_id ?? 'x').replace(/[^\w-]/g, '')}.count`)
let count = 0
try { count = Number(readFileSync(counterFile, 'utf8')) || 0 } catch { /* 처음 */ }

const r = spawnSync(process.execPath, [script, 'stop-gate'], { cwd: root, encoding: 'utf8', timeout: 60000 })

if (r.status !== 2) process.exit(0)
if (count >= 3) {
  process.stderr.write('[작업 종료 게이트] 같은 세션에서 3번 막았으므로 이번에는 통과합니다. 남은 실행 가능 항목을 최종 보고에 그대로 적으세요.\n')
  process.exit(0)
}
try { writeFileSync(counterFile, String(count + 1)) } catch { /* 기록 실패는 무시 */ }
process.stderr.write(`[작업 종료 게이트] 실행 가능한 미완료 항목이 있어 끝낼 수 없습니다(${count + 1}/3):\n${String(r.stdout).trim()}\n` +
  '→ 먼저 실행하세요. 막힌 항목(대표 승인·검사·병합·예약·외부 실행 대기)만 이슈 체크리스트에 `(대기: 대표|검사|병합|예약|외부 #번호)`로 표시하면 종료가 허용됩니다.\n')
process.exit(2)
