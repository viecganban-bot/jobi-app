// Real handler with the DB boundary enforcing the live R7 rule: service_role
// cannot modify ocr_check. Choices are recorded and regeneration is queued separately.
// 관리자 분류 재사용(대표 2026-12-17): 이번 공고만(기본)·다음 공고에도·수정·해제 — 결정은 기존 기록 표 job_ai_suggestions(model 'lee')에만 쓴다.
// #1633 보완(대표 2026-12-17): 결정 목록은 건수 제한 없이 페이지·검색으로, 공고 번호 없는 예전 관리자 칸도 수정·해제.
// #1633 최종 수정(대표 2026-12-18): 공고 번호 없는 결정은 어떤 공고에도 붙이지 않고 결정 자체(research_artifacts admin-line-pick)를 고친다.
import assert from 'node:assert/strict'
import {mock} from 'node:test'

const line='E2E original line'
type Row=Record<string,unknown>
const writes:{table:string;value:Row}[]=[]
const tables:Record<string,Row[]>={local_jobs:[],detail_line_kinds:[],job_ai_suggestions:[],job_signal_queue:[],research_artifacts:[]}
let suggestions:Row[]=[]
let legacyKind:Row|null=null
let unclassified=[line]
const job123=()=>({id:123,origin:'crawler',title:'Tin 123',source_text:line,ocr_check:{detail_fill:{unclassified}}})
const rowsOf=(table:string):Row[]=>{
  if(table==='job_ai_suggestions') return suggestions
  if(table==='local_jobs') return [job123(),...tables.local_jobs]
  if(table==='detail_line_kinds') return [...(legacyKind?[legacyKind]:[]),...tables.detail_line_kinds]
  return tables[table]
}
// PostgREST 모양 경로(a->b->>c)를 행에서 읽는다
const at=(r:Row,path:string):unknown=>path.split(/->>?/).reduce<unknown>((v,k)=>v==null?v:(v as Row)[k],r)
const service={from(table:string) {
  const tests:((r:Row)=>boolean)[]=[]
  const orders:[string,boolean][]=[]
  let window:[number,number]|null=null
  const run=()=>{
    let rows=rowsOf(table).filter(r=>tests.every(t=>t(r)))
    rows=[...rows].sort((a,b)=>{for(const [k,asc] of orders){const x=String(at(a,k)??''),y=String(at(b,k)??'');const c=typeof at(a,k)==='number'?(at(a,k) as number)-(at(b,k) as number):x.localeCompare(y);if(c)return asc?c:-c}return 0})
    return window?rows.slice(window[0],window[1]+1):rows
  }
  const builder={
    select() {return builder},
    eq(k:string,v:unknown) {tests.push(r=>at(r,k)===v);return builder},
    neq(k:string,v:unknown) {tests.push(r=>at(r,k)!==v);return builder},
    in(k:string,vs:unknown[]) {tests.push(r=>vs.includes(at(r,k)));return builder},
    ilike(k:string,p:string) {const needle=p.slice(1,-1).replace(/\\(.)/g,'$1').toLowerCase();tests.push(r=>String(at(r,k)??'').toLowerCase().includes(needle));return builder},
    filter(k:string,op:string,v:string) {assert.equal(op,'cs');const want=JSON.parse(v) as unknown[];tests.push(r=>{const got=at(r,k);return Array.isArray(got)&&want.every(w=>got.includes(w))});return builder},
    order(k:string,o?:{ascending?:boolean}) {orders.push([k,o?.ascending!==false]);return builder},
    limit(n:number) {window=[0,n-1];return builder},
    range(a:number,b:number) {window=[a,b];return builder},
    async maybeSingle() {return {data:run()[0]??null,error:null}},
    then(resolve:(v:unknown)=>void) {resolve({data:run(),error:null})},
    async upsert(value:Row,opt?:{onConflict?:string}) {
      writes.push({table,value})
      if(table==='job_ai_suggestions') {
        suggestions=suggestions.filter(r=>!(r.job_id===value.job_id&&r.field===value.field&&r.evidence===value.evidence))
        suggestions.push(value)
      }
      if(table==='research_artifacts') {
        assert.equal(opt?.onConflict,'kind,name')
        tables.research_artifacts=tables.research_artifacts.filter(r=>!(r.kind===value.kind&&r.name===value.name))
        tables.research_artifacts.push(structuredClone(value))
      }
      return {error:null}
    },
    update() {return {async eq() {return {error:{message:'job_rule_R7: ocr_text/ocr_check는 기계만 쓸 수 있음'}}}}},
  }
  return builder
}}
mock.module('@supabase/supabase-js',{namedExports:{createClient:()=>service}})
const {createAdminUsersHandler}=await import('./_lib/admin-users.js')
const request={method:'POST',url:'/api/admin?action=users&operation=line-picks',
  headers:{authorization:'Bearer unit-test-session'},body:{action:'line-pick',jobId:123,line,code:'02'} as Row}
function response() {
  return {statusCode:0,body:null as unknown,status(code:number){this.statusCode=code;return this},json(value:unknown){this.body=value;return this}}
}
const admin=createAdminUsersHandler({verifyCaller:async()=>({app_metadata:{role:'admin'}})})
const post=async(body:Row)=>{const r=response();await admin({...request,body},r);return r}
const strip=(v:Row)=>{const {created_at,...rest}=v;assert.match(String(created_at),/^\d{4}-/,'결정 시각을 새로 적음(수정·해제도)');return rest}

// ① 칸 선택 — 기본은 이번 공고에만. detail_line_kinds(모든 공고에 퍼지는 표)에는 쓰지 않는다.
{
  const res=await post(request.body)
  assert.equal(res.statusCode,200,JSON.stringify(res.body))
  assert.deepEqual(writes.map(x=>x.table),['job_ai_suggestions','job_signal_queue'])
  assert.deepEqual(strip(writes[0].value),{job_id:123,field:'line_kind',evidence:line,value:{section:'02',scope:'job'},role:null,model:'lee',status:'applied_by_lee'})
  assert.equal((writes[1].value as {workflow:string}).workflow,'job-ocr-check.yml')
  assert.equal((res.body as {rebuild_required:boolean}).rebuild_required,true)
  assert.equal((res.body as {scope:string}).scope,'job')
}
// 관리자 아님 → 쓰지 않음
{
  const forbidden=response()
  await createAdminUsersHandler({verifyCaller:async()=>({app_metadata:{role:'seeker'}})})(request,forbidden)
  assert.equal(forbidden.statusCode,403)
  assert.equal(writes.length,2,'non-admin must not write choices or signals')
}
// ② 다음 공고에도 — 명시해야만 common. 잘못된 범위는 거부.
{
  writes.length=0; suggestions=[]
  const res=await post({...request.body,scope:'common'})
  assert.equal(res.statusCode,200)
  assert.deepEqual((writes[0].value as {value:Row}).value,{section:'02',scope:'common'})
  assert.equal((await post({...request.body,scope:'all'})).statusCode,400,'목록 밖 범위 거부')
}
// ③ 수정: 이미 정한 줄(목록에서 빠진 뒤에도)을 다른 칸으로 — 새 값·새 시각. 칸→복리후생으로 바꾸면 예전 결정은 해제로 남김.
{
  unclassified=[]   // 다시 만들어져 더 이상 못 정한 줄이 아님
  writes.length=0
  const res=await post({...request.body,code:'07',scope:'common'})
  assert.equal(res.statusCode,200,'이미 정한 줄은 고칠 수 있음(예전: 409 Already selected)')
  assert.deepEqual((writes[0].value as {value:Row}).value,{section:'07',scope:'common'})
  writes.length=0
  const toBenefit=await post({...request.body,code:'fuel',scope:'job'})
  assert.equal(toBenefit.statusCode,200)
  assert.deepEqual(writes.map(w=>[w.value.field,w.value.status]),[['line_kind','rejected'],['fuel','suggested'],[undefined,undefined]],'예전 칸 결정은 해제로 남기고 복리후생 결정을 새로')
  assert.equal(writes[2].table,'job_signal_queue')
  assert.equal((await post({...request.body,line:'khác',code:'02'})).statusCode,409,'정하지 않은 다른 줄은 못 정한 줄이 아니면 거부')
}
// ④ 해제 — 지우지 않고 status 'rejected'(+시각). 없는 결정은 404.
{
  writes.length=0
  const res=await post({action:'line-pick-release',jobId:123,line,field:'fuel'})
  assert.equal(res.statusCode,200,JSON.stringify(res.body))
  assert.deepEqual(strip(writes[0].value),{job_id:123,field:'fuel',evidence:line,value:{scope:'job'},role:null,model:'lee',status:'rejected'})
  assert.equal((res.body as {released:boolean}).released,true)
  assert.equal((await post({action:'line-pick-release',jobId:123,line,field:'dormitory'})).statusCode,404)
  // 예전 관리자 칸(detail_line_kinds 'lee')의 해제: 그 표를 지우거나 바꾸지 않고 공통 해제 기록을 남긴다
  legacyKind={line_key:'e2e original line',section:'05',decided_by:'lee'}
  writes.length=0
  const old=await post({action:'line-pick-release',jobId:123,line,field:'line_kind'})
  assert.equal(old.statusCode,200)
  assert.equal(writes[0].table,'job_ai_suggestions','detail_line_kinds는 건드리지 않음')
  assert.deepEqual((writes[0].value as {value:Row}).value,{section:'07',scope:'common'},'이 공고의 결정(앞에서 고친 값)이 있으면 그것을 해제')
  suggestions=[]; writes.length=0
  // 이 공고의 결정이 없으면 예전 칸 결정 자체를 해제한다 — 공고 123에 붙이지 않음·다시 만들기 신호 없음(대표 2026-12-18 #1633 최종 수정)
  const legacyOnly=await post({action:'line-pick-release',jobId:123,line,field:'line_kind'})
  assert.equal(legacyOnly.statusCode,200)
  assert.deepEqual(writes.map(w=>w.table),['research_artifacts'])
  const {at:releasedAt,...state}=(writes[0].value as {payload:Row}).payload
  assert.match(String(releasedAt),/^\d{4}-/)
  assert.deepEqual([writes[0].value.kind,writes[0].value.name,state],['admin-line-pick','e2e original line',{line,line_key:'e2e original line',section:'05',released:true,by:'lee'}])
  assert.equal((legacyOnly.body as Row).jobId,null)
  legacyKind=null; tables.research_artifacts=[]
}
// ⑤ 복리후생 선택: 원문 근거가 있어야 하고, 반영은 검사 작업(status 'suggested')
{
  unclassified=[line]; suggestions=[]; writes.length=0
  const benefit=await post({...request.body,code:'fuel'})
  assert.equal(benefit.statusCode,200,JSON.stringify(benefit.body))
  assert.deepEqual(writes.map(x=>x.table),['job_ai_suggestions','job_signal_queue'],'benefit choice is recorded, not written to local_jobs')
  assert.deepEqual(strip(writes[0].value),{job_id:123,field:'fuel',value:{scope:'job'},evidence:line,role:null,model:'lee',status:'suggested'})
  assert.equal((await post({...request.body,line:'khác',code:'fuel'})).statusCode,409,'line not pending is refused')
}
// ⑥ #1633 보완 ①: 결정이 500건을 넘어도 모두 조회·수정·해제 — 한 페이지 100건, 검색(q), 자동 적용 중인 공통만(scope=common)
const get=async(query='')=>{const r=response();await admin({method:'GET',url:'/api/admin?action=users&operation=line-picks'+query,headers:request.headers,body:{}},r);assert.equal(r.statusCode,200,JSON.stringify(r.body));return r.body as {pending:Row[];decisions:Row[];decisionPage:{page:number;size:number;more:boolean}}}
// 결정이 끝난 중복 번호(대표 2026-12-26): 중복으로 결정된 비공개 공고만 — 결정 전 의심·공개 중은 넣지 않는다(처리 필요에 남음)
tables.local_jobs=[{id:501,active:false,duplicate_status:'duplicate'},{id:502,active:false,duplicate_status:'suspect'},{id:503,active:true,duplicate_status:'duplicate'}]
assert.deepEqual((await get()).decidedDuplicates,[501])
tables.local_jobs=[]
{
  const ts=(i:number)=>new Date(Date.UTC(2026,11,1)+i*60000).toISOString()
  const old='Được nghỉ lễ theo quy định'
  // 가장 오래된 기록 = 예전 관리자 칸(detail_line_kinds 'lee')의 공통 해제. 그 뒤로 650건이 쌓였다(예전 코드는 최근 500건만 봐서 해제를 놓쳤다).
  suggestions=[{job_id:1,field:'line_kind',evidence:old,value:{section:'05',scope:'common',legacy:true},role:null,model:'lee',status:'rejected',created_at:ts(0)}]
  for(let i=1;i<=650;i++) suggestions.push({job_id:1000+i,field:i%5===0?'meal_provided':'line_kind',evidence:`Dòng chung số ${String(i).padStart(4,'0')}`,
    value:i%5===0?{scope:'common'}:{section:'02',scope:i%3===0?'job':'common'},role:null,model:'lee',status:i%7===0?'rejected':(i%5===0?'suggested':'applied_by_lee'),created_at:ts(i)})
  suggestions.push({job_id:1,field:'line_kind',evidence:'AI chọn',value:{section:'02'},role:null,model:'claude-haiku-5-5',status:'suggested',created_at:ts(700)})
  tables.detail_line_kinds=[{line_key:'duoc nghi le theo quy dinh',section:'05',example:old,decided_by:'lee',decided_at:'2026-11-01T00:00:00Z'}]
  unclassified=[old]
  const first=await get()
  assert.deepEqual(first.pending.map(p=>p.line),[old],'500건 넘게 지난 해제도 읽음 — 해제된 예전 칸의 줄은 다시 고를 수 있음')
  assert.equal(first.decisions.length,100); assert.equal(first.decisionPage.more,true)
  const seen=new Set<string>()
  for(let page=0;;page++) {
    const r=await get(`&page=${page}`)
    for(const d of r.decisions) {assert.ok(!seen.has(`${d.jobId}|${d.field}|${d.line}`),'페이지끼리 겹치지 않음');seen.add(`${d.jobId}|${d.field}|${d.line}`)}
    if(!r.decisionPage.more) {assert.equal(page,6,'651건 = 7페이지');break}
  }
  assert.equal(seen.size,651,'관리자 결정 651건 전부 조회(AI 기록은 빠짐)')
  const found=await get('&q='+encodeURIComponent('số 0001'))
  assert.deepEqual(found.decisions.map(d=>[d.jobId,d.line,d.scope]),[[1001,'Dòng chung số 0001','common']],'가장 오래된 공통 결정도 검색으로 찾음')
  assert.equal((await get('&q=%25')).decisions.length,0,'검색 글자 %는 글자 그대로(전부 맞음 아님)')
  const onlyCommon=await get('&scope=common')
  assert.ok(onlyCommon.decisions.length===100&&onlyCommon.decisions.every(d=>d.scope==='common'&&!d.released),'자동 적용 중인 공통 결정만')
  let all=0; for(let page=0;;page++){const r=await get(`&scope=common&page=${page}`);all+=r.decisions.length;if(!r.decisionPage.more)break}
  assert.equal(all,suggestions.filter(r=>r.model==='lee'&&(r.value as Row).scope==='common'&&r.status!=='rejected').length,'공통 적용 중 결정 전부(500건 넘음)')
  assert.ok(all>400)
  // 500건 밖(가장 오래된) 공통 결정의 수정·해제
  const oldest=found.decisions[0]
  writes.length=0
  assert.equal((await post({action:'line-pick',jobId:oldest.jobId,line:oldest.line,code:'07',scope:'common'})).statusCode,404,'공고가 없으면 거부(시험 공고 1001은 공고 표에 없음)')
  tables.local_jobs=[{id:1001,origin:'crawler',title:'Tin 1001',source_text:String(oldest.line),ocr_check:{detail_fill:{line_keys:[]}}}]
  assert.equal((await post({action:'line-pick',jobId:1001,line:oldest.line,code:'07',scope:'common'})).statusCode,200)
  assert.equal((await post({action:'line-pick-release',jobId:1001,line:oldest.line,field:'line_kind'})).statusCode,200)
  const after=(await get('&q='+encodeURIComponent('số 0001'))).decisions[0]
  assert.deepEqual([after.code,after.released],['07',true],'수정 뒤 해제까지 반영')
  tables.detail_line_kinds=[]; tables.local_jobs=[]
}
// ⑦ #1633 최종 수정(대표 2026-12-18): 공고 번호가 없는 예전 관리자 칸(detail_line_kinds 'lee')은 어떤 공고에도 붙이지 않고 결정 자체를 수정 → 재수정 → 해제
//    관련 없는 공고 변경 0건·다시 만들기 신호 0건·해제한 결정의 새 공고 재사용 0건·예전 칸 표 그대로·AI 부르기 없음(이 API는 AI를 부르지 않음)
{
  const {adminLineKinds,decisionArtifactPicks,DECISION_ARTIFACT_KIND}=await import('../src/lib/adminPicks.ts')
  suggestions=[{job_id:50,field:'line_kind',evidence:'Dòng riêng tin 50',value:{section:'03',scope:'job'},role:null,model:'lee',status:'applied_by_lee',created_at:'2026-12-01T00:00:00Z'}]
  unclassified=[]; tables.research_artifacts=[]
  const lines={a:'Được nghỉ chủ nhật',b:'Có xe đưa đón ca đêm',c:'Ưu tiên biết tiếng Hàn'}
  const key=(l:string)=>l.normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/đ/g,'d').replace(/Đ/g,'D').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
  tables.detail_line_kinds=[
    {line_key:key(lines.a),section:'05',example:lines.a,decided_by:'lee',decided_at:'2026-10-01T00:00:00Z'},
    {line_key:key(lines.b),section:'07',example:lines.b,decided_by:'lee',decided_at:'2026-10-02T00:00:00Z'},
    {line_key:key(lines.c),section:'02',example:lines.c,decided_by:'lee',decided_at:'2026-10-03T00:00:00Z'},
    {line_key:'ai line',section:'02',example:'AI line',decided_by:'ai',decided_at:'2026-10-03T00:00:00Z'}]
  // 900 = 가장 최근 공고(그 줄 없음), 50 = 줄 c를 쓴 공고
  tables.local_jobs=[{id:900,origin:'crawler',title:'Tin 900',ocr_check:{detail_fill:{line_keys:['khac']}}},{id:50,origin:'admin',title:'Tin 50',ocr_check:{detail_fill:{line_keys:[key(lines.c)]}}}]
  const snapshot=()=>JSON.stringify({jobs:tables.local_jobs,job123:job123(),suggestions,kinds:tables.detail_line_kinds,queue:tables.job_signal_queue})
  const before=snapshot()
  const listed=(await get()).decisions.filter(d=>d.legacy)
  assert.deepEqual(listed.map(d=>[d.line,d.jobId,d.code]).sort(),[[lines.a,null,'05'],[lines.b,null,'07'],[lines.c,null,'02']].sort(),'예전 칸은 공고 번호 없이(줄을 쓴 공고가 있어도) 결정으로 보임')
  const base=Object.fromEntries(tables.detail_line_kinds.map(k=>[k.line_key,{section:k.section,by:k.decided_by}])) as Parameters<typeof adminLineKinds>[0]
  const picksNow=()=>[...suggestions,...decisionArtifactPicks(tables.research_artifacts)] as never
  const kindNow=(l:string)=>adminLineKinds(base,picksNow(),null,`Tin mới\n${l}`)[key(l)]
  const decision=(l:string)=>tables.research_artifacts.find(r=>r.kind===DECISION_ARTIFACT_KIND&&r.name===key(l)) as {payload:Row;meta:{history:Row[]}}|undefined
  const onlyDecisionWrites=(what:string)=>{
    assert.deepEqual(writes.map(w=>w.table),['research_artifacts'],`${what}: 결정 자체만 씀 — 공고 표·공고 기록 표·다시 만들기 신호 없음`)
    assert.equal(snapshot(),before,`${what}: 관련 없는 공고·기록 변경 0건, 예전 칸 표 그대로`)
  }
  assert.deepEqual(kindNow(lines.a),{section:'05',by:'lee'},'처음: 새 공고에 예전 칸 적용')
  // 수정 05 → 03
  writes.length=0
  const m1=await post({action:'line-pick',jobId:null,legacy:true,line:lines.a,code:'03',scope:'job'})
  assert.equal(m1.statusCode,200,JSON.stringify(m1.body))
  assert.deepEqual([(m1.body as Row).jobId,(m1.body as Row).scope,(m1.body as Row).rebuild_required],[null,'common',false],'공고 번호 없음·공통 결정·다시 만드는 공고 없음')
  onlyDecisionWrites('수정')
  assert.deepEqual(kindNow(lines.a),{section:'03',by:'lee'},'수정한 값이 새 공고에 쓰임')
  assert.deepEqual(decision(lines.a)!.meta.history.map(h=>[h.section,h.released]),[['05',false]],'지난 상태(예전 칸)를 기록으로 남김')
  // 재수정 03 → 06
  writes.length=0
  assert.equal((await post({action:'line-pick',jobId:null,legacy:true,line:lines.a,code:'06'})).statusCode,200)
  onlyDecisionWrites('재수정')
  assert.deepEqual(kindNow(lines.a),{section:'06',by:'lee'})
  // 해제
  writes.length=0
  const rel=await post({action:'line-pick-release',jobId:null,legacy:true,line:lines.a,field:'line_kind'})
  assert.equal(rel.statusCode,200,JSON.stringify(rel.body))
  onlyDecisionWrites('해제')
  assert.equal(kindNow(lines.a),undefined,'해제 뒤 새 공고는 그 결정을 쓰지 않음(예전 칸도 쓰지 않음)')
  assert.deepEqual(decision(lines.a)!.meta.history.map(h=>[h.section,h.released]),[['05',false],['03',false],['06',false]],'수정·재수정 기록이 지워지지 않고 쌓임')
  assert.deepEqual([decision(lines.a)!.payload.section,decision(lines.a)!.payload.released],['06',true])
  // 해제한 결정은 목록에 해제로 남고(공고 번호 없음), 자동 적용 중만 보기에서는 빠짐
  const a1=(await get('&q='+encodeURIComponent('chủ nhật'))).decisions
  assert.deepEqual(a1.map(d=>[d.jobId,d.code,d.released,d.legacy]),[[null,'06',true,true]])
  assert.equal((await get('&scope=common&q='+encodeURIComponent('chủ nhật'))).decisions.length,0)
  // 다시 정하기(해제 뒤 재수정)도 결정 자체로
  writes.length=0
  assert.equal((await post({action:'line-pick',jobId:null,legacy:true,line:lines.a,code:'04'})).statusCode,200)
  onlyDecisionWrites('해제 뒤 다시 정하기')
  assert.deepEqual(kindNow(lines.a),{section:'04',by:'lee'})
  // 줄 c는 공고 50이 쓰지만 결정은 공고 50에 붙지 않는다(관련 없는 최신 공고 900에도 안 붙음)
  writes.length=0
  assert.equal((await post({action:'line-pick-release',jobId:null,legacy:true,line:lines.c,field:'line_kind'})).statusCode,200)
  onlyDecisionWrites('줄을 쓴 공고가 있는 예전 칸 해제')
  assert.equal(kindNow(lines.c),undefined)
  // 공고 번호를 주고 해제해도(그 공고 자기 결정 없음) 예전 칸 해제는 결정 자체로 — 공고에 붙이지 않음
  writes.length=0
  assert.equal((await post({action:'line-pick-release',jobId:50,line:lines.b,field:'line_kind'})).statusCode,200)
  onlyDecisionWrites('공고 번호와 함께 온 예전 칸 해제')
  assert.equal(kindNow(lines.b),undefined)
  // 공고 50의 자기 결정(이번 공고만)은 그대로 이긴다 — 공통 결정이 공고 하나의 결정을 덮지 않음
  assert.deepEqual(adminLineKinds({},picksNow(),50,'Dòng riêng tin 50')[key('Dòng riêng tin 50')],{section:'03',by:'lee'})
  // 거부: 예전 관리자 칸이 아닌 줄(AI 칸)·없는 줄 → 404(결정 없음), 예전 칸을 복리후생으로·예전 칸 표시 없이 번호 없음 → 400(잘못된 요청)
  writes.length=0
  assert.equal((await post({action:'line-pick-release',jobId:null,legacy:true,line:'AI line',field:'line_kind'})).statusCode,404)
  assert.equal((await post({action:'line-pick',jobId:null,legacy:true,line:'Không có',code:'02'})).statusCode,404)
  assert.equal((await post({action:'line-pick',jobId:null,legacy:true,line:lines.b,code:'fuel'})).statusCode,400)
  assert.equal((await post({action:'line-pick',jobId:null,line:lines.b,code:'02'})).statusCode,400,'예전 칸 표시 없이 번호 없으면 거부')
  assert.equal(writes.length,0,'거부한 요청은 아무것도 쓰지 않음')
  assert.equal(snapshot(),before,'전 과정에서 공고·공고 기록·예전 칸 표·신호 변경 0건')
  tables.detail_line_kinds=[]; tables.local_jobs=[]; tables.research_artifacts=[]
}
// 같은 게시판의 중복 결정(대표 2026-12-18): 신규 유지·기존 유지·중복 아님 3가지만 받고(그 밖은 DB를 부르기 전에 거부), 줄 고르기 기록은 건드리지 않는다
{
  const before=writes.length
  for(const decision of ['merge','publish_all','',null]) assert.equal((await post({action:'duplicate-decision',jobId:123,decision})).statusCode,400,`목록 밖 중복 결정 거부: ${decision}`)
  assert.equal((await post({action:'duplicate-decision',jobId:'123',decision:'keep_new'})).statusCode,400,'공고 번호 모양 확인')
  assert.equal(writes.length,before,'거부한 중복 결정은 아무것도 쓰지 않음')
}
console.log('admin line picks: scope job(default)/common, modify, release(no delete), R7 respected, non-admin denied, 500+ paged/search, jobless legacy decision modify/re-modify/release without any job')
