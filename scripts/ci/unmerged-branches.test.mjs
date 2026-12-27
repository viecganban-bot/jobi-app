// unmerged-branches.sh 시험(#946 S1-ALERT-1): compare 조회가 실패한 미병합 브랜치가 목록에서 조용히 빠지지 않아야 한다.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const dir = mkdtempSync(join(tmpdir(), 'ub-'))
writeFileSync(join(dir, 'gh'), `#!/usr/bin/env bash
case "$2" in
  *compare/master...bad) exit 1 ;;
  *compare/master...ok) printf '3\\t2999-01-01T00:00:00Z\\n' ;;
  *compare/master...old) printf '2\\t2000-01-01T00:00:00Z\\n' ;;
  *) printf '0\\t\\n' ;;
esac
`)
chmodSync(join(dir, 'gh'), 0o755)
try {
  const r = spawnSync('bash', ['scripts/ci/unmerged-branches.sh'], {
    input: 'master\nok\nbad\nold\nmerged\nsame\n',
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, REPO: 'o/r', SINCE: '2026-01-01T00:00:00Z', OPEN_HEADS: '', MERGED_HEADS: 'merged' },
  })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /`ok` — master보다 커밋 3개 앞섬/)
  assert.match(r.stdout, /`bad` — ⚠ 확인 불가/, '조회 실패 브랜치가 목록에서 빠지면 안 된다')
  assert.match(r.stderr, /::warning::브랜치 bad/)
  assert.doesNotMatch(r.stdout, /`old`|`merged`|`same`|`master`/)
  console.log('unmerged-branches: 통과')
} finally { rmSync(dir, { recursive: true, force: true }) }
