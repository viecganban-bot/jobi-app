// Administrative approximations are resolver inputs only. Public maps read the
// resulting canonical job_work_locations row, never this reference dataset.
import { ADMINISTRATIVE_CITY_REPRESENTATIVES } from '../data/administrativeCityRepresentatives'
import { ORIGINAL_PROVINCES } from '../data/originalProvinceBoundaries'
import { normalizePlaceText } from './locationCandidateMatch'
import { findIndustrialPark, findNumberedPark, parkWordsOf } from './industrialPark'
import { PROVINCE_ALIASES_BY_KEY } from './provinceNames.mjs'
import { VN_MERGED_WARDS } from '../data/vnMergedWards'
export interface AdministrativeArea {
 key:string; aliases:string[]; lat:number; lng:number
 geometry:{type:string;coordinates:unknown}; proofType?:string; parentKey?:string
}
type Position=number[]
function ringContains(ring:Position[], lat:number,lng:number):boolean {
 let inside=false
 for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
  const [x,y]=ring[i], [px,py]=ring[j]
  if ((y>lat)!==(py>lat) && lng<(px-x)*(lat-y)/(py-y)+x) inside=!inside
 }
 return inside
}
// The original-province polygons are simplified Natural Earth ADM1 outlines (Bắc Ninh: 38 points), which cut
// real border land: KCN Yên Phong mở rộng (Yên Trung, Bắc Ninh) sits ~0.8 km outside the simplified edge.
// Points within this distance of the outline count as inside (Lee 2026-11-06, Google place #5438 rejected as "outside").
export const BOUNDARY_TOLERANCE_M=2000
function metersToSegment(lat:number,lng:number,a:Position,b:Position):number {
 const k=111320, c=Math.cos(lat*Math.PI/180)
 const ax=(a[0]-lng)*k*c, ay=(a[1]-lat)*k, bx=(b[0]-lng)*k*c, by=(b[1]-lat)*k
 const dx=bx-ax, dy=by-ay, len=dx*dx+dy*dy
 const t=len?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/len)):0
 return Math.hypot(ax+t*dx, ay+t*dy)
}
function nearRing(ring:Position[], lat:number,lng:number, meters:number):boolean {
 for(let i=0,j=ring.length-1;i<ring.length;j=i++) if(metersToSegment(lat,lng,ring[j],ring[i])<=meters)return true
 return false
}
export function areaContains(area:AdministrativeArea, point:{lat:number;lng:number}, meters=BOUNDARY_TOLERANCE_M):boolean {
 if(!Number.isFinite(point.lat)||!Number.isFinite(point.lng))return false
 if(area.proofType==='trusted_city_representative' && (Math.abs(point.lat-area.lat)>1e-8||Math.abs(point.lng-area.lng)>1e-8))return false
 const polygons=(area.geometry.type==='Polygon'?[area.geometry.coordinates]:area.geometry.coordinates) as Position[][][]
 if(polygons.some(rings=>ringContains(rings[0],point.lat,point.lng)&&!rings.slice(1).some(r=>ringContains(r,point.lat,point.lng))))return true
 return polygons.some(rings=>nearRing(rings[0],point.lat,point.lng,meters))
}
// 성 별칭은 policy/province-names.json 한 곳(크롤러 job_quality.py와 공유, #1380 C·#1388)에서 받는다. 경계·대표점은 경계 자료 그대로.
export const ADMINISTRATIVE_AREAS:typeof ORIGINAL_PROVINCES=ORIGINAL_PROVINCES.map(p=>({...p,aliases:PROVINCE_ALIASES_BY_KEY.get(p.key)??[]}))
export function administrativeArea(text:string):AdministrativeArea|null {
 const normalized=' '+normalizePlaceText(text)+' '
 const matches=ADMINISTRATIVE_AREAS.filter(a=>a.aliases.some(alias=>normalized.includes(' '+alias+' ')))
 if(matches.length!==1)return null
 let area=matches[0]
 const cities=ADMINISTRATIVE_CITY_REPRESENTATIVES.filter(c=>c.aliases.some(alias=>normalized.includes(' '+alias+' ')))
 if(cities.length>1)return null
 if(cities.length===1) {
  if(cities[0].parentKey!==area.key)return null
  area={...cities[0],geometry:area.geometry}
 }
 // An explicit subprovincial city must have its own boundary. A province
 // polygon cannot prove containment in the named city.
 const city=/(?:^| )(?:tp|thanh pho) /.test(normalizePlaceText(text))
 if(city && !area.key.startsWith('city:') && area.key!=='province:ha noi' && area.key!=='province:ho chi minh' && area.key!=='province:hai phong' && area.key!=='province:da nang' && area.key!=='province:can tho')return null
 return areaContains(area,area)?area:null
}
export function administrativeAreaForAddresses(addresses:string[]):AdministrativeArea|null {
 const inputs=addresses.filter(Boolean)
 const areas=inputs.map(administrativeArea)
 // An explicitly named city without proof cannot borrow the broader province.
 if(inputs.some((text,i)=>!areas[i]&&/(?:^| )(?:tp|thanh pho) /.test(normalizePlaceText(text))))return null
 const known=areas.filter((area):area is AdministrativeArea=>area!==null)
 if(!known.length)return null
 const specific=known.find(a=>a.key.startsWith('city:'))??known[0]
 return known.every(a=>a.key===specific.key||a.key===specific.parentKey)?specific:null
}
/** A concrete workplace's own named area precedes a multi-area job summary. */
export function administrativeAreaForTarget(address:string,context:string):AdministrativeArea|null {
 return administrativeArea(address)??administrativeAreaForAddresses([address,context])
}

/** "원래 성 안" 검사(Lee 2026-11-06 — Google이 집은 장소·찾은 번지가 원문 성 안인가). 원문이 "TP. Bắc Ninh"처럼 시를 적어도
 *  성 경계(원래 성 polygon)로 본다. 시 대표점(trusted_city_representative)은 그 점 하나의 시 소속만 증명하는 자료라(10-28 결정,
 *  docs/ops/2026-10-28-bomunttl-followup.md) 다른 좌표의 경계 검사에 쓰면 시 중심과 같은 점 말고는 전부 '밖'이 된다(2026-11-11 MediaMart 37 Lý Thái Tổ).
 *  (시 중심 핀 단계는 2026-11-11 지도 위치 절대 원칙으로 없앰.) */
export function withinOriginalProvince(address:string, context:string, point:{lat:number;lng:number;resolvedAddress?:string}):boolean {
 return originalProvincesFor(address,context).some(province=>areaContains(province,point)) || sameParkSameProvince(address,context,point)
}
/** 경계 지도 오차(대표 2026-12-23 "경계 검사 수정"): 단순화한 옛 경계는 바다를 메운 공단을 옆 성으로 그리기도 한다(KCN Nam Đình Vũ, Hải Phòng — 경계에서 6km 밖, 꽝닌 안).
 *  Google 장소 주소(resolvedAddress)의 공단 이름과 성이 원문과 모두 같으면 경계선 PARK_BOUNDARY_GAP_M 안까지 성 안으로 본다. 공단·회사별 예외가 아니다. */
export const PARK_BOUNDARY_GAP_M=10000
/** 공단 이름을 뺀 글자로 성을 읽는다 — "Nam Đình Vũ"의 'nam dinh'이 남딘성으로 읽히지 않게. */
const withoutPark=(text:string,park:string)=>` ${normalizePlaceText(text).split(' ').join('  ')} `.split(` ${park.split(' ').join('  ')} `).join(' ').replace(/ +/g,' ').trim() // 띄어쓰기를 두 칸으로 벌려 이어 적힌 같은 이름("Nam Đình Vũ (Nam Dinh Vu …)")도 모두 뺀다
/** 원문이 공단과 성을 적었고 점이 그 성 경계선 PARK_BOUNDARY_GAP_M 안인가. 지도 주소를 모르는 운영 뒤 검사(location-administrative-oracle)도 이 한 곳을 쓴다. */
export function nearParkProvince(address:string, context:string, point:{lat:number;lng:number}, only?:string[]):boolean {
 const park=parkWordsOf(address).join(' ')
 if(!park)return false
 return originalProvincesFor(withoutPark(address,park),withoutPark(context,park)).some(p=>(!only||only.includes(p.key))&&areaContains(p,point,PARK_BOUNDARY_GAP_M))
}
function sameParkSameProvince(address:string, context:string, point:{lat:number;lng:number;resolvedAddress?:string}):boolean {
 const place=point.resolvedAddress??'', park=parkWordsOf(place).join(' ')
 if(!park)return false
 const ours=findIndustrialPark(address), theirs=findIndustrialPark(place)
 if(ours&&theirs?ours.id!==theirs.id:park!==parkWordsOf(address).join(' '))return false
 const named=namedOriginalProvinces(withoutPark(place,park))
 return named.length===1&&nearParkProvince(address,context,point,[named[0].key])
}
/** 찾은 곳이 원문이 말한 바로 그 공단 자체일 때(autoLocationResolver.resolveByPark)의 '원래 성 안' 검사. 성은 공단 이름을 뺀 글자로 읽고, 주소에 없으면 공고 위치 → 글 전체 차례로 본다
 *  ("Hải Phòng: KCN Nam Đình Vũ"에서 공단 이름만 주소로 읽힌 글이 'nam dinh' 남딘성으로 걸러지던 것). 공단은 이름·순번이 같은 곳이라 지금 성 이름만 적혔어도 그 성으로 합쳐 들어온 옛 성 땅까지 본다
 *  ("KCN Đồng Văn IV, Ninh Bình" — 옛 하남). 글 어디에도 성이 없으면 성으로 거를 근거가 없다(같은 이름이 멀리 떨어져 여럿이면 부르는 쪽이 쓰지 않는다). */
export function parkWithinProvince(address:string, context:string, post:string, point:{lat:number;lng:number;resolvedAddress?:string}):boolean {
 const park=parkWordsOf(address).join(' ')
 const from=[address,context,post].find(t=>namedOriginalProvinces(withoutPark(t,park)).length)
 if(from===undefined)return true
 if(withinOriginalProvince(address,from,point))return true
 return namedOriginalProvinces(withoutPark(from,park)).some(p=>[p.key,...Object.values(VN_MERGED_WARDS[p.key]??{}).flat()].some(k=>{const area=ADMINISTRATIVE_AREAS.find(a=>a.key===k);return !!area&&areaContains(area,point)}))
}
/** 지도 주소의 성 이름 칸("ĐT356, Đông Hải, Hải Phòng 35000" → "Hải Phòng"). 없으면 ''. */
export function provinceLabel(address:string):string {
 return address.split(',').map(x=>x.replace(/\d+/g,'').trim()).reverse().find(x=>namedOriginalProvinces(x).length===1)??''
}
/** 글에 공단 이름 말고 성 이름이 적혀 있는가. */
export function namesProvince(text:string):boolean {
 return namedOriginalProvinces(withoutPark(text,parkWordsOf(text).join(' '))).length>0
}
/** 원문이 성을 여러 곳 적었고(예: 지역 목록 "Bắc Ninh,Hà Nội,Lạng Sơn, +1") 어느 쪽인지 "cũ"로 가리지 않았으면, 적힌 성 모두가 '원래 성' 후보다(Lee 2026-11-30 A안 —
 *  Foster Electric VSIP Bắc Ninh: 성 하나로 못 가려 '모름 → 성 밖'으로 떨어지던 것). Google 장소가 적힌 성 중 하나 안이면 통과, 적힌 성 밖이면 기존대로 거절.
 *  성이 하나로 가려지면(시 이름·"cũ" 표시 포함) 예전과 똑같이 그 성 하나만 쓴다. 위치 확인 서버(withinOriginalProvince)와 운영 뒤 검사(location-administrative-oracle)가 같이 쓴다. */
export function originalProvincesFor(address:string, context:string):(typeof ORIGINAL_PROVINCES)[number][] {
 const one=originalProvinceFor(address,context)
 if(one)return mergedProvinces(one,address,context)
 const text=namedOriginalProvinces(address).length?address:context
 const named=namedOriginalProvinces(text)
 return named.length>1?named:[]
}
/** "원래 성 안" 검사의 성 고르기 한 곳 — 위치 확인 서버(withinOriginalProvince)와 운영 뒤 검사(location-administrative-oracle)가 같이 쓴다. */
export function originalProvinceFor(address:string, context:string):(typeof ORIGINAL_PROVINCES)[number]|null {
 const area=administrativeAreaForTarget(address,context)
 if(area)return (area.parentKey?ADMINISTRATIVE_AREAS.find(p=>p.key===area.parentKey):area)??null
 return namedOriginalProvince(address)??namedOriginalProvince(context)??parkProvince(address,context)
}
/** 성 이름이 글에 없고 공단 표의 공단(출처 있는 OSM 좌표)이 적혀 있으면 그 공단 좌표가 든 원래 성(대표 2026-12-17 47건 원문 44 "Quế võ 1" — 성을 못 정해 같은 공단의 Google 장소가 '성 밖'으로 거절되던 것).
 *  공단 좌표가 어느 성에도 안 들거나 두 성에 걸치면 모름(예전과 같음). */
function parkProvince(address:string, context:string):(typeof ORIGINAL_PROVINCES)[number]|null {
 const park=findIndustrialPark(address,context)??findNumberedPark(address,context)
 if(!park||!park.source.ref.startsWith('way/'))return null // 경계 면 없이 고정한 자리는 단순화한 성 경계에서 옆 성에 들기도 한다(Nam Đình Vũ → 꽝닌) — 성의 근거로 쓰지 않는다
 const inside=ADMINISTRATIVE_AREAS.filter(p=>areaContains(p,park))
 return inside.length===1?inside[0]:null
}
/** 성 경계 검사용으로만: 글에 적힌 원래 성 1곳. 2025 통합 뒤 주소는 새 성과 "(…, X cũ)" 옛 성을 함께 적는다
 *  ("Hikari Bình Dương, Phường Bình Dương (Thành phố Thủ Dầu Một | …, Bình Dương cũ)" + TP.HCM, El Gaucho 2026-11-18) — 경계 자료가
 *  옛 성 지도라 "cũ"로 적힌 옛 성을 쓴다. 시 이름만 있고 시 경계 자료가 없으면 시 단계(administrativeArea)는 모름이지만, 성 경계는 그대로 본다
 *  (위 주석의 "시를 적어도 성 경계로" — 시 대표점 규칙은 바꾸지 않음). 두 성 이상이고 "cũ" 표시가 1곳이 아니면 모름. */
function namedOriginalProvinces(text:string):(typeof ORIGINAL_PROVINCES)[number][] {
 const normalized=' '+normalizePlaceText(text)+' '
 return ADMINISTRATIVE_AREAS.filter(a=>a.aliases.some(alias=>normalized.includes(' '+alias+' ')))
}
function namedOriginalProvince(text:string):(typeof ORIGINAL_PROVINCES)[number]|null {
 const normalized=' '+normalizePlaceText(text)+' '
 const named=namedOriginalProvinces(text)
 if(named.length===1)return named[0]
 const old=named.filter(a=>a.aliases.some(alias=>normalized.includes(' '+alias+' cu ')))
 return old.length===1?old[0]:null
}
/** 2025-07-01 통합(대표 2026-12-21 #1681 3단계 — CPT Group "Phường Hiệp Hòa, TP Bắc Ninh": 옛 박장 Hiệp Hòa의 Google 장소가 옛 박닌 경계 밖이라 거절되던 것):
 *  글의 성 이름이 지금 성의 이름이고 글에 그 성으로 합쳐 들어온 옛 성의 동·군 이름(지금 동 이름·옛 군/구 이름, 접두어 포함 — 공식 대응표에서 만든 vnMergedWards)이 있으면
 *  그 옛 성 땅도 '원래 성' 안이다. 동·군 이름 없이 성 이름만 있으면 넓히지 않는다 — 같은 체인의 다른 성 지점(OK MOKCHANG "P. Võ Cường, TP. Bắc Ninh" ↔ Google의 옛 박장 지점)을 받지 않게.
 *  글이 옛 성을 "cũ"로 가리켰으면 그 옛 성 하나 그대로. */
// 동 종류 앞말(Phường·Xã·Thị trấn)·군 종류 앞말(Huyện·Thị xã·Thành phố·Quận)은 글마다 섞어 쓴다("Phường Hiệp Hòa" ↔ 공식 "Xã Hiệp Hoà") — 같은 갈래 안에서는 어느 앞말이든(줄임 포함) 같은 이름.
const WARD_HEADS=['phuong','xa','thi tran','p','x','tt'], DISTRICT_HEADS=['huyen','thi xa','thanh pho','quan','h','tx','tp','q']
const MERGED_CORES=new Map<string,{heads:string[];core:string;olds:string[]}[]>()
function mergedCores(key:string){
 let got=MERGED_CORES.get(key)
 if(!got){
  got=Object.entries(VN_MERGED_WARDS[key]??{}).flatMap(([name,olds])=>{
   const head=[...WARD_HEADS,...DISTRICT_HEADS].find(h=>name.startsWith(h+' '))
   if(!head)return []
   return [{heads:WARD_HEADS.includes(head)?WARD_HEADS:DISTRICT_HEADS,core:name.slice(head.length+1),olds}]
  })
  MERGED_CORES.set(key,got)
 }
 return got
}
function mergedProvinces(one:(typeof ORIGINAL_PROVINCES)[number], address:string, context:string):(typeof ORIGINAL_PROVINCES)[number][] {
 const names=mergedCores(one.key)
 if(!names.length)return [one]
 const text=' '+normalizePlaceText(address+' '+context)+' '
 if(one.aliases.some(alias=>text.includes(' '+alias+' cu ')))return [one]
 const hits=new Set<string>()
 // 앞말 없이 쉼표 칸 하나가 통째로 그 동·군 이름이어도 같다("KCN Đại An Mở Rộng, Tứ Minh, Hải Phòng", 대표 2026-12-24) — 칸 안의 일부 글자만 같은 것은 세지 않는다.
 const parts=new Set((address+','+context).split(/[,\n]/).map(x=>normalizePlaceText(x).trim()))
 for(const {heads,core,olds} of names)if(parts.has(core)||heads.some(h=>text.includes(' '+h+' '+core+' ')))for(const k of olds)hits.add(k)
 return [one,...ADMINISTRATIVE_AREAS.filter(a=>a.key!==one.key&&hits.has(a.key))]
}
