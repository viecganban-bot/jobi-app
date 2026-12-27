import { createClient } from '@supabase/supabase-js'
import { bearerToken, isAdmin, tokenUser } from './keyring.js'

const SUPABASE_URL = process.env.SUPABASE_URL || 'https://edhuesdnuxlbcfephutq.supabase.co'
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY


function runtimeDependencies(token) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('Server authentication configuration is incomplete')
  }

  const callerClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const adminClient = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  return {
    async verifyCaller(accessToken) {
      return tokenUser(adminClient, accessToken)
    },
    async banUser(userId, suspended) {
      const attributes = suspended ? { ban_duration: '876000h' } : { ban_duration: 'none' }
      const { error } = await adminClient.auth.admin.updateUserById(userId, attributes)
      if (error) throw error
    },
    async setDatabaseStatus(userId, status, reason) {
      const { error } = await callerClient.rpc('admin_set_account_status', {
        target_user_id: userId,
        next_status: status,
        reason,
      })
      if (error) throw error
    },
  }
}


const SECTION_CODES = ['01','02','03','04','05','06','07']
const BENEFIT_CODES = ['shuttle_bus','dormitory','meal_provided','fuel','housing','attendance','productivity']
const pickScope = (v) => (v && typeof v === 'object' && (v.scope === 'common' || v.scope === 'reused') ? v.scope : 'job')   // src/lib/adminPicks.ts pickScope와 같은 뜻
const lineKey = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()

// 관리자 결정 목록은 페이지(100건)·검색으로 본다(대표 2026-12-17 #1633 보완 ①) — 쌓인 건수와 관계없이 모든 결정을 찾아 수정·해제할 수 있게.
const DECISION_PAGE=100
const likeText=(q)=>q.replace(/[\\%_]/g,(c)=>'\\'+c)
// 자동 적용 중인 공통 칸 결정 전부(건수 제한 없이 1000건씩) — 못 정한 줄 목록·예전 칸 해제 여부 판단에 쓴다(예전: 최근 500건만 봄).
async function allCommonLinePicks(client) {
  const out=[]
  for(let from=0;;from+=1000) {
    const {data,error}=await client.from('job_ai_suggestions').select('job_id,field,evidence,value,status,created_at')
      .eq('model','lee').eq('field','line_kind').eq('value->>scope','common')
      .order('created_at',{ascending:false}).order('job_id',{ascending:true}).range(from,from+999)
    if(error) throw error
    out.push(...(data||[]))
    if(!data||data.length<1000) return out
  }
}
// 공고 번호 없는 관리자 결정(대표 2026-12-18 #1633 최종 수정 「공통 분류 결정과 개별 공고 분리」): 예전 관리자 칸(detail_line_kinds 'lee')의 수정·해제는
// 어떤 공고에도 붙이지 않고 결정 자체를 기존 비공개 표 research_artifacts(이 종류, 줄 이름 = 줄 열쇠)에 남긴다 — src/lib/adminPicks.ts DECISION_ARTIFACT_KIND와 같은 값.
// 지금 상태는 payload, 지난 상태는 meta.history에 쌓는다(지우지 않음). 예전 칸 표는 지우거나 바꾸지 않는다(바꾸면 그 줄을 쓴 공고 전부가 다시 만들어짐).
// 다시 만드는 공고는 없다 — 그 뒤 판정되는 공고에만 쓰인다(detail-fill·ai-classify·새 등록이 공통 결정과 같은 모양으로 읽음).
const DECISION_ARTIFACT_KIND='admin-line-pick'
async function allDecisionArtifacts(client) {
  const out=[]
  for(let from=0;;from+=1000) {
    const {data,error}=await client.from('research_artifacts').select('name,payload,meta').eq('kind',DECISION_ARTIFACT_KIND).order('name').range(from,from+999)
    if(error) throw error
    out.push(...(data||[]))
    if(!data||data.length<1000) return out
  }
}
async function writeDecision(client,{line,legacy,release,code,now}) {
  const key=lineKey(line)
  const {data:had,error}=await client.from('research_artifacts').select('payload,meta').eq('kind',DECISION_ARTIFACT_KIND).eq('name',key).maybeSingle()
  if(error) throw error
  const prev=had?.payload??null
  const section=release?(prev?.section??legacy?.section):code
  const payload={line,line_key:key,section,released:release,at:now,by:'lee'}
  const history=[...(Array.isArray(had?.meta?.history)?had.meta.history:[]),...(prev?[prev]:[{line:legacy?.example??line,section:legacy?.section??null,released:false,at:legacy?.decided_at??null,by:'lee',from:'detail_line_kinds'}])]
  const {error:writeError}=await client.from('research_artifacts').upsert({kind:DECISION_ARTIFACT_KIND,name:key,payload,meta:{history}},{onConflict:'kind,name'})
  if(writeError) throw writeError
  return payload
}

async function handleLinePicks(req,res,adminClient) {
  if (req.method === 'GET') {
    const params=new URLSearchParams(String(req.url||'').split('?')[1]||'')
    const page=Math.min(100000,Math.max(0,Number.parseInt(params.get('page')||'0',10)||0))
    const q=String(params.get('q')||'').trim().slice(0,200)
    const onlyCommon=params.get('scope')==='common'
    const {data:jobs,error} = await adminClient.from('local_jobs')
      .select('id,title,ocr_check').in('origin',['crawler','admin']).order('id',{ascending:false}).limit(200)
    if(error) throw error
    const {data:kinds,error:kindError}=await adminClient.from('detail_line_kinds').select('line_key,section,example,decided_by,decided_at')
    if(kindError) throw kindError
    // 관리자 결정 기록(대표 2026-12-17 관리자 분류 재사용): 이번 공고만 / 다음 공고에도 / 해제 — 기존 기록 표 job_ai_suggestions(model 'lee')
    const common=await allCommonLinePicks(adminClient)
    const latestCommon=new Map()
    for(const p of common) if(!latestCommon.has(lineKey(p.evidence))) latestCommon.set(lineKey(p.evidence),p)
    // 공고 번호 없는 결정(예전 칸의 수정·해제)도 같은 공통 결정 — 줄마다 가장 최근 것이 이긴다(src/lib/adminPicks.ts adminLineKinds와 같은 순서)
    const jobless=new Map((await allDecisionArtifacts(adminClient)).map(a=>[a.name,a.payload||{}]))
    const ms=(v)=>Date.parse(String(v??''))||0
    const latestOf=(k)=>{
      const p=latestCommon.get(k), d=jobless.get(k)
      if(d&&(!p||ms(d.at)>=ms(p.created_at))) return {released:d.released===true,jobless:true}
      return p?{released:p.status==='rejected',jobless:false}:null
    }
    const releasedLegacy=new Set([...latestCommon.keys(),...jobless.keys()].filter(k=>latestOf(k)?.released))
    const known = new Set((kinds||[]).map(k=>k.line_key).filter(k=>!releasedLegacy.has(k)))
    const jobIds=(jobs||[]).map(j=>j.id)
    const {data:own,error:ownError}=jobIds.length
      ? await adminClient.from('job_ai_suggestions').select('job_id,evidence,status').eq('model','lee').in('job_id',jobIds) : {data:[],error:null}
    if(ownError) throw ownError
    const pending=[]
    for(const job of jobs||[]) for(const line of job.ocr_check?.detail_fill?.unclassified||[]) {
      if(typeof line !== 'string' || !line.trim() || known.has(lineKey(line))) continue
      if((own||[]).some(p=>p.job_id===job.id&&p.evidence===line&&p.status!=='rejected')) continue   // 이 공고에서 정함(다시 만들기 대기)
      pending.push({jobId:job.id,title:job.title,line})
    }
    // 결정 목록: 한 페이지 100건(최근 순), 줄 글자 검색(q), 자동 적용 중인 공통 결정만 보기(scope=common)
    let query=adminClient.from('job_ai_suggestions').select('job_id,field,evidence,value,status,created_at')
      .eq('model','lee').in('field',['line_kind',...BENEFIT_CODES])
    if(q) query=query.ilike('evidence',`%${likeText(q)}%`)
    if(onlyCommon) query=query.eq('value->>scope','common').neq('status','rejected')
    const {data:picks,error:pickError}=await query.order('created_at',{ascending:false}).order('job_id',{ascending:true})
      .range(page*DECISION_PAGE,page*DECISION_PAGE+DECISION_PAGE)   // 한 건 더 받아 다음 페이지 여부
    if(pickError) throw pickError
    const shown=(picks||[]).slice(0,DECISION_PAGE)
    const titleIds=[...new Set(shown.map(p=>p.job_id))]
    const {data:titled,error:titleError}=titleIds.length
      ? await adminClient.from('local_jobs').select('id,title').in('id',titleIds) : {data:[],error:null}
    if(titleError) throw titleError
    const titles=new Map((titled||[]).map(j=>[j.id,j.title]))
    const decisions=shown.map(p=>({
      jobId:p.job_id,title:titles.get(p.job_id)??null,line:p.evidence,field:p.field,
      code:p.field==='line_kind'?p.value?.section:p.field,scope:pickScope(p.value),released:p.status==='rejected',at:p.created_at,legacy:false}))
    // 예전에 고른 칸(detail_line_kinds 'lee' — 다음 공고에도 적용되던 것): 같은 페이지·검색으로 보여 준다. 공고 번호 없이(jobId null) 결정 자체를 수정·해제한다
    // (POST legacy — 공고에 붙이지 않음). 지금 상태는 공고 번호 없는 결정(있으면)이 정한다. 공고에 붙은 공통 결정이 더 최근이면 그 결정 줄이 목록에 있으므로 뺀다.
    const needle=q.toLowerCase()
    const legacyAll=(kinds||[]).filter(k=>k.decided_by==='lee'&&latestOf(k.line_key)?.jobless!==false&&(!needle||String(k.example).toLowerCase().includes(needle)))
      .map(k=>{const d=jobless.get(k.line_key); return {k,code:d?.section??k.section,released:d?.released===true,at:d?.at??k.decided_at??null}})
      .filter(r=>!onlyCommon||!r.released)
      .sort((a,b)=>String(b.at??'').localeCompare(String(a.at??''))||String(a.k.line_key).localeCompare(String(b.k.line_key)))
    for(const r of legacyAll.slice(page*DECISION_PAGE,(page+1)*DECISION_PAGE))
      decisions.push({jobId:null,title:null,line:r.k.example,field:'line_kind',code:r.code,scope:'common',released:r.released,at:r.at,legacy:true})
    const decisionPage={page,size:DECISION_PAGE,q,scope:onlyCommon?'common':'all',
      more:(picks||[]).length>DECISION_PAGE||legacyAll.length>(page+1)*DECISION_PAGE}
    // 중복 의심(Lee 2026-11-07): 회사는 같은데 일·위치를 확정 못 한 새 공고 — 같은 게시판에서 「중복 아님/중복」만 고른다.
    const {data:suspects,error:dupError}=await adminClient.from('local_jobs')
      .select('id,title,company,duplicate_of,duplicate_reason').eq('duplicate_status','suspect').order('id',{ascending:false}).limit(100)
    if(dupError) throw dupError
    const otherIds=[...new Set((suspects||[]).map(d=>d.duplicate_of).filter(Boolean))]
    const {data:others,error:otherError}=otherIds.length
      ? await adminClient.from('local_jobs').select('id,title,company').in('id',otherIds) : {data:[],error:null}
    if(otherError) throw otherError
    const byId=new Map((others||[]).map(o=>[o.id,o]))
    const duplicates=(suspects||[]).map(d=>({jobId:d.id,title:d.title,company:d.company,reason:d.duplicate_reason,
      other:byId.get(d.duplicate_of)?{jobId:d.duplicate_of,title:byId.get(d.duplicate_of).title,company:byId.get(d.duplicate_of).company}:null}))
    // 결정이 끝난 중복(비공개) 번호 — 관리자 공고 목록이 '처리 필요'에서 빼는 데 쓴다(대표 2026-12-26). 브라우저는 중복 칸을 직접 읽지 못한다.
    const {data:decided,error:decidedError}=await adminClient.from('local_jobs').select('id').eq('duplicate_status','duplicate').eq('active',false).order('id',{ascending:false}).limit(1000)
    if(decidedError)return res.status(500).json({error:decidedError.message})
    return res.status(200).json({pending,duplicates,decidedDuplicates:(decided||[]).map(d=>d.id),decisions,decisionPage})
  }
  if(req.method === 'POST' && req.body?.action === 'duplicate-decision') {
    const {jobId,decision}=req.body||{}
    // 관리자 중복 게시판 3가지(대표 2026-12-18): keep_new 신규 유지(신규 공개 뒤 기존 비공개) / duplicate 기존 유지(신규 제외) / not_duplicate 중복 아님(모두 유지) — 판정·처리는 DB 함수 하나
    if(!Number.isSafeInteger(jobId)||!['keep_new','not_duplicate','duplicate'].includes(decision))
      return res.status(400).json({error:'Invalid selection'})
    const {data,error:decideError}=await adminClient.rpc('job_duplicate_decide',{p_job:jobId,p_decision:decision})
    if(decideError) return res.status(409).json({error:decideError.message||'Không thể lưu'})
    return res.status(200).json({ok:true,jobId,result:data})
  }
  const action=req.body?.action
  if(req.method !== 'POST' || (action !== 'line-pick' && action !== 'line-pick-release'))
    return res.status(400).json({error:'Invalid action'})
  // 관리자 분류 재사용(대표 2026-12-17): 결정은 모두 기존 기록 표 job_ai_suggestions(model 'lee')에 남긴다 — 칸은 field 'line_kind'(value.section), 복리후생은 번호표 이름.
  //  value.scope: 'job'(기본, 이번 공고에만) / 'common'(다음 공고에도 — 같은 표현만, src/lib/adminPicks.ts). 해제 = status 'rejected'(기록 남김). 수정·해제도 시각을 새로 적는다
  //  (그 공고 하나만 다시 만들기, fill-scope adminPickChangedSql). 공통 결정을 새로 정해도 이미 만들어진 다른 공고를 한꺼번에 다시 만들지 않는다.
  //  예전처럼 detail_line_kinds에 'lee'를 새로 쓰지 않는다(그 표가 바뀌면 그 줄을 쓴 공고 전부가 다시 만들어진다). 예전 'lee' 줄은 그대로 쓰이고, 공통 결정·해제가 덮는다.
  const {line,code}=req.body||{}
  const legacyOnly=req.body?.legacy===true&&req.body?.jobId==null   // 공고 번호 없는 예전 관리자 칸 — 결정 자체를 고친다(대표 2026-12-18 #1633 최종 수정)
  const jobId=req.body?.jobId, scope=req.body?.scope??'job'
  const field=action==='line-pick-release'?req.body?.field:(SECTION_CODES.includes(code)?'line_kind':code)
  if((!legacyOnly&&!Number.isSafeInteger(jobId))||typeof line!=='string'||!line.trim()||line.length>2000||!['job','common'].includes(scope)||
    (action==='line-pick'&&(typeof code!=='string'||(!SECTION_CODES.includes(code)&&!BENEFIT_CODES.includes(code))))||
    (action==='line-pick-release'&&field!=='line_kind'&&!BENEFIT_CODES.includes(field))||
    (legacyOnly&&field!=='line_kind'))   // 예전 칸 결정은 상세요강 칸(01~07) 결정뿐이다(복리후생 결정은 늘 공고 원문 근거와 함께 공고에 붙음)
    return res.status(400).json({error:'Invalid selection'})
  const {data:legacy,error:legacyError}=await adminClient.from('detail_line_kinds')
    .select('line_key,section,example,decided_by,decided_at').eq('line_key',lineKey(line)).maybeSingle()
  if(legacyError) throw legacyError
  const now=new Date().toISOString()
  // 공고와 독립된 결정 저장: 다시 만드는 공고 없음·검사 신호 예약 없음(공고 표·기록 표에 쓰지 않는다)
  const decideJobless=async(release)=>{
    const d=await writeDecision(adminClient,{line,legacy,release,code,now})
    return res.status(200).json({ok:true,jobId:null,code:release?null:code,field:'line_kind',scope:'common',released:release,section:d.section,decided_by:'lee',rebuild_required:false})
  }
  if(legacyOnly) {
    if(legacy?.decided_by!=='lee') return res.status(404).json({error:'Decision not found'})   // 예전 관리자 칸이 아닌 줄(AI 칸·없는 줄)은 이 길로 정하지 않는다
    return decideJobless(action==='line-pick-release')
  }
  const {data:job,error}=await adminClient.from('local_jobs')
    .select('id,ocr_check,source_text,ocr_text,benefit_tags').eq('id',jobId).maybeSingle()
  if(error) throw error
  if(!job) return res.status(404).json({error:'Job not found'})
  const {data:own,error:ownError}=await adminClient.from('job_ai_suggestions')
    .select('field,value,status').eq('job_id',jobId).eq('evidence',line).eq('model','lee')
  if(ownError) throw ownError
  const decided=(own||[]).length>0||legacy?.decided_by==='lee'
  if(action==='line-pick-release') {
    const mine=(own||[]).find(p=>p.field===field)
    // 이 공고의 결정이 없고 예전 관리자 칸만 있으면 그 결정 자체를 해제한다(공고에 붙이지 않음 — 대표 2026-12-18)
    if(!mine&&field==='line_kind'&&legacy?.decided_by==='lee') return decideJobless(true)
    if(!mine) return res.status(404).json({error:'Decision not found'})
    const row={job_id:jobId,field,evidence:line,value:mine.value,role:null,model:'lee',status:'rejected',created_at:now}
    const {error:writeError}=await adminClient.from('job_ai_suggestions').upsert(row,{onConflict:'job_id,field,evidence'})
    if(writeError)throw writeError
  } else {
    // 새로 고르기는 아직 못 정한 줄만, 수정은 이미 정한 줄(이 공고의 결정 또는 예전 'lee' 줄)만.
    const unclassified=job.ocr_check?.detail_fill?.unclassified||[]
    if(!unclassified.includes(line)&&!decided)return res.status(409).json({error:'Line is no longer pending'})
    if(field!=='line_kind') {
      const source=[job.source_text,job.ocr_text].filter(Boolean).join('\\n')
      if(!source.includes(line))return res.status(409).json({error:'Evidence not in original source'})
    }
    // 같은 줄의 다른 결정(칸↔복리후생을 바꾼 수정)은 해제로 남긴다 — 한 줄에 관리자 결정은 하나.
    for(const p of (own||[]).filter(p=>p.field!==field&&p.status!=='rejected')) {
      const {error:offError}=await adminClient.from('job_ai_suggestions').upsert({job_id:jobId,field:p.field,evidence:line,value:p.value,role:null,model:'lee',status:'rejected',created_at:now},{onConflict:'job_id,field,evidence'})
      if(offError)throw offError
    }
    // R7: 판정 칸(ocr_check)은 DB 소유자 계정만 쓴다 — 서버 키로 공고 표를 고치지 않고 결정만 기록한다. 반영은 아래 검사 신호로 도는 작업(DB 소유자):
    //  칸 = detail-fill이 그 공고를 원문에서 다시 만듦 / 복리후생 = ai-classify의 관리자 선택 반영(lee-benefit-picks, status 'suggested'만 집음).
    //  AI 제안 줄(같은 근거)이 먼저 있어도 관리자 값으로 바꾼다(AI 쓰기는 model <> 'lee' 조건이라 반대로는 못 덮는다).
    const row=field==='line_kind'
      ?{job_id:jobId,field,evidence:line,value:{section:code,scope},role:null,model:'lee',status:'applied_by_lee',created_at:now}
      :{job_id:jobId,field,evidence:line,value:{scope},role:null,model:'lee',status:'suggested',created_at:now}
    const {error:writeError}=await adminClient.from('job_ai_suggestions').upsert(row,{onConflict:'job_id,field,evidence'})
    if(writeError)throw writeError
  }
  // ocr_check/번호표 수정만으로는 local_jobs 입력 트리거가 작동하지 않으므로 검사 신호를 명시적으로 예약한다.
  const {error:queueError}=await adminClient.from('job_signal_queue')
    .upsert({workflow:'job-ocr-check.yml',requested_at:new Date().toISOString()},{onConflict:'workflow'})
  if(queueError)throw queueError
  return res.status(200).json({ok:true,jobId,code:action==='line-pick'?code:null,field,scope,released:action==='line-pick-release',decided_by:'lee',rebuild_required:true})   // 칸 번호·복리후생 모두 검사 작업이 반영(#1171 B단계 2차)
}

export function createAdminUsersHandler(injectedDependencies) {
  return async function adminUsersHandler(req, res) {
    const isLinePick = req.url?.includes('operation=line-picks') || req.body?.action === 'line-pick' || req.body?.action === 'line-pick-release' || req.body?.action === 'duplicate-decision'
    if (!isLinePick && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' })

    const token = bearerToken(req)
    if (!token) return res.status(401).json({ error: 'Authentication required' })

    const { userId, status, reason = '' } = req.body || {}
    if (!isLinePick && (typeof userId !== 'string' || !userId || !['active', 'suspended'].includes(status) || typeof reason !== 'string')) {
      return res.status(400).json({ error: 'Invalid request' })
    }

    let deps
    try {
      deps = injectedDependencies || runtimeDependencies(token)
      const caller = await deps.verifyCaller(token)
      if (!isAdmin(caller)) {
        return res.status(403).json({ error: 'Admin access required' })
      }

      if (isLinePick) {
        const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {auth:{persistSession:false,autoRefreshToken:false}})
        return await handleLinePicks(req,res,admin)
      }
      const suspended = status === 'suspended'
      await deps.banUser(userId, suspended)
      try {
        await deps.setDatabaseStatus(userId, status, reason.trim())
      } catch (databaseError) {
        await deps.banUser(userId, !suspended).catch(() => undefined)
        throw databaseError
      }
      return res.status(200).json({ ok: true, status })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Operation failed'
      const statusCode = message === 'Invalid access token' ? 401 : 500
      return res.status(statusCode).json({ error: message })
    }
  }
}

export default createAdminUsersHandler()
