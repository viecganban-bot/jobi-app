import test from 'node:test'
import assert from 'node:assert/strict'
import { coordinatesFromGoogleUrl, createAdminLocationReviewHandler, resolveGoogleShareLink } from '../../api/_lib/admin-location-review.js'

test('accept explicit Google Maps Vietnam destination coordinates',()=>{
  assert.deepEqual(coordinatesFromGoogleUrl('https://www.google.com/maps?q=21.186100,106.076300'),{lat:21.1861,lng:106.0763})
  assert.deepEqual(coordinatesFromGoogleUrl('https://www.google.com/maps/place/test/data=!3d21.1861!4d106.0763'),{lat:21.1861,lng:106.0763})
})
test('refuse viewport, foreign, SSRF, malformed coordinates',()=>{
  for(const link of [
    'https://www.google.com/maps/@21.1861,106.0763,16z',
    'https://maps.app.goo.gl/short',
    'https://maps.app.goo.gl.evil.example/a?q=21.1,106.1',
    'https://127.0.0.1/maps?q=21.1,106.1',
    'http://maps.app.goo.gl/a',
    'https://www.google.com/maps?q=10,20',
    'https://www.google.com/maps?q=46.0000,106.0763',
  ])assert.equal(coordinatesFromGoogleUrl(link),null,link)
})
test('unshorten maps.app.goo.gl through a whitelisted redirect only',async()=>{
  const result=await resolveGoogleShareLink('https://maps.app.goo.gl/Example',async()=>{
    return {status:302,headers:{get:(key)=>key==='location'?'https://www.google.com/maps?q=21.186100,106.076300':null}}
  })
  assert.equal(result.lat,21.1861);assert.equal(result.lng,106.0763)
})
test('reject redirect to arbitrary hosts',async()=>{
  await assert.rejects(()=>resolveGoogleShareLink('https://maps.app.goo.gl/Example',async()=>({
    status:302,headers:{get:()=> 'https://private.example/path'}
  })),/Google Maps links only/)
})

test('위치 확정은 관리자 본인 토큰으로 저장 함수를 부른다(2026-12-27 "auth is not defined" 재발 방지)',async()=>{
  const job={id:7,location:'KCN VSIP, Bắc Ninh',company:'CTY A'}, calls=[]
  const query=(table)=>{const q={select:()=>q,eq:()=>q,limit:()=>q,maybeSingle:async()=>({data:job,error:null}),then:(ok)=>ok({data:[],error:null})};void table;return q}
  const service={from:query,auth:{getUser:async()=>({data:{user:{app_metadata:{role:'admin'}}},error:null})}}
  let header=''
  const createCaller=(_url,_key,opt)=>{header=opt.global.headers.Authorization;return {rpc:async(fn)=>{calls.push(fn);return {data:{id:1},error:null}}}}
  const res={code:0,body:null,setHeader(){},status(c){this.code=c;return this},json(b){this.body=b;return this}}
  await createAdminLocationReviewHandler({service,createCaller})({method:'POST',headers:{authorization:'Bearer caller-jwt'},body:{action:'confirm',jobId:7,address:job.location,lat:21.1,lng:106.1,workLocationId:null}},res)
  assert.equal(res.code,200,JSON.stringify(res.body))
  assert.equal(header,'Bearer caller-jwt')
  assert.deepEqual(calls,['admin_add_location_candidate','admin_review_location_candidate'])
})
