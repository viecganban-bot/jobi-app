import { createClient } from '@supabase/supabase-js'
import { createAdminReprocessHandler } from './_lib/admin-reprocess.js'
import { createAdminUsersHandler } from './_lib/admin-users.js'
import { createAdminGeocodeHandler } from './_lib/admin-geocode.js'
import { createAdminVietmapHandler } from './_lib/admin-vietmap.js'
import { createAutoLocationHandler } from './_lib/admin-auto-location.js'
import { createAdminLocationReviewHandler } from './_lib/admin-location-review.js'
import { createAdminBusinessSearchHandler } from './_lib/admin-business-search.js'
import { createAdminCrawlSourceHandler } from './_lib/admin-crawl-source.js'
import { bearerToken, isAdmin, tokenUser } from './_lib/keyring.js'
export const config = { maxDuration: 300 }
const handlers = {
  users: createAdminUsersHandler(),
  'reprocess-jobs': createAdminReprocessHandler(),
  geocode: createAdminGeocodeHandler(),
  vietmap: createAdminVietmapHandler(),
  'auto-location': createAutoLocationHandler(),
  'location-review': createAdminLocationReviewHandler(),
  'business-search': createAdminBusinessSearchHandler(),
  'crawl-source': createAdminCrawlSourceHandler(),
}
export default async function handler(req,res) {
  res.setHeader('Cache-Control','no-store')
  const action=typeof req.query?.action==='string'?req.query.action:new URL(req.url||'/', 'https://localhost').searchParams.get('action')
  if(!Object.hasOwn(handlers,action))return res.status(400).json({error:'Invalid admin action'})
  const token=bearerToken(req)
  if(!token)return res.status(401).json({error:'Authentication required'})
  const key=process.env.SUPABASE_SERVICE_ROLE_KEY
  if(!key)return res.status(503).json({error:'not_configured'})
  try {
    const auth=createClient(process.env.SUPABASE_URL||'https://edhuesdnuxlbcfephutq.supabase.co',key,{auth:{persistSession:false,autoRefreshToken:false}})
    const user=await tokenUser(auth,token).catch(()=>null)
    if(!isAdmin(user))return res.status(403).json({error:'Admin access required'})
    return handlers[action](req,res)
  }catch {return res.status(503).json({error:'Admin service unavailable'})}
}
