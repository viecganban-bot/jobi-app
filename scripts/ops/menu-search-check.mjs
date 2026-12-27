// Read-only composition check. Matching real postings will be checked after data accumulates.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { skipImages } from './skip-images.mjs'
import { mkdirSync, writeFileSync } from 'node:fs'
const base=process.env.BASE_URL||'http://localhost:4173'
const out=process.env.SCREENSHOT_DIR||'menu-search-proof'
mkdirSync(out,{recursive:true})
const browser=await chromium.launch()
const checks=[]
try {
 for(const width of [1366,390]) {
  const context=await browser.newContext({viewport:{width,height:width===390?844:900},isMobile:width===390,hasTouch:width===390,permissions:[]})
  await skipImages(context,new URL(base).origin)
  const page=await context.newPage()
  const errors=[];page.on('pageerror',e=>errors.push(e.message))
  // 메뉴 링크가 메인 주소 조건(duration·pledge)으로 가는지 본다(메인의 조건 칸은 Lee 2026-12-20 지시로 뺌).
  const verify=async (selected='',checked=false)=>{
   await page.waitForFunction(({selected,checked})=>{
    const p=new URL(location.href).searchParams
    return location.pathname==='/' && (p.get('duration')||'')===selected && (p.get('pledge')==='1')===checked
   },{selected,checked},{timeout:45000})
   assert.equal(await page.locator('#home-job-filters').count(),0,'home condition box removed')
  }
  const menu=async name=>{
   await page.getByRole('button',{name:'Mở danh mục Việc làm',exact:true}).hover()
   await page.getByRole('button',{name,exact:true}).click()
  }
  await page.goto(base+'/',{waitUntil:'domcontentloaded'})
  if(width===1366){
   await menu('Một ngày');await verify('Một ngày')
   await menu('Có cam kết hợp đồng / BHXH');await verify('',true)
  }else {
   await page.goto(base+'/?duration='+encodeURIComponent('Một ngày'),{waitUntil:'domcontentloaded'})
   await verify('Một ngày')
  }
  await page.screenshot({path:out+`/viewport-${width}.png`})
  {
   if(width===390) {
    // 모바일 필터 칸은 첫 화면 아래(약 1660px)에 있다. Playwright 자동 스크롤은 칸을 옮겨 놓고도 그 자리에서 고정 머리줄·nav·하단 탭이 칸을 가린다고 판정해
    // 30초 반복 실패했다(#1480, 지금 운영 화면에서 칸 한가운데는 가려지지 않음). 칸을 화면 가운데로 옮기고 스크롤이 멈춘 뒤, 칸 한가운데의 실제 마우스 클릭으로 누른다 —
    // 브라우저가 그 좌표를 직접 판정하므로 가려져 있으면 클릭이 칸에 닿지 않아 아래 salary-ticket 검증이 그대로 실패한다(DOM click()은 쓰지 않음).
    const chip=page.getByRole('button',{name:'Mức lương',exact:true})
    await chip.evaluate(el=>el.scrollIntoView({block:'center',inline:'center',behavior:'instant'}))
    await page.waitForFunction(()=>new Promise(resolve=>{
     const chipEl=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()==='Mức lương')
     const at=()=>`${scrollY}|${Math.round(chipEl.getBoundingClientRect().y)}`
     let last=at(),still=0
     const tick=()=>{const now=at();still=now===last?still+1:0;last=now;still>=10?resolve(true):requestAnimationFrame(tick)}
     requestAnimationFrame(tick)
    }),null,{timeout:15000})
    const box=await chip.boundingBox()
    await page.mouse.click(box.x+box.width/2,box.y+box.height/2)
   }
   if(width!==390 && await page.locator('.hmx-bar').count()>0) {
    // 대표 2026-12-25: PC 지도 조건 줄은 월급 한 칸 + 근무 형태 칸(최대 월급 칸은 뺌 — "월급은 하나").
    const min=page.getByRole('combobox',{name:'Lương tối thiểu',exact:true}),type=page.getByRole('combobox',{name:'Hình thức làm việc',exact:true})
    await min.selectOption('8000000');await type.selectOption('full_time')
    assert.equal(await min.inputValue(),'8000000');assert.equal(await type.inputValue(),'full_time')
    await page.locator('.hmx-bar').screenshot({path:out+`/salary-${width}.png`})
   } else {
   const ticket=page.locator('.salary-ticket')
    const fontSizes=await ticket.evaluate(el=>({
     title:getComputedStyle(el.querySelector('.hme-block__head')).fontSize,
     labels:[...el.querySelectorAll('.salary-ticket__amounts strong, .salary-ticket__footer button')].map(node=>getComputedStyle(node).fontSize)
    }))
    assert.ok(fontSizes.labels.every(size=>size===fontSizes.title),'all salary labels use the title font size')
    const salary=ticket.getByRole('button',{name:'15M+',exact:true})
    await salary.click();await salary.click()
    assert.equal(await salary.getAttribute('aria-pressed'),'true')
    assert.equal(await ticket.locator('.salary-ticket__header').count(),0,'no duplicate dark salary heading')
    assert.equal(await ticket.getByText('MỨC LƯƠNG MONG MUỐN',{exact:true}).count(),0)
    for(const name of ['Lương ngày / giờ','Thỏa thuận','Tất cả mức lương']) {
     const button=ticket.getByRole('button',{name,exact:true})
     await button.click();await button.click();assert.equal(await button.getAttribute('aria-pressed'),'true')
     assert.equal(await salary.getAttribute('aria-pressed'),'false')
    }
    await ticket.screenshot({path:out+`/salary-all-${width}.png`})
    await ticket.getByRole('button',{name:'Lương ngày / giờ',exact:true}).click()
    await ticket.getByRole('button',{name:'← Lương tháng',exact:true}).click()
    assert.equal(await salary.getAttribute('aria-pressed'),'true','return to last selected monthly amount')
    await ticket.getByRole('button',{name:'8M+',exact:true}).click()
    await ticket.screenshot({path:out+`/salary-${width}.png`})
   }
   if(width===390) await page.getByRole('button',{name:'Đóng bộ lọc',exact:true}).click()
   else {await menu('Việc làm theo khu vực');await page.waitForURL('**/viec-lam/khu-vuc')}
  }
  assert.deepEqual(errors,[])
  checks.push({width,ok:true,scope:'menu route, salary ticket'})
  await context.close()
 }
}finally {await browser.close();writeFileSync(out+'/result.json',JSON.stringify({base,checks},null,2))}
console.log(JSON.stringify(checks))
