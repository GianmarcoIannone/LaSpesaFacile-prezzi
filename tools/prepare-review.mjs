// Offline: produce only a minimized evidence queue, never call a service or change the feed.
import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
const norm=v=>String(v||'').trim().toLowerCase().replace(/\s+/g,' ');
const stamp=s=>createHash('sha256').update(JSON.stringify(['review-v1',...s])).digest('hex');
export function reviewQueue(feed,{today,known=[],limit=20}={}){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(today))throw Error('Data di riferimento richiesta');
 const done=new Set(known),seen=new Set(),out=[];
 let eligible=0;
 for(const p of feed.offers||[]){
  if(p.priceType!=='offer'||p.scope!=='area'||p.source!=='doveconviene'||!p.validTo||p.validTo<today||p.validFrom>today||typeof p.price!=='number'||!(p.price>0))continue;
  const raw=String(p.rawName||p.name||'').slice(0,400);
  const fields=[];
  // Evidence must contain the quantity; a visible number by itself is not a pack size.
  if(!p.qty && !/\b(?:friggitrice|forno|microonde|pentola|bollitore|lavatrice|frigorifero|pattumiera|zaino|serbatoio|bidone)\b/i.test(raw) && /\d\s*(?:kg|g|ml|cl|l|pz|pezzi|litri|grammi|chilogrammi)\b/i.test(raw))fields.push('formato');
  if(!p.brand && /\s[-–—:/]\s/.test(raw))fields.push('marca');
  if(!fields.length)continue;
  let url;try{url=new URL(p.url);if(url.protocol!=='https:'||url.host!=='www.doveconviene.it')continue;}catch{continue;}
  const fingerprint=stamp([norm(raw),fields]);if(seen.has(fingerprint)||done.has(fingerprint))continue;
  seen.add(fingerprint);eligible++;
  if(out.length<Math.max(0,Math.min(50,limit)))out.push({fingerprint,liveEvidence:{id:p.id,chain:p.chain,flyerId:p.flyerId,validTo:p.validTo,sourceUrl:url.href,text:raw},allowedFields:fields});
 }
 return {eligible,selected:out.length,queue:out};
}
// A small source-level plan for the human/AI reviewer: links only, no data guessed.
export function reviewManifest(feed,{today,documentLimit=5}={}){
 const byFlyer=new Map();
 for(const p of feed.offers||[]){
  if(p.priceType!=='offer'||p.source!=='doveconviene'||!p.validTo||p.validTo<today||p.validFrom>today)continue;
  if(!p.flyerId||!p.url)continue;
  let u;try{u=new URL(p.url);if(u.protocol!=='https:'||u.host!=='www.doveconviene.it')continue;}catch{continue;}
  const key=p.chain+'|'+p.flyerId;
  const item=byFlyer.get(key)||{chain:p.chain,flyerId:p.flyerId,url:u.href,validTo:p.validTo,rows:0,missingQuantity:0,missingBrand:0};
  item.rows++;if(!p.qty)item.missingQuantity++;if(!p.brand)item.missingBrand++;byFlyer.set(key,item);
 }
 const docs=[...byFlyer.values()].filter(x=>x.missingQuantity||x.missingBrand).sort((a,b)=>b.missingQuantity-a.missingQuantity||b.missingBrand-a.missingBrand||a.flyerId.localeCompare(b.flyerId));
 return {generatedFor:today,sources:(feed.sources||[]).map(s=>({name:s.name,status:s.status,count:s.count,activeRows:s.activeRows,olderObservations:s.olderObservations})),documentsNeedingEvidence:docs.length,documents:docs.slice(0,Math.max(0,Math.min(10,documentLimit))).map(d=>({...d,task:'Verify permitted structured page or original flyer evidence; OCR only a new authorized page if required; do not infer missing prices.'}))};
}
// Reject hallucinated or unrequested fields. This is a review result, never a feed write.
export function validateReview(item,result){
 if(!item||!result||result.fingerprint!==item.fingerprint||!item.allowedFields.includes(result.field)||!['marca','formato'].includes(result.field))return false;
 if(typeof result.evidence!=='string'||typeof result.value!=='string'||!result.evidence.trim()||!result.value.trim())return false;
 return norm(item.liveEvidence.text).includes(norm(result.evidence))&&norm(result.evidence).includes(norm(result.value));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const [file='prices-data.json',date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date()),doneFile]=process.argv.slice(2);
 const known=doneFile?JSON.parse(fs.readFileSync(doneFile,'utf8')):[];
 const feed=JSON.parse(fs.readFileSync(file,'utf8'));
 console.log(JSON.stringify({...reviewQueue(feed,{today:date,known}),manifest:reviewManifest(feed,{today:date})},null,2));
}
