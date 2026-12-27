import { createClient } from '@supabase/supabase-js'
import { bearerToken, isAdmin } from './keyring.js'
// 빌드 때 묶은 파일을 쓴다(api/location-hook.js 주석 참고).
const loadRuntime = () => import('../../dist/api-lib/auto-location-runtime.js')
export const config = { maxDuration: 300 }
function runtime() {
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY, vietmap=process.env.VIETMAP_SERVICE_KEY
  if(!key||!vietmap)throw new Error('not_configured')
  const db=createClient(process.env.SUPABASE_URL || 'https://edhuesdnuxlbcfephutq.supabase.co',key,{auth:{persistSession:false,autoRefreshToken:false}})
  return {enabled:()=>process.env.MAP_R1_ENABLED==='true',async verify(token){const {data,error}=await db.auth.getUser(token);if(error)throw new Error('unauthorized');return data.user},run:async()=>{const {runLocationBatch,apiReserve,vietmapRequest,goongRequest,googlePlacesRequest}=await loadRuntime();const g=process.env.GOONG_API_KEY,gp=process.env.GOOGLE_PLACES_API_KEY||process.env.VITE_GOOGLE_MAPS_API_KEY;return runLocationBatch(db,vietmapRequest(vietmap),5,g?goongRequest(g):null,gp?googlePlacesRequest(gp,apiReserve(db,'google_text_search')):null)}}
}
export function createAutoLocationHandler(injected) {
  return async (req,res)=>{
    res.setHeader('Cache-Control','no-store')
    try {
      const deps=injected||runtime()
      if(!deps.enabled())return res.status(503).json({error:'map_r1_not_enabled'})
      if(req.method!=='POST')return res.status(405).json({error:'method_not_allowed'})
      const token=bearerToken(req)
      if(!token)return res.status(401).json({error:'unauthorized'})
      let user
      try{user=await deps.verify(token)}catch{return res.status(401).json({error:'unauthorized'})}
      if(!isAdmin(user))return res.status(403).json({error:'forbidden'})
      return res.status(200).json(await deps.run())
    }catch{return res.status(503).json({error:'location_service_unavailable'})}
  }
}
export default createAutoLocationHandler()
