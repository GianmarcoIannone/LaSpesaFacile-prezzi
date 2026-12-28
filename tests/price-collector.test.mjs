import assert from 'node:assert/strict';
import {eurospinPrices,openPrice,quantity} from '../tools/collect-prices.mjs';
const card=(name,prices)=>`<li class="product-card"><h3 class="product-card__title">${name}</h3><p class="product-card__meta m-0">100g</p>${prices}</li>`;
const full='<span>Prezzo Family</span><span class="product-card__price-current">6,99€</span><span class="product-card__price-full">8,49€</span>';
let out=eurospinPrices(card('Pinoli',full),'2026-10-13');assert.equal(out[0].price,8.49);assert.equal(out[0].priceType,'regular');assert.equal(out[0].originalPrice,null);assert.equal(out[0].qty.value,100);
out=eurospinPrices(card('Nascosto',''),'2026-10-13');assert.equal(out.length,0);
out=eurospinPrices(card('Pasta','<span class="product-card__badge-date-value">15/10/2026</span><span class="product-card__price-original">2,00€</span><span class="product-card__price-current">1,00€</span>'),'2026-10-13');assert.equal(out[0].validTo,'2026-10-15');assert.equal(out[0].priceType,'offer');
const record={id:4,date:'2026-10-10',currency:'EUR',price:1.3,proof_id:12,location_osm_id:23,location_osm_type:'WAY',location:{osm_brand:'Conad',osm_address_country_code:'IT'},product:{product_name:'Pasta',product_quantity:500,product_quantity_unit:'g'}};
out=openPrice(record,'2026-10-13');assert.equal(out.storeId,'w23');assert.equal(out.priceType,'indicative');assert.equal(out.qty.value,500);
assert.equal(openPrice({...record,price_is_discounted:true},'2026-10-13'),null);
assert.equal(openPrice({...record,date:'2026-07-01'},'2026-10-13'),null);
assert.equal(openPrice({...record,price_per:'KILOGRAM'},'2026-10-13'),null);
assert.equal(openPrice({...record,location:{...record.location,osm_address_country_code:'FR'}},'2026-10-13'),null);
assert.equal(quantity('500 g').unit,'g');
console.log('Collector: prezzo pieno Family, login senza prezzo, scadenze, unità, paese e negozio esatto verificati.');

import {recoverFlyer as recover} from '../tools/update-offers.mjs';
import {collectCarrefour as harvest} from '../tools/carrefour-prices.mjs';
import {dedupPrices} from '../tools/collect-prices.mjs';
{
const base={area:{id:'colleferro'},updatedAt:'2026-12-27T23:30:00Z',chains:[{slug:'tigre',flyers:[{id:'a'},{id:'b'}]}],offers:[
 {chain:'tigre',flyerId:'a',validTo:'2026-12-31'}, {chain:'tigre',flyerId:'b',validTo:'2026-12-27'}, {chain:'coop',flyerId:'a',validTo:'2026-12-31'}]};
const res=recover(base,'colleferro','tigre','2026-12-29');
assert.equal(res.rows.length,1);assert.equal(res.rows[0].observedAt,'2026-12-28');assert.deepEqual(res.flyers,[{id:'a'}]);
assert.equal(recover(base,'roma','tigre','2026-12-29').rows.length,0);
base.offers[0].observedAt='2026-12-25';assert.equal(recover(base,'colleferro','tigre','2026-12-29','a').rows[0].observedAt,'2026-12-25');
const pan={chain:'tigre',scope:'area',source:'doveconviene',name:'Panettone Tradizionale',priceType:'offer',observedAt:'2026-12-28',flyerId:'a',qty:null};
assert.equal(dedupPrices([{...pan,brand:'Bauli',price:4.99},{...pan,brand:'Balocco',price:2.49},{...pan,brand:'Balocco',price:2.49,flyerId:'other'}]).length,2);
for(const [code,expected] of [[403,1],[429,1],[503,3],[404,18]]){
 let calls=0;
 const r=await harvest(async()=>{calls++;throw Object.assign(new Error('fixture'),{status:code})},'2026-12-28',{wait:async()=>{}});
 assert.equal(calls,expected);assert.equal(r.failures,expected);assert.equal(Boolean(r.stopReason),code!==404);
}}
console.log('Regressioni: marchi distinti, fallback non scaduto, circuit breaker verificati.');

import {reviewQueue} from '../tools/prepare-review.mjs';
{
const base={name:'Latte - 2 litri',price:2.99,priceType:'offer',scope:'area',source:'doveconviene',validTo:'2026-12-31',url:'https://www.doveconviene.it/mock',qty:null};
const offers=[base,{...base,name:'Friggitrice 10 litri'}, {...base,id:'second'},{...base,name:'Latte senza formato'},{...base,name:'Avena 4 litri',validTo:'2026-12-01'},{...base,name:'Yogurt 2 litri',price:null}];
const q=reviewQueue({offers},{today:'2026-12-28'});
assert.equal(q.eligible,1);assert.deepEqual(q.queue[0].allowedFields,['formato','marca']);assert.equal(q.selected,1);
assert.equal(reviewQueue({offers},{today:'2026-12-28',known:[q.queue[0].fingerprint]}).selected,0);
assert.equal(reviewQueue({offers},{today:'2026-12-28',limit:0}).selected,0);
}

import {extractPrice} from '../tools/update-offers.mjs';
assert.deepEqual(quantity('Acqua 6 x 1.5 l'),{value:1.5,unit:'l',count:6});
assert.deepEqual(quantity('Acqua 1. 5 l'),{value:1.5,unit:'l',count:1});
assert.equal(quantity('Friggitrice 10 l'),null);
assert.equal(quantity('Formaggio 200-300 g'),null);
assert.equal(quantity('Formaggio 1,99 €/kg'),null);
assert.equal(quantity('Pasta 500g oppure 1kg'),null);
assert.equal(extractPrice({lowPrice:1,highPrice:3,priceCurrency:'EUR'}),null);
assert.equal(extractPrice({price:1,priceCurrency:'USD'}),null);
assert.equal(extractPrice({price:1,priceCurrency:'EUR'}),1);
console.log('Regressioni: quantità, multipack, prezzi intervallo, valuta e filiale esatta.');
import {createPageCache} from '../tools/page-cache.mjs';
import {collect} from '../tools/collect-prices.mjs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
{
 const day='2026-12-28',host='spesaonline.conad.it',url='https://'+host+'/c/example--1234?page=2';
 const p={id:'conad-online-1',price:1,observedAt:day,validTo:'2027-01-03'};
 const etag='"v1"',date='Mon, 28 Dec 2026 05:00:00 GMT',now=()=>day+'T05:30:00Z';
 const response=(status,html='',h={})=>({status,ok:status===200,url,headers:{get:k=>h[k]||null},text:async()=>html});
 let parses=0,headers;
 const parse=html=>{parses++;return {catalog:[p],pages:2,total:2,categories:['/c/example--1234']};};
 const c=createPageCache({host,today:day,now,fetcher:async(u,o)=>{headers=o.headers;return response(200,'public-card',{etag,'last-modified':date});}});
 const one=await c.page(url,parse,'catalog');assert.equal(parses,1);assert.equal(c.stats.bytes,11);
 assert.equal(headers['If-None-Match'],undefined);assert.ok(!JSON.stringify(c.snapshot()).includes('public-card'));
 const tomorrow='2026-12-29';
 const again=createPageCache({host,today:tomorrow,previous:one.catalog,manifest:c.snapshot(),now,fetcher:async(u,o)=>{headers=o.headers;return response(304);}});
 const two=await again.page(url,parse,'catalog');assert.equal(parses,1);assert.equal(again.stats.notModified,1);
 assert.equal(headers['If-None-Match'],etag);assert.equal(headers['If-Modified-Since'],date);
 assert.equal(two.catalog[0].observedAt,day);assert.equal(two.catalog[0].validTo,p.validTo);assert.equal(two.pages,2);
 const changed=createPageCache({host,today:tomorrow,previous:one.catalog,manifest:c.snapshot(),fetcher:async()=>response(200,'new-public-card',{etag:'"v2"'})});
 await changed.page(url,()=>({catalog:[{...p,price:2,observedAt:tomorrow}],pages:2}),'catalog');
 assert.equal(changed.snapshot().entries['/c/example--1234?page=2'].etag,'"v2"');
 const same=createPageCache({host,today:day,previous:one.catalog,manifest:c.snapshot(),fetcher:async()=>response(200,'public-card')});
 await same.page(url,parse,'catalog');assert.equal(parses,1);assert.equal(same.stats.hashReuse,1);
 const noPrevious=createPageCache({host,today:tomorrow,manifest:c.snapshot(),fetcher:async(u,o)=>{assert.equal(o.headers['If-None-Match'],undefined);return response(304);}});
 await assert.rejects(noPrevious.page(url,parse,'catalog'),/304 senza cache/);
 const expired=createPageCache({host,today:p.validTo,previous:one.catalog,manifest:c.snapshot(),fetcher:async(u,o)=>{assert.equal(o.headers['If-None-Match'],undefined);return response(200,'fresh');}});
 await expired.page(url,parse,'catalog');
 const denied=createPageCache({host,today:tomorrow,previous:one.catalog,manifest:c.snapshot(),fetcher:async()=>response(429,'',{'retry-after':'90'})});
 await assert.rejects(denied.page(url,parse,'catalog'),e=>e.status===429&&e.retryAfter===90000);
 assert.equal(denied.snapshot().entries['/c/example--1234?page=2'].lastChecked,now());assert.equal(denied.stats.errors,1);
 await assert.rejects(c.page('https://'+host+'/c/example--1234?token=secret',parse,'catalog'),/fuori ambito/);
}
{
 // Full collection using local files + mocked public HTTP. Current null beats historical positive price.
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'spesa-regression-'));
 const previousSource=process.env.PRICE_SOURCE;process.env.PRICE_SOURCE='conad';
 try{
  const day=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date());
  const future=new Date(Date.parse(day)+7*86400000).toISOString().slice(0,10);
  const old=id=>({id:'conad-online-'+id,name:'Caffè',brand:'CONAD',chain:'conad-online',chainName:'Conad online',referenceChain:'conad',price:3,priceType:'indicative',referenceOnly:true,catalogOnly:false,scope:'national',qty:null,observedAt:day,validFrom:day,validTo:future,source:'Conad online',url:'https://spesaonline.conad.it/p/caffe--'+id});
  const payload={schema:2,updatedAt:new Date().toISOString(),offers:[old('1'),old('2')],catalog:[old('1'),old('2')],sources:[]};
  const output=path.join(dir,'prices.json'),flyerFile=path.join(dir,'offers.json');
  await fs.writeFile(output,JSON.stringify(payload));await fs.writeFile(flyerFile,JSON.stringify({updatedAt:payload.updatedAt,offers:[]}));
  const card='<div data-product="'+JSON.stringify({code:'1',nome:'Caffè',basePrice:0,defaultImgSrc:'https://spesaonline.conad.it/assets/products/caffe--1/x.jpg'}).replaceAll('"','&#34;')+'"></div><a data-page="2">2</a>';
  const fetcher=async url=>({url,status:url.includes('page=2')?403:200,ok:!url.includes('page=2'),headers:{get:()=>null},text:async()=>card});
  const next=await collect({output,flyerFile,fetcher,wait:async()=>{}});
  assert.equal(next.catalog.find(p=>p.id==='conad-online-1').price,null);
  assert.equal(next.offers.some(p=>p.id==='conad-online-1'),false);
  assert.equal(next.offers.find(p=>p.id==='conad-online-2').price,3);
  assert.equal(next.sources[0].status,'partial');assert.equal(next.sources[0].requests.requests,2);
 }finally{if(previousSource===undefined)delete process.env.PRICE_SOURCE;else process.env.PRICE_SOURCE=previousSource;}
}
console.log('Validator 304, hash, scadenze, errore, manifest pubblico e soppressione prezzo storico Conad verificati.');
import {reviewManifest,validateReview} from '../tools/prepare-review.mjs';
{
 const today='2026-12-28',p={id:'a',chain:'coop',flyerId:'10',name:'Latte - 2 litri',price:2,scope:'area',priceType:'offer',source:'doveconviene',validTo:'2026-12-30',url:'https://www.doveconviene.it/flyer?flyerId=10'};
 const feed={offers:[p],sources:[{name:'DoveConviene',status:'partial',count:1}]};
 const plan=reviewManifest(feed,{today});assert.equal(plan.documents[0].missingQuantity,1);assert.equal(plan.documents[0].flyerId,'10');
 const item=reviewQueue(feed,{today}).queue[0];assert.ok(validateReview(item,{fingerprint:item.fingerprint,field:'formato',value:'2 litri',evidence:'Latte - 2 litri'}));
 assert.ok(!validateReview(item,{fingerprint:item.fingerprint,field:'formato',value:'3 litri',evidence:'Latte - 3 litri'}));
 assert.ok(!validateReview(item,{fingerprint:item.fingerprint,field:'price',value:'2',evidence:'2 litri'}));
}
