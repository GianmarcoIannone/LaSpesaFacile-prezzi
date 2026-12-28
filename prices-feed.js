/* Feed pubblico separato dai dati personali, con fallback offline. */
(() => {
  'use strict';
  const URL = 'https://raw.githubusercontent.com/GianmarcoIannone/LaSpesaFacile-prezzi/main/prices-data.json';
  const KEY = 'prices-feed-v1';
  const dateValid = value => typeof value==='string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0,10)===value;
  function validate(data) {
    if (!data || data.schema !== 2 || !Array.isArray(data.offers) || !data.offers.length ||
        data.offers.length > 30000 || !Number.isFinite(Date.parse(data.updatedAt)) || Date.parse(data.updatedAt)>Date.now()+86400000) throw new Error('Listino non valido');
    for (const p of data.offers) {
      if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || typeof p.chain !== 'string' ||
          !Number.isFinite(p.price) || p.price <= 0 || p.price > 10000 ||
          !['offer','regular','indicative'].includes(p.priceType) || !dateValid(p.observedAt) ||
          !dateValid(p.validTo) || p.validFrom && !dateValid(p.validFrom) ||
          !['area','national','store'].includes(p.scope) ||
          p.scope==='store' && !/^[nwr]\d+$/.test(p.storeId || '') ||
          p.originalPrice!=null && (!Number.isFinite(p.originalPrice) || p.originalPrice<=0) ||
          p.qty && (!Number.isFinite(p.qty.value) || p.qty.value<=0 || p.qty.count!=null && (!Number.isInteger(p.qty.count) || p.qty.count<=0) || !['kg','g','gr','ml','cl','l','lt','pz'].includes(p.qty.unit)) ||
          p.unitPrice && (!Number.isFinite(p.unitPrice.value) || p.unitPrice.value<=0 || !['kg','l','pz'].includes(p.unitPrice.per))) throw new Error('Prezzo non valido');
    }
    if(data.catalog != null){
      if(!Array.isArray(data.catalog) || data.catalog.length>20000) throw new Error('Catalogo non valido');
      for(const p of data.catalog) if(!p || typeof p.id!=='string' || typeof p.name!=='string' || p.name.length>1000 || p.chain!=='conad-online' || p.referenceChain!=='conad' || p.priceType!=='indicative' || p.catalogOnly!==(p.price===null) || p.source!=='Conad online' || !p.referenceOnly || !/^https:\/\/spesaonline\.conad\.it\/p\//.test(p.url || '') || !dateValid(p.observedAt) || !dateValid(p.validTo) || p.price!==null && (!Number.isFinite(p.price) || p.price<=0 || p.price>10000)) throw new Error('Prodotto catalogo non valido');
    }
    return data;
  }
  const italyDate=(date=new Date())=>new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(date);
  const validCoords=p=>p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat)<=90 && Math.abs(p.lon)<=180;
  function distanceKm(a,b){
    const r=Math.PI/180,dy=(a.lat-b.lat)*r,dx=(a.lon-b.lon)*r;
    const h=Math.sin(dy/2)**2+Math.cos(a.lat*r)*Math.cos(b.lat*r)*Math.sin(dx/2)**2;
    return 12742*Math.asin(Math.sqrt(Math.min(1,Math.max(0,h))));
  }
  function available(data, place, today = italyDate()) {
    if (!data) return [];
    return data.offers.filter(p => {
      if (p.observedAt>today || p.validTo < today || p.validFrom && p.validFrom > today) return false;
      if (p.scope === 'national') return true;
      const area=data.area;
      if(!validCoords(place)||!validCoords(area)||!Number.isFinite(area.radiusKm)||area.radiusKm<=0)return false;
      if(distanceKm(place,area)>area.radiusKm)return false;
      // A receipt for an exact branch is not a price for any branch of this chain.
      if(p.scope==='store')return Boolean(place.storeId && p.storeId===place.storeId);
      return p.scope==='area';
    });
  }
  async function refresh({read,write,fetcher=fetch,online=true,url=URL,timeout=6500}) {
    let cached = null;
    try { const record=await read(KEY); if(record) cached=validate(record); } catch { /* Cache assente o danneggiata. */ }
    if (!online) return {data:cached,status:'offline'};
    const controller=new AbortController();
    let timer;
    try {
      const incoming = await Promise.race([
        (async()=>{
          const response=await fetcher(url,{cache:'no-store',signal:controller.signal});
          if (!response.ok) throw new Error('Listino non raggiungibile');
          return validate(await response.json());
        })(),
        new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(new Error('Timeout'));},timeout);}),
      ]);
      if (cached && Date.parse(incoming.updatedAt)<Date.parse(cached.updatedAt)) return {data:cached,status:'cached'};
      // Un problema di spazio non impedisce di usare il feed appena scaricato.
      try { await write(KEY,incoming); } catch { /* Cache precedente preservata. */ }
      return {data:incoming,status:'updated'};
    } catch { return {data:cached,status:cached?'cached':'unavailable'}; }
    finally {clearTimeout(timer);}
  }
  const api={validate,available,refresh,URL,KEY};
  if(typeof module!=='undefined' && module.exports) module.exports=api;
  else window.PricesFeed=api;
})();
