// 커뮤니티 글·댓글·회사 평가 번역(대표 2026-12-27) — 공고 번역 실행기(job-translate.mjs)가 끝에 부른다. 번역·검사·다시 묻기 규칙은 같은 translateTexts 한 곳.
// 글 하나씩 따로 묻는다(한 글의 내용이 다른 글 번역에 섞이지 않게). 가려진 글·확인 안 된 평가는 번역하지 않는다. 글 내용은 로그에 남기지 않는다.
import { communityLines } from '../../src/lib/communityText.ts'
import { TRANSLATE_MAX_TRIES, TRANSLATE_VERSION, TR_LANGS } from '../../src/lib/jobTranslation.ts'

export const COMMUNITY_BUDGET = 'anthropic_translate_community'
const PER_RUN = 40

// 번역이 없거나(두 언어 중 하나라도) 원문·규칙 판이 바뀌었거나, 떨어진 줄을 다시 물을 수 있는 글 — 새 글부터
export const PENDING_SQL = `
  with src as (
    select 'post' as kind, id, created_at, array[title, body] as texts from public.community_posts where not hidden
    union all select 'comment', id, created_at, array[body] from public.community_comments where not hidden
    union all select 'review', id, created_at, array[headline, pros, cons, leave_reason, job_role] from public.community_company_reviews where not hidden and check_state = 'ok')
  select s.kind, s.id, s.texts, md5(array_to_string(s.texts, chr(10), '')) as hash,
         coalesce((select jsonb_object_agg(t.lang, jsonb_build_object('pairs', t.pairs, 'failed', t.failed)) from public.community_translations t
                    where t.kind = s.kind and t.ref_id = s.id and t.version = $1), '{}'::jsonb) as prev
    from src s
   where (select count(*) from public.community_translations t where t.kind = s.kind and t.ref_id = s.id and t.version = $1
            and t.source_hash = md5(array_to_string(s.texts, chr(10), ''))
            and not exists (select 1 from jsonb_each(t.failed) f where (f.value->>'n')::int < $2)) < 2
   order by s.created_at desc limit $3`

export async function translateCommunity(client, translateTexts, { dry = false } = {}) {
  const n = { target: 0, done: 0, failed: 0, calls: 0, inTok: 0, outTok: 0, rejected: 0, stop: '' }
  if (!(await client.query(`select to_regclass('public.community_translations') as t`)).rows[0]?.t) return { ...n, stop: 'no_table' }
  const { rows } = await client.query(PENDING_SQL, [TRANSLATE_VERSION, TRANSLATE_MAX_TRIES, PER_RUN])
  n.target = rows.length
  const reserve = dry ? async () => true : async () => (await client.query('select public.external_api_reserve($1) as ok', [COMMUNITY_BUDGET])).rows[0]?.ok === true
  for (const row of rows) {
    const texts = communityLines(row.texts)
    const of = (k) => Object.fromEntries(TR_LANGS.map((l) => [l, row.prev?.[l]?.[k] ?? {}]))
    let r
    try {
      r = await translateTexts(texts, { prev: of('pairs'), failed: of('failed'), reserve })
      n.calls += r.calls; n.inTok += r.inTok; n.outTok += r.outTok; n.rejected += r.rejected
    } catch (e) {
      const why = String(e?.message ?? '')
      if (why === 'budget_exhausted') { n.stop = 'budget'; break }
      n.failed++
      console.log(`커뮤니티 ${row.kind} 번역 못 함: ${why.slice(0, 40)}`)
      if (!/^(bad_|no_json|cut_off)/.test(why)) continue // 통신 장애는 세지 않고 다음 실행에 다시
      // 답 모양이 틀린 글은 횟수를 센다(같은 글이 한도를 계속 쓰지 않게)
      const prev = of('failed')
      r = { pairs: of('pairs'), fails: Object.fromEntries(TR_LANGS.map((l) => [l, Object.fromEntries(texts.map((t) => [t, { n: (prev[l][t]?.n ?? 0) + 1, r: 'answer' }]))])) }
    }
    n.done++
    if (dry) continue
    for (const l of TR_LANGS) {
      await client.query(`insert into public.community_translations (kind, ref_id, lang, pairs, source_hash, version, failed) values ($1, $2, $3, $4, $5, $6, $7)
        on conflict (kind, ref_id, lang) do update set pairs = excluded.pairs, source_hash = excluded.source_hash, version = excluded.version, failed = excluded.failed, updated_at = now()`,
      [row.kind, row.id, l, r.pairs[l], row.hash, TRANSLATE_VERSION, r.fails[l]])
    }
  }
  return n
}
