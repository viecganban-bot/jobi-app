import {originalProvincesFor,areaContains,nearParkProvince,parkWithinProvince,ADMINISTRATIVE_AREAS} from '../../src/lib/administrativeArea.ts'
import {mentionsIndustrialPark} from '../../src/lib/industrialPark.ts'
import {sourcePoints} from './location-point-oracle.mjs'
// 도시 경계 자료가 없으면 전국 사각형 같은 것으로 대신하지 않고 original_boundary_unavailable로 실패한다.
// 방법 변경(#728 R2, 운영 검사 모순 해결): 예전에는 공개 지도의 메인·상세 핀을 여기서도 읽었으나 ① 메인 지도는 화면 안의 핀만 그리므로(homeMapClusters.ts) 기본 화면에서는 항상 0개 —
// 운영 실측: provider vietmap, 마커 0개, data-matched=0, 공고 23건 전부 missing_main_pin — ② 같은 일(원본↔캐시↔화면 핀 집합)을 점마다 지도를 옮겨 보는
// scripts/ops/map-summary-check.mjs(deploy-verify)가 이미 한다. 그래서 화면 핀 부분은 지우고(중복), 이 파일은 그 검사가 안 보는 '원래 행정구역 안인가'만 맡는다.
// 경계 기준은 원래 성(province) 경계다(Lee 2026-11-06 "원래 성 안", src/lib/administrativeArea.ts withinOriginalProvince). 시 대표점(trusted_city_representative)은
// 그 점 하나의 시 소속만 증명하는 자료라 다른 좌표의 경계 검사에 쓰면 전부 '밖'이 된다(#702, 2026-11-11 MediaMart 37 Lý Thái Tổ) — 같은 오류를 이 검사가 되풀이하고 있었다.
export function administrativeBoundaryIssues(jobs, locations, boundaryProvider=(text,job)=>originalProvincesFor(text,job.location)) {
 const issues=[]
 for(const job of jobs) {
  const source=sourcePoints(locations.filter(w=>String(w.job_id)===String(job.id)))
  // 확정 좌표가 없는 공개 공고(Lee 2026-11-23 지도 위치 절대 원칙, #990): 근무지 줄은 있으나 모두 대략(area)·미확인(unresolved)이면 핀이 없는 것이 정상이다(대략 위치로 핀을 채우지 않음,
  // 관리자 위치 확정 대기) — 실패가 아니라 unconfirmedLocationJobs로 따로 보고한다. 근무지 줄 자체가 없는 공개 공고만 실제 결함(missing_canonical_pin)이다.
  if(!source.length&&!locations.some(w=>String(w.job_id)===String(job.id)))issues.push({jobId:job.id,reason:'missing_canonical_pin'})
  for(const p of source) {
   const row=locations.find(w=>String(w.id)===String(p.workLocationId))
   // 성이 하나면 그 성, 원문이 성을 여러 곳 적고 가리지 않았으면 적힌 성 모두(위치 확인 서버와 같은 originalProvincesFor) — 그중 하나 안이면 통과.
   const provinces=[].concat(boundaryProvider(row?.raw_address||job.location,job)||[]).map(area=>area&&(area.parentKey?ADMINISTRATIVE_AREAS.find(a=>a.key===area.parentKey):area)).filter(Boolean)
   if(!provinces.length)issues.push({jobId:job.id,reason:'original_boundary_unavailable'})
   // 경계 지도 오차(대표 2026-12-23, 위치 확인 서버와 같은 기준): Google 확정 점이고 원문이 공단·성을 적었으면 그 성 경계선 10km 안까지는 실패가 아니라 boundaryGapJobs로 따로 보고한다
   // (서버가 저장 전에 Google 주소의 공단·성이 원문과 같은지 이미 봤고, 그 주소는 공개 칸에 없다).
   else if(!provinces.some(province=>areaContains(province,p))&&!boundaryGap(row,job,p))issues.push({jobId:job.id,reason:'outside_original_administrative_boundary',area:provinces[0].key})
  }
 }
 return issues
}

// 공단 자체의 위치(gate)는 서버가 쓴 공단 성 검사(parkWithinProvince — 지금 성으로 합쳐진 옛 성 땅 포함) 그대로 본다 — VietMap·Goong이 찾은 공단도 같다(#1828).
// 원문에 공단이 적힌 공고의 관리자 확정 핀(admin_approved)도 같은 기준이다(2026-12-26 #8450 'KCN Đồng Văn 4, Ninh Bình' — 지금 닌빈으로 합쳐진 옛 하남 땅). 다른 성에 찍히면 그대로 실패.
const boundaryGap=(row,job,p)=>!!row&&((row.geocode_source==='Google'&&nearParkProvince(row.raw_address||job.location,job.location,p))||((row.point_kind==='gate'||(row.geocode_source==='admin_approved'&&mentionsIndustrialPark(row.raw_address||job.location)))&&parkWithinProvince(row.raw_address||job.location,job.location,'',p)))
// 단순화한 경계 밖이지만 공단·성 기준으로 인정한 Google 점의 공고 번호(근거 출력용).
export function boundaryGapJobs(jobs, locations) {
 return jobs.filter(job=>{
  const own=locations.filter(w=>String(w.job_id)===String(job.id))
  return sourcePoints(own).some(p=>{
   const row=own.find(w=>String(w.id)===String(p.workLocationId))
   return !originalProvincesFor(row?.raw_address||job.location,job.location).some(a=>areaContains(a,p))&&boundaryGap(row,job,p)
  })
 }).map(job=>job.id)
}

// 핀 없는 정상 보류 목록(근거 출력용): 공개 공고 중 근무지 줄은 있으나 확정 좌표(exact·gate)가 하나도 없는 것과 그 줄의 종류·정확도.
export function unconfirmedLocationJobs(jobs, locations) {
 return jobs.filter(job=>!sourcePoints(locations.filter(w=>String(w.job_id)===String(job.id))).length&&locations.some(w=>String(w.job_id)===String(job.id)))
  .map(job=>({jobId:job.id,rows:locations.filter(w=>String(w.job_id)===String(job.id)).map(w=>({kind:w.point_kind,precision:w.point_precision??null,verified:!!w.location_verified}))}))
}
