import fs from 'node:fs';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import PricesFeed from '../prices-feed.js';
import {collectCarrefour} from './carrefour-prices.mjs';
import {collectConad} from './conad-prices.mjs';
import {createPageCache} from './page-cache.mjs';

const day = date => new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date(date));
const plusDays = (date,n) => day(Date.parse(date)+n*86400000);
const clean = s => String(s || '').replace(/<[^>]*>/g,' ').replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/\s+/g,' ').trim();
const number = s => {const m=clean(s).match(/\d+(?:[.,]\d+)?/);return m?Number(m[0].replace(',','.')):null;};
const id = s => crypto.createHash('sha256').update(s).digest('hex').slice(0,16);
const normalize = s => clean(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function quantity(text) {
  const raw=clean(text).replace(/(\d)[.,]\s+(\d)/g,'$1.$2');
  // Quantities in a title must be explicit, not capacity, ranges, or unit-price expressions.
  if(/\b(?:friggitrice|forno|microonde|pentola|bollitore|lavatrice|frigorifero|pattumiera|zaino|serbatoio|bidone)\b/i.test(raw)||
     /€\s*\/|\b(?:al\s+(?:kg|litro)|da\s+\d+\s*(?:a|[-–])\s*\d+|\d+\s*[-–/]\s*\d+\s*(?:kg|g|l|ml|cl))\b/i.test(raw))return null;
  const matches=[...raw.matchAll(/\b(?:(\d+)\s*[x×]\s*)?(\d+(?:[.,]\d+)?)\s*(kg|ml|cl|g|l|pz)\b/gi)];
  if(matches.length!==1)return null;
  const [,n,v,u]=matches[0],value=Number(v.replace(',','.')),count=n?Number(n):1;
  return value>0&&count>0?{value,unit:u.toLowerCase(),count}:null;
}
export function eurospinPrices(html, observedAt=day(new Date())) {
  const prices=[];
  const cards=[...html.matchAll(/<li[^>]*class="[^"]*\bproduct-card\b[^"<>]*"[^>]*>([\s\S]*?)<\/li>/g)].map(m=>m[1]);
  const field=(card,cls)=>clean(card.match(new RegExp(`<[^>]+class="[^"]*${cls}[^"<>]*"[^>]*>([\\s\\S]*?)<\\/[^>]+>`))?.[1]);
  for(const card of cards){
    const name=field(card,'product-card__title');
    const full=number(field(card,'product-card__price-full'));
    const original=number(field(card,'product-card__price-original'));
    const current=number(field(card,'product-card__price-current'));
    const family=card.includes('Prezzo Family');
    const price=family?full:current;
    if(!name || !price) continue; // Prezzi nascosti dietro login non vengono ricostruiti.
    const url=card.match(/href="(https:\/\/www\.eurospin\.com\/it-it\/prodotti\/[^"\s]+)"/)?.[1];
    const expiry=card.match(/product-card__badge-date-value[^>]*>(\d{2})\/(\d{2})\/(\d{4})/);
    const isOffer=!family && original>price && expiry;
    prices.push({id:'es-'+id(name),name,brand:field(card,'product-card__brand'),chain:'eurospin',chainName:'Eurospin',
      price,originalPrice:isOffer?original:null,priceType:isOffer?'offer':'regular',scope:'national',
      observedAt,validFrom:observedAt,validTo:isOffer?`${expiry[3]}-${expiry[2]}-${expiry[1]}`:plusDays(observedAt,14),
      qty:quantity(field(card,'product-card__meta ')),category:'dispensa',source:'Eurospin',url:url || 'https://www.eurospin.com/it-it/prodotti/',
      note:family?'Senza sconto Family':'Da verificare in negozio'});
  }
  return prices;
}
const chains=[['conad-superstore','Conad Superstore'],['conad-city','Conad City'],['conad','Conad'],['ipercoop','Ipercoop'],['coop','Coop'],['carrefour-express','Carrefour Express'],['carrefour-market','Carrefour Market'],['carrefour-ipermercati','Carrefour'],['lidl','Lidl'],['eurospin','Eurospin'],['penny','Penny'],['todis','Todis'],['md','MD'],['esselunga','Esselunga'],['tigre','Tigre'],['dem','Dem'],['elite','Elite'],['pewex','Pewex']];
export function openPrice(record,today=day(new Date())) {
  const location=record.location,product=record.product;
  if(record.currency!=='EUR' || !location || location.osm_address_country_code!=='IT' || !record.date ||
     record.date<plusDays(today,-30) || record.date>today || record.duplicate_of || !record.price || !record.proof_id) return null;
  const shop=normalize(location.osm_brand || location.osm_name);
  const chain=chains.find(([_,name])=>shop===normalize(name) || shop.startsWith(normalize(name)+' '));
  if(!chain || !record.location_osm_id || !record.location_osm_type) return null;
  const name=record.product_name || product?.product_name;
  if(!name || !product) return null;
  // Sconti di una ricevuta passata non sono promozioni attualmente disponibili.
  const price=record.price_is_discounted?record.price_without_discount:record.price;
  if(!price || !Number.isFinite(price)) return null;
  const q=product.product_quantity,unit=product.product_quantity_unit;
  if(record.price_per) return null; // Prezzi al kg non sono prezzi della confezione.
  return {id:'op-'+record.id,name,brand:product.brands || '',chain:chain[0],chainName:chain[1],price,
    priceType:'indicative',originalPrice:null,observedAt:record.date,validFrom:record.date,validTo:plusDays(record.date,30),
    storeId:record.location_osm_type[0].toLowerCase()+record.location_osm_id,
    address:location.osm_display_name,scope:'store',category:'dispensa',
    qty:q && unit?quantity(`${q} ${unit}`):quantity(product.quantity),source:'Open Prices (ODbL)',
    url:`https://prices.openfoodfacts.org/api/v1/prices/${record.id}`,note:'Prezzo osservato, da verificare in negozio'};
}
export function dedupPrices(prices){
  const unique=new Map();
  for(const p of prices){const isFlyer=p.source==='doveconviene' && p.priceType==='offer';
    // Equal terms across overlapping flyers appear once; distinct brands, sizes, conditions and prices do not collapse.
    const identity=isFlyer?[p.price,p.validFrom,p.validTo,p.originalPrice || null,p.note || null]:[p.id || null];
    const key=JSON.stringify([p.chain,p.scope,p.storeId || '',p.source,identity,normalize(p.brand),normalize(p.name),p.qty || null,p.priceType]);
    const old=unique.get(key);if(!old || p.observedAt>old.observedAt || p.observedAt===old.observedAt && p.price<old.price) unique.set(key,p);}
  return [...unique.values()];
}
async function get(url,json=false,timeout=20000,fetcher=fetch){
  const response=await fetcher(url,{headers:{'User-Agent':'LaSpesaFacile/2.13 public-price-collector','Accept':json?'application/json':'text/html'},signal:AbortSignal.timeout(timeout)});
  if(!response.ok){const error=new Error(`HTTP ${response.status}`);error.status=response.status;const retry=response.headers.get('retry-after');error.retryAfter=retry && /^\d+$/.test(retry)?Number(retry)*1000:retry?Math.max(0,Date.parse(retry)-Date.now()):60000;throw error;}
  return json?response.json():response.text();
}
export async function collect({flyerFile='offers-data.json',output='prices-data.json',fetcher=fetch,wait=ms=>new Promise(r=>setTimeout(r,ms))}={}) {
  const today=day(new Date()),sources=[];
  let catalog=[];
  const conadOnly=process.env.PRICE_SOURCE==='conad';
  const previous=fs.existsSync(output)?JSON.parse(fs.readFileSync(output,'utf8')):null;
  const startedAt=new Date().toISOString();
  const request=(url,json=false,timeout=20000)=>get(url,json,timeout,fetcher);
  const previousSource=name=>previous?.sources?.find(s=>s.name===name);
  const sourceCache=(name,host,rows,timeout)=>createPageCache({host,today,previous:rows,manifest:previousSource(name)?.pageCache,timeout,fetcher});
  const metadata=cache=>({lastChecked:startedAt,requests:cache.stats,pageCache:cache.snapshot()});
  const flyer=JSON.parse(fs.readFileSync(flyerFile,'utf8'));
  let prices=(flyer.offers || []).filter(p=>p.validTo>=today && (!p.validFrom || p.validFrom<=today))
    .map(p=>({...p,priceType:'offer',observedAt:p.observedAt || day(flyer.updatedAt),scope:'area',originalPrice:null,discountPct:null,qty:p.qty || quantity(p.rawName || p.name),priceBasis:p.priceBasis || 'unknown',quantityEvidence:p.qty?'structured':quantity(p.rawName || p.name)?'title':null}));
  if(conadOnly){
    prices=(previous?.offers || []).filter(p=>p.source!=='Conad online' && p.validTo>=today);
    sources.push(...(previous?.sources || []).filter(s=>s.name!=='Conad online'));
  } else {
  sources.push({name:'DoveConviene',status:flyer.recovered?.length||day(flyer.updatedAt)!==today?(prices.length?'partial':'unavailable'):(prices.length?'ok':'empty'),count:prices.length,date:flyer.updatedAt,lastChecked:flyer.updatedAt,requests:flyer.requests,activeRows:prices.length,olderObservations:prices.filter(p=>p.observedAt<today).length});
  const euroCache=sourceCache('Eurospin','www.eurospin.com',(previous?.offers||[]).filter(p=>p.source==='Eurospin'),20000);
  try {
    const {prices:ordinary}=await euroCache.page('https://www.eurospin.com/it-it/prodotti/',html=>({prices:eurospinPrices(html,today)}),'prices');
    prices.push(...ordinary);sources.push({name:'Eurospin',status:ordinary.length?'ok':'partial',count:ordinary.length,...metadata(euroCache)});
  } catch(e) {sources.push({name:'Eurospin',status:'unavailable',message:e.message,...metadata(euroCache)});}
  let openCount=0,openRequests=0,openComplete=false;
  try {
    for(let page=1;page<=5;page++){
      openRequests++;
      const data=await request(`https://prices.openfoodfacts.org/api/v1/prices?currency=EUR&lat=41.73&lon=13.0&radius_km=75&date__gte=${plusDays(today,-30)}&size=100&page=${page}&order_by=-date`,true);
      const observed=(data.items || []).map(p=>openPrice(p,today)).filter(Boolean);
      prices.push(...observed);openCount+=observed.length;
      if(page>=data.pages){openComplete=true;break;}
      await wait(350);
    }
    sources.push({name:'Open Prices (ODbL)',status:openComplete?(openCount?'ok':'empty'):'partial',count:openCount,lastChecked:startedAt,requests:{requests:openRequests,errors:0}});
  } catch(e){sources.push({name:'Open Prices (ODbL)',status:openCount?'partial':'unavailable',count:openCount,message:e.message,lastChecked:startedAt,requests:{requests:openRequests,errors:1}});}
  const crfCache=sourceCache('Carrefour online','www.carrefour.it',(previous?.offers||[]).filter(p=>p.source==='Carrefour online'),8000);
  try {
    const ordinary=await collectCarrefour(url=>request(url,false,8000),today,{loadPage:crfCache.page,wait});
    prices.push(...ordinary.prices);sources.push({name:'Carrefour online',status:ordinary.prices.length?(ordinary.failures || !ordinary.complete?'partial':'ok'):'unavailable',count:ordinary.prices.length,pages:ordinary.pages,failures:ordinary.failures,stopReason:ordinary.stopReason,...metadata(crfCache)});
  }catch(e){sources.push({name:'Carrefour online',status:'unavailable',message:e.message,...metadata(crfCache)});}
  }
  const conadCache=sourceCache('Conad online','spesaonline.conad.it',previous?.catalog||[],15000);
  const observedConad=new Set();
  try {
    const result=await collectConad(url=>request(url,false,15000),today,{resume:previous?.sources?.find(s=>s.name==='Conad online')?.pending,previousCatalog:previous?.catalog,loadPage:conadCache.page,wait});
    catalog=result.catalog;catalog.forEach(p=>observedConad.add(p.id));prices.push(...result.prices);
    sources.push({name:'Conad online',status:result.complete?'ok':'partial',count:result.prices.length,catalog:catalog.length,pages:result.pages,expectedPages:result.expectedPages,expectedProducts:result.expectedProducts,failures:result.failures,errors:result.errors,pending:result.pending,...metadata(conadCache)});
  }catch(e){sources.push({name:'Conad online',status:'unavailable',message:e.message,pending:previous?.sources?.find(s=>s.name==='Conad online')?.pending || [],...metadata(conadCache)});}
  if(sources.some(s=>s.name==='Conad online' && s.status!=='ok')){
    const current=new Set(catalog.map(p=>p.id));catalog.push(...(previous?.catalog || []).filter(p=>p.validTo>=today && !current.has(p.id)));
  }
  // Mantieni solo osservazioni ancora utilizzabili delle fonti temporaneamente assenti.
  const failed=new Set(sources.filter(s=>s.status==='unavailable' || s.status==='partial').map(s=>s.name));
  const seenCurrent=new Set(prices.map(p=>p.source+'|'+p.id));
  prices.push(...(previous?.offers || []).filter(p=>failed.has(p.source) && p.validTo>=today && !seenCurrent.has(p.source+'|'+p.id) && !(p.source==='Conad online' && observedConad.has(p.id))));
  prices=dedupPrices(prices);
  for(const s of sources){
    if(s.name==='DoveConviene')continue;
    const rows=prices.filter(p=>p.source===s.name);
    if(s.lastChecked===startedAt)s.activeRows=rows.length;
    if(s.lastChecked===startedAt)s.olderObservations=rows.filter(p=>p.observedAt<today).length;
  }
  if(!prices.length) throw new Error('Nessun prezzo utilizzabile: listino precedente preservato');
  const payload={schema:2,updatedAt:new Date().toISOString(),area:{id:'colleferro',name:'Colleferro e dintorni',lat:41.73,lon:13,radiusKm:75},
    source:{name:'DoveConviene · Eurospin · Open Prices · Carrefour online · Conad online'},catalog,sources,chains:flyer.chains || [],offers:prices};
  PricesFeed.validate(payload);
  fs.writeFileSync(output+'.tmp',JSON.stringify(payload,null,2)+'\n');fs.renameSync(output+'.tmp',output);
  console.log(JSON.stringify({prices:prices.length,sources:sources.map(({pageCache,...summary})=>summary)}));return payload;
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) collect().catch(e=>{console.error(e.message);process.exitCode=1;});
