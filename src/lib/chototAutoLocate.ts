// VietMap 회사명 검색의 판정(순수 함수) — 서버 자동 위치 찾기(autoLocationResolver)의 COMPANY_STRATEGY와
// 상세주소 판정(addressLocate.ts)이 같이 쓰는 이름·주소 대조·자동 승인 기준(회사명 정확 일치 + 주소의 구·KCN 안, 법인 등록 주소형 POI 제외).
// 예전 관리자 "Tìm vị trí tự động (chotot)" 버튼의 일괄 실행(runAutoLocate — chotot 공고 번호 범위·하루 250회 캐시 이어 하기)은
// 부르는 곳이 없어 지웠다(2026-12-13). 판정 기준·검색어 모양은 그대로다.
import {
  buildCandidateEvidence, evaluateAutoApproval,
  isExactCompanyName, nameSimilarity, normalizePlaceText, pointInRing, type AutoApprovalReason, type PoiCandidate,
} from './locationCandidateMatch'
import { findIndustrialPark } from './industrialPark'
import { INDUSTRIAL_PARK_OUTLINES } from '../data/industrialParkOutlines'

export interface SearchedPlaces {
  hits: number
  pois: PoiCandidate[]
  /** 이름이 정확히 같은 후보가 여러 곳이고 주소로도 하나로 좁혀지지 않음 → 지점 여럿, Place를 부르지 않고 핀 없음 */
  multipleExact?: boolean
}

export type NoPinReason =
  | 'no_company' | 'no_address' | 'no_search_result' | 'name_not_exact' | 'outside_kcn' | 'address_not_inside'
  | 'registered_address_like' | 'multiple_exact' | 'previously_rejected' | 'lookup_failed' | 'no_house_number' | 'address_not_found' | 'address_conflict'
  | 'daily_limit' | 'name_only_no_house'

export function districtOf(address: string): string {
  return address.split(',').map((s) => s.trim()).filter(Boolean).slice(-3).join(', ')
}

interface SearchHit { ref_id?: string; name?: string; address?: string; display?: string }

const ADMIN_PREFIX = /^(phuong|xa|thi tran|quan|huyen|thi xa|thanh pho|tp|tinh)\s+/

/** 검색 결과 한 곳의 주소 글자에 공고 주소의 phường/xã·quận/huyện 이름이 들어 있는지(성·시 단위는 제외). */
export function mentionsAddress(hit: SearchHit, jobAddress: string): boolean {
  const parts = districtOf(jobAddress).split(',').map((x) => normalizePlaceText(x).replace(ADMIN_PREFIX, '').trim()).filter((x) => x.length > 1)
  const cores = parts.length >= 2 ? parts.slice(0, -1) : parts
  const text = ` ${normalizePlaceText(`${hit.address ?? ''} ${hit.display ?? ''}`)} `
  return cores.some((c) => text.includes(` ${c} `))
}

/**
 * Place(좌표) 조회 대상을 최대 1곳만 고른다. 자동 승인은 회사명 정확 일치 + 1곳일 때만 가능하므로
 * 이름이 정확히 같은 후보만 본다. 정확히 같은 곳이 여럿이면 주소 글자로 하나로 좁히고, 못 좁히면 지점 여럿(multiple) → Place 없이 핀 없음.
 */
export function pickHitToResolve(company: string, jobAddress: string, hits: unknown): { hit: SearchHit | null; multiple: boolean } {
  const list = (Array.isArray(hits) ? hits : []) as SearchHit[]
  const exact = list.filter((h) => h.ref_id && h.name && isExactCompanyName(company, h.name))
  if (exact.length === 0) return { hit: null, multiple: false }
  if (exact.length === 1) return { hit: exact[0], multiple: false }
  const near = exact.filter((h) => mentionsAddress(h, jobAddress))
  return near.length === 1 ? { hit: near[0], multiple: false } : { hit: null, multiple: true }
}

export interface Judgement { approvePoi: PoiCandidate | null; reason: NoPinReason | null; approvalReason?: AutoApprovalReason; note?: string }

/** 검색 방식: 기본은 회사명, 상세주소 검색은 addressLocate.ts의 ADDRESS_STRATEGY(autoLocationResolver가 고른다). */
export interface LocateStrategy {
  /** 호출 전에 걸러낼 사유(없으면 null) */
  precheck?(address: string): NoPinReason | null
  searchText(company: string, address: string): string
  pick(company: string, address: string, hits: unknown): { hit: SearchHit | null; multiple: boolean }
  judge(company: string, job: { address: string; location: string }, found: SearchedPlaces): Judgement
  evidence(input: { company: string; address: string; poi: PoiCandidate; distanceM: number | null }): string
}

/** 한 근무지의 POI 후보들에서 자동 승인 1곳 또는 핀 없음 사유를 정한다(순수 함수). */
export function judgePois(company: string, job: { address: string; location: string }, found: SearchedPlaces): Judgement {
  if (found.multipleExact) return { approvePoi: null, reason: 'multiple_exact' }
  if (found.pois.length === 0) return { approvePoi: null, reason: 'no_search_result' }
  const park = findIndustrialPark(job.address, job.location)
  const ring = park ? INDUSTRIAL_PARK_OUTLINES[park.source.ref]?.ring ?? null : null
  const verdicts = found.pois.map((poi) => ({
    poi,
    v: evaluateAutoApproval({ company, poiName: poi.name, jobAddress: job.address, poiUnits: poi.units, insideKcn: ring ? pointInRing(poi.lat, poi.lng, ring) : null }),
  }))
  const passed = verdicts.filter((x) => x.v.approve)
  if (passed.length === 1) return { approvePoi: passed[0].poi, reason: null, approvalReason: passed[0].v.reason }
  if (passed.length > 1) return { approvePoi: null, reason: 'multiple_exact' }
  const priority: AutoApprovalReason[] = ['name_only_no_house', 'registered_address_like', 'outside_kcn', 'address_not_inside', 'name_not_exact']
  const best = priority.find((r) => verdicts.some((x) => x.v.reason === r)) ?? 'name_not_exact'
  return { approvePoi: null, reason: best as NoPinReason }
}

export const COMPANY_STRATEGY: LocateStrategy = {
  searchText: (company, address) => `${company} ${districtOf(address)}`.trim(),
  pick: (company, address, hits) => pickHitToResolve(company, address, hits),
  judge: (company, job, found) => judgePois(company, job, found),
  evidence: ({ company, address, poi, distanceM }) => buildCandidateEvidence({ company, jobAddress: address, poi, similarity: nameSimilarity(company, poi.name), distanceM }),
}
