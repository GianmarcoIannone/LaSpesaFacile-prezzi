// Public page validators only. No raw pages, cookies, user data or credentialed URLs persisted.
import {createHash} from 'node:crypto';
const hash=v=>createHash('sha256').update(v).digest('hex');
const signature=rows=>hash(JSON.stringify(rows));
const safeHeader=v=>typeof v==='string' && v.length<=256 && /^[\x20-\x7e]+$/.test(v)?v:null;
const validator=v=>safeHeader(v)&&/^(?:W\/)?"[^"\r\n]+"$/.test(v)?v:null;
const modified=v=>safeHeader(v)&&Number.isFinite(Date.parse(v))?v:null;
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const version=1;
function cacheKey(url,host){
 const u=new URL(url);
 if(u.protocol!=='https:'||u.host!==host||u.username||u.password||u.hash||[...u.searchParams.entries()].some(([k,v])=>!['page','start','sz','flyerId','flyerPage'].includes(k)||!/^\d+$/.test(v)))throw Error('URL pagina fuori ambito');
 return u.pathname+u.search;
}
async function statusError(response){
 const e=new Error('HTTP '+response.status);e.status=response.status;
 const retry=response.headers?.get?.('retry-after');e.retryAfter=retry&&/^\d+$/.test(retry)?Number(retry)*1000:retry?Math.max(0,Date.parse(retry)-Date.now()):60000;
 return e;
}
export function createPageCache({host,today,previous=[],manifest={},fetcher=fetch,now=()=>new Date().toISOString(),timeout=15000,limit=500,maxBytes=512*1024}){
 const rowsById=new Map(previous.map(p=>[p.id,p]));
 const entries={};
 const auxFor=result=>{
  const aux={};
  for(const k of ['links','categories'])if(Array.isArray(result[k]))aux[k]=result[k].filter(link=>{
   try{return typeof link==='string'&&link.startsWith('/')&&new URL(link,'https://'+host).host===host&&Boolean(cacheKey('https://'+host+link,host));}catch{return false;}
  }).slice(0,500);
  for(const k of ['pages','total'])if(Number.isInteger(result[k])&&result[k]>=0)aux[k]=result[k];
  return aux;
 };
 if(manifest.version===version)for(const [key,e] of Object.entries(manifest.entries||{}).slice(0,limit)){
  try{
   if(key!==cacheKey('https://'+host+key,host)||!digest(e.rowsHash)||!digest(e.bodyHash)||!Number.isFinite(Date.parse(e.lastChecked))||!Array.isArray(e.ids)||e.ids.length>500||e.ids.some(id=>typeof id!=='string'||id.length>120))continue;
   entries[key]={lastChecked:e.lastChecked,etag:validator(e.etag),lastModified:modified(e.lastModified),bodyHash:e.bodyHash,ids:e.ids,rowsHash:e.rowsHash,aux:auxFor(e.aux||{})};
  }catch{}
 }
 const stats={requests:0,conditional:0,notModified:0,hashReuse:0,parsed:0,bytes:0,errors:0};
 function recover(entry,rowsKey){
  if(!entry||!Array.isArray(entry.ids)||entry.ids.length>500)return null;
  const rows=entry.ids.map(id=>rowsById.get(id));
  // Force a new real observation before expiry; a failed check must never renew dates.
  if(rows.some(p=>!p||!p.validTo||p.validTo<=today||!p.observedAt||p.observedAt>today)||signature(rows)!==entry.rowsHash)return null;
  return {...entry.aux,[rowsKey]:rows};
 }
 async function page(url,parse,rowsKey){
  const key=cacheKey(url,host),entry=entries[key],old=recover(entry,rowsKey);
  const headers={'User-Agent':'LaSpesaFacile/2.13 public-price-collector','Accept':'text/html'};
  if(old){if(validator(entry.etag))headers['If-None-Match']=entry.etag;if(modified(entry.lastModified))headers['If-Modified-Since']=entry.lastModified;}
  const conditional=Boolean(headers['If-None-Match']||headers['If-Modified-Since']);
  stats.requests++;if(conditional)stats.conditional++;
  try{
   const response=await fetcher(url,{headers,signal:AbortSignal.timeout(timeout)});
   if(response.url&&new URL(response.url).host!==host)throw Error('Redirect fuori ambito');
   const lastChecked=now(),etag=validator(response.headers?.get?.('etag')),lastModified=modified(response.headers?.get?.('last-modified'));
   if(response.status===304){if(!old||!conditional)throw Error('304 senza cache utilizzabile');stats.notModified++;entries[key]={...entry,lastChecked,etag:etag||entry.etag,lastModified:lastModified||entry.lastModified};return old;}
   if(!response.ok)throw await statusError(response);
   const html=await response.text();stats.bytes+=Buffer.byteLength(html);const bodyHash=hash(html);
   // A real 200 may refresh dates; parse if dates are no longer today even when unchanged.
   const unchanged=old&&entry.bodyHash===bodyHash&&old[rowsKey].every(p=>p.observedAt===today);
   const result=unchanged?old:parse(html);if(unchanged)stats.hashReuse++;else stats.parsed++;
   const rows=result[rowsKey];if(!Array.isArray(rows))throw Error('Pagina non interpretabile');
   // Do not cache blank/error pages as valid prices. Preserve last-good on errors.
   if(rows.length>0&&rows.length<=500){
    const aux=auxFor(result);
    entries[key]={lastChecked,etag,lastModified,bodyHash,ids:rows.map(p=>p.id),rowsHash:signature(rows),aux};
   }else delete entries[key];
   return result;
  }catch(e){stats.errors++;throw e;}
 }
 function snapshot(){
  const saved={};let bytes=40;
  for(const [k,v] of Object.entries(entries).sort((a,b)=>String(b[1].lastChecked).localeCompare(String(a[1].lastChecked))).slice(0,limit)){
   const size=Buffer.byteLength(JSON.stringify([k,v]))+2;if(bytes+size>maxBytes)continue;
   saved[k]=v;bytes+=size;
  }
  return {version,entries:saved};
 }
 return {page,snapshot,stats};
}
