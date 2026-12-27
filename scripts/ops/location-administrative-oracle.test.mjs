import assert from 'node:assert/strict'
import {administrativeBoundaryIssues,unconfirmedLocationJobs,boundaryGapJobs} from './location-administrative-oracle.mjs'
const jobs=[{id:22,location:'Bắc Ninh'},{id:45,location:'Hải Dương'}]
const location=(id,job_id,raw_address,lat,lng)=>({id,job_id,raw_address,lat,lng,point_kind:'exact',point_precision:'site',point_revision:1})  // 확정 좌표만 핀(Lee 2026-11-23) — 이 시험은 점이 원래 성 안인지를 보므로 확정 점으로 둔다
const rows=[location(8,22,'Bắc Ninh',21.1861,106.0763),location(19,45,'Hải Dương',20.9613,106.364)]
assert.deepEqual(administrativeBoundaryIssues(jobs,rows),[])
assert.ok(administrativeBoundaryIssues(jobs,[]).some(i=>i.reason==='missing_canonical_pin'))
const outside=rows.map(w=>({...w,lat:14.0583,lng:108.2772}))
assert.equal(administrativeBoundaryIssues(jobs,outside).filter(i=>i.reason==='outside_original_administrative_boundary').length,2,'원래 성 밖의 점은 계속 실패로 잡음')
console.log('administrative oracle: province containment and outside-province detection passed')
// 시 이름만 적힌 주소: 예전에는 시 대표점과 같은 좌표 말고는 전부 실패(#702·2026-11-11 MediaMart 37 Lý Thái Tổ 사례) — 원래 성 경계로 판정
const cityJob=[{id:22,location:'TP. Bắc Ninh'}]
assert.deepEqual(administrativeBoundaryIssues(cityJob,[{...rows[0],raw_address:'TP. Bắc Ninh',lat:21.18608,lng:106.07632}]),[],'시 대표점과 같은 점')
assert.deepEqual(administrativeBoundaryIssues(cityJob,[{...rows[0],raw_address:'Số 37 Đường Lý Thái Tổ, P. Võ Cường, TP. Bắc Ninh',lat:21.1676,lng:106.0674}]),[],'같은 시의 다른 점(번지 단위)도 원래 성 안이면 통과')
assert.ok(administrativeBoundaryIssues(cityJob,[{...rows[0],raw_address:'Số 37 Đường Lý Thái Tổ, TP. Bắc Ninh',lat:14.0583,lng:108.2772}]).some(i=>i.reason==='outside_original_administrative_boundary'),'시 이름 주소라도 성 밖 점은 실패')
console.log('administrative oracle: city-named addresses use the original province boundary')
// 2026-11-18 El Gaucho(vieclam24h): 통합 뒤 주소 "(…, Bình Dương cũ)" + 지역 TP.HCM — 위치 확인 서버와 같은 성 고르기(originalProvinceFor)
const oldJob=[{id:70,location:'TP.HCM'}]
const oldAddr='Hikari Bình Dương, Phường Bình Dương (Thành phố Thủ Dầu Một | Thị xã Tân Uyên, Bình Dương cũ)'
assert.deepEqual(administrativeBoundaryIssues(oldJob,[location(90,70,oldAddr,11.05904,106.68454)]),[],'"cũ"로 적힌 옛 성 안의 점은 통과')
assert.ok(administrativeBoundaryIssues(oldJob,[location(90,70,oldAddr,21.1810,106.0705)]).some(i=>i.reason==='outside_original_administrative_boundary'),'옛 성 밖 점은 실패')
console.log('administrative oracle: post-2025 "X cũ" addresses use the old province boundary')

// #990(2026-11-23): 확정 좌표(exact·gate)가 없고 대략(area)·미확인 줄만 있는 공개 공고는 핀이 없는 것이 정상(실패 아님) — 근무지 줄이 아예 없는 공고만 결함. 목록으로 근거를 남긴다.
{
 const pend=[{id:301,location:'Bắc Ninh'},{id:302,location:'Bắc Ninh'},{id:303,location:'Bắc Ninh'}]
 const rowsP=[{id:1,job_id:301,raw_address:'Bắc Ninh',lat:21.18,lng:106.07,point_kind:'area',point_precision:'ward',location_verified:false},{id:2,job_id:302,raw_address:'Bắc Ninh',lat:null,lng:null,point_kind:'unresolved'}]
 const iss=administrativeBoundaryIssues(pend,rowsP)
 assert.deepEqual(iss.map(i=>[i.jobId,i.reason]),[[303,'missing_canonical_pin']],'area·unresolved 줄만 있는 공고는 실패 아님, 줄이 없는 공고만 결함')
 assert.deepEqual(unconfirmedLocationJobs(pend,rowsP).map(j=>j.jobId),[301,302],'핀 없는 정상 보류 목록')
 assert.equal(unconfirmedLocationJobs(pend,rowsP)[0].rows[0].kind,'area','목록에 줄 종류가 근거로 나옴')
 // 확정 좌표가 있으면 보류 목록에 안 들어가고 경계 검사가 그대로 적용된다
 const confirmed=[{id:3,job_id:301,raw_address:'Bắc Ninh',lat:14.0583,lng:108.2772,point_kind:'exact',point_precision:'site',point_revision:1}]
 assert.ok(administrativeBoundaryIssues([pend[0]],confirmed).some(i=>i.reason==='outside_original_administrative_boundary'),'확정 좌표의 성 밖 검사는 그대로')
 assert.deepEqual(unconfirmedLocationJobs([pend[0]],confirmed),[])
}
console.log('administrative oracle: unconfirmed-location public jobs are reported, not failed')

// 2026-11-30 Lee A안: 지역 목록(성 여러 곳, "cũ" 없음)은 적힌 성 모두가 원래 성 후보 — 위치 확인 서버와 같은 originalProvincesFor
{
 const multi=[{id:80,location:'Bắc Ninh,Hà Nội,Lạng Sơn, +1'}]
 const rowM=(lat,lng)=>[location(91,80,'Bắc Ninh,Hà Nội,Lạng Sơn, +1',lat,lng)]
 assert.deepEqual(administrativeBoundaryIssues(multi,rowM(21.1100,106.0500)),[],'적힌 성 중 하나(Bắc Ninh) 안의 점은 통과')
 assert.ok(administrativeBoundaryIssues(multi,rowM(10.7626,106.6602)).some(i=>i.reason==='outside_original_administrative_boundary'),'적힌 성 모두 밖의 점은 실패')
}
console.log('administrative oracle: multi-province region lists accept a point inside any named province')

// 대표 2026-12-23: 공단·성을 적은 원문의 Google 확정 점은 단순화한 경계선 10km 안까지 실패가 아니라 따로 보고
{
 const parkJob=[{id:95,location:'KCN Nam Đình Vũ, Hải Phòng'}]
 const rowN=(source,lat,lng,raw='KCN Nam Đình Vũ, Hải Phòng')=>[{...location(95,95,raw,lat,lng),geocode_source:source}]
 const bad=(r)=>administrativeBoundaryIssues(parkJob,r).some(i=>i.reason==='outside_original_administrative_boundary')
 assert.ok(!bad(rowN('Google',20.8092351,106.8084733)),'Google 공단 점은 통과')
 // 공단 자체의 위치(gate)는 지금 성으로 합쳐진 옛 성 땅까지(대표 2026-12-25, 서버와 같은 parkWithinProvince) — 회사 점(exact)은 예전 그대로
 const merged=(kind,lat=20.605,lng=105.89)=>rowN('Google',lat,lng,'KCN Đồng Văn IV, Ninh Bình').map(r=>({...r,point_kind:kind}))
 assert.ok(!bad(merged('gate'))&&bad(merged('exact'))&&bad(merged('gate',10.7626,106.6602)),'옛 하남 공단 핀')
 // 관리자가 확정한 핀(#8450)도 공단이 적힌 글이면 합쳐진 옛 성 땅까지 — 다른 성 땅·공단 없는 주소는 그대로 실패
 const admin=(raw,lat=20.6289,lng=105.8753)=>rowN('admin_approved',lat,lng,raw)
 assert.ok(!bad(admin('KCN Đồng Văn 4, Ninh Bình'))&&bad(admin('KCN Đồng Văn 4, Ninh Bình',10.7626,106.6602))&&bad(admin('Phường Hoa Lư, Ninh Bình')),'관리자 확정 핀')
 // VietMap·Goong이 찾은 공단 핀도 같은 기준(#1828, 2026-12-25 실제 Vân Trung — 지금 박닌으로 합쳐진 옛 박장 땅). 다른 성 땅·회사 점(exact)은 그대로 실패
 const other=(kind,lat=21.2434032,lng=106.1296618)=>rowN('source_evidence',lat,lng,'kcn vân trung, Bắc Ninh').map(r=>({...r,point_kind:kind}))
 assert.ok(!bad(other('gate'))&&bad(other('exact'))&&bad(other('gate',10.7626,106.6602)),'Goong 공단 핀')
 assert.deepEqual(boundaryGapJobs(parkJob,rowN('Google',20.8092351,106.8084733)),[95],'근거 목록에 남음')
 assert.ok(bad(rowN('VietMap',20.8092351,106.8084733)),'Google이 아니면 그대로 실패')
 assert.ok(bad(rowN('Google',10.7626,106.6602)),'먼 점은 그대로 실패')
 assert.ok(bad(rowN('Google',20.8092351,106.8084733,'Đông Hải, Hải Phòng')),'공단이 없으면 그대로 실패')
}
console.log('administrative oracle: Google park points near the simplified outline are reported, not failed')
