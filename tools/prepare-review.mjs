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
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
 const [file='prices-data.json',date=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date()),doneFile]=process.argv.slice(2);
 const known=doneFile?JSON.parse(fs.readFileSync(doneFile,'utf8')):[];
 console.log(JSON.stringify(reviewQueue(JSON.parse(fs.readFileSync(file,'utf8')),{today:date,known}),null,2));
}
