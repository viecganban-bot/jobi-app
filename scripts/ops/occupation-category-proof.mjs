// Read-only production acceptance. Uses real public jobs, never inserts test postings.
import {chromium} from 'playwright'
import {readFileSync,mkdirSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {skipImages} from './skip-images.mjs'
import '../ts-extensionless-register.mjs'
const {mainCardJobs}=await import('../../src/lib/mainJobCards.ts')
const base=process.env.BASE_URL||'https://www.viecganban.vn'
const src=readFileSync('src/lib/supabase.ts','utf8')
const db=src.match(/https:\/\/[a-z0-9]+\.supabase\.co/)[0]
const anon=src.match(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/)[0]
const res=await fetch(db+'/rest/v1/local_jobs?select=id,title,category,occupation_code,salary,salary_period&active=eq.true&admin_hidden=eq.false',{headers:{apikey:anon}})
assert.equal(res.status,200)
const jobs=await res.json()
for(const j of jobs){
 const mapped=await fetch(db+'/rest/v1/rpc/category_for_occupation',{method:'POST',headers:{apikey:anon,'Content-Type':'application/json'},body:JSON.stringify({p_code:j.occupation_code})})
 assert.equal(mapped.status,200,'live category function exposed for public code lookup')
 const official=await mapped.json()
 // 2026-11-01(20261101200000 category_for_job): 코드 5(업무 미기재 가게)는 확인된 업종 종류로 음식점·판매점 칸이 될 수 있다.
 const allowed=j.occupation_code==='5'?[official,'am_thuc_do_uong','quan_ly_ban_hang']:[official]
 assert.ok(allowed.includes(j.category),`live saved category agrees with official code (#${j.id} ${j.occupation_code} → ${j.category})`)
}
const expected=jobs.filter(j=>j.category==='san_xuat_xay_dung').map(j=>'sb-'+j.id)
assert.ok(expected.length<=100,'검색 화면 한 쪽(100개)을 넘음 — 쪽을 넘겨 가며 확인하도록 고쳐야 함')
assert.ok(expected.length,'existing real production jobs available for menu verification')
// 메인 목록은 급여 금액이 없는 공고(thỏa thuận 등)를 뺀다 — 화면과 같은 함수로 메인에 나와야 할 공고를 정한다. 업종 검색 화면은 전부 확인한다.
const texts=await fetch(db+'/rest/v1/rpc/public_job_texts',{method:'POST',headers:{apikey:anon,'Content-Type':'application/json'},body:JSON.stringify({p_ids:expected.map(id=>Number(id.slice(3)))})})
assert.equal(texts.status,200,'public job texts')
const textOf=new Map((await texts.json()).map(t=>[t.id,t.description]))
const onMain=mainCardJobs(jobs.filter(j=>expected.includes('sb-'+j.id)).map(j=>({id:'sb-'+j.id,salary:j.salary,salaryPeriod:j.salary_period,description:textOf.get(j.id)??''}))).map(j=>j.id)
assert.ok(onMain.length,'real production jobs with a salary available for main list verification')
console.log('메인에서 빠지는 공고(급여 금액 없음):',expected.filter(id=>!onMain.includes(id)).join(', ')||'없음')
mkdirSync('app-smoke-screens',{recursive:true})
const browser=await chromium.launch()
const checks=[]
try{
 let target
 for(const width of [1366,390]){
  const ctx=await browser.newContext({viewport:{width,height:width===390?844:900},isMobile:width===390,hasTouch:width===390,permissions:[]})
  await skipImages(ctx,new URL(base).origin)
  const page=await ctx.newPage()
  if(width===1366){
   await page.goto(base+'/viec-lam/tim-kiem',{waitUntil:'domcontentloaded'})
   await page.getByRole('button',{name:'Mở danh mục Việc làm',exact:true}).hover()
   const link=page.getByRole('button',{name:'Nhà máy / Sản xuất / KCN',exact:true})
   await link.waitFor({state:'visible'})
   await page.screenshot({path:'app-smoke-screens/category-menu-pc.png'})
   await link.click()
   await page.waitForURL(url=>url.searchParams.get('cat')==='san_xuat_xay_dung')
   target=page.url()
  }else await page.goto(new URL(target,base).href,{waitUntil:'domcontentloaded'})
  for(const id of onMain)await page.locator(`[data-job-id="${id}"]`).first().waitFor({state:'attached',timeout:45000})
  assert.equal(new URL(page.url()).searchParams.get('cat'),'san_xuat_xay_dung')
  // Also show the plain industry search page so the captured result cards are readable without the map.
  await page.goto(base+'/viec-lam/tim-kiem?cat=san_xuat_xay_dung&pageSize=100',{waitUntil:'domcontentloaded'})
  for(const id of expected)await page.locator(`.jc[data-job-id="${id}"]`).waitFor({state:'visible',timeout:45000})
  const ids=await page.locator('.jc[data-job-id]').evaluateAll(els=>els.map(e=>e.dataset.jobId))
  assert.deepEqual([...new Set(ids)].sort(),[...expected].sort())
  await page.screenshot({path:`app-smoke-screens/category-results-${width}.png`,fullPage:true})
  checks.push({width,ids,url:page.url(),ok:true})
  await ctx.close()
 }
}finally{await browser.close();writeFileSync('occupation-category-proof.json',JSON.stringify({base,checks},null,2))}
console.log(JSON.stringify(checks))
