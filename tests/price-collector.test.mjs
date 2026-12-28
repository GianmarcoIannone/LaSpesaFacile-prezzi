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
