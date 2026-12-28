import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {createPageCache} from './page-cache.mjs';

const AREA_SLUG = (process.env.OFFERS_CITY || 'roma').trim().toLowerCase();
const AREA_NAME = process.env.OFFERS_CITY_NAME || AREA_SLUG.charAt(0).toUpperCase() + AREA_SLUG.slice(1);
const OUTPUT_PATH = path.resolve(process.env.OFFERS_OUTPUT || 'offers-data.json');
const ALLOW_SMALL_DATASET = process.env.ALLOW_SMALL_DATASET === '1';

const CHAINS = [
  ['conad', 'Conad', 'conad'],
  ['conad-superstore', 'Conad Superstore', 'conad-superstore'],
  ['conad-city', 'Conad City', 'conad-city'],
  ['coop', 'Coop', 'coop'],
  ['ipercoop', 'Ipercoop', 'ipercoop'],
  ['carrefour-express', 'Carrefour Express', 'carrefour-express'],
  ['carrefour-market', 'Carrefour Market', 'carrefour-market'],
  ['carrefour-ipermercati', 'Carrefour Iper', 'carrefour-ipermercati'],
  ['lidl', 'Lidl', 'lidl'],
  ['eurospin', 'Eurospin', 'eurospin'],
  ['penny', 'Penny', 'penny'],
  ['todis', 'Todis', 'todis'],
  ['md', 'MD', 'md'],
  ['esselunga', 'Esselunga', 'esselunga'],
  ['tigre', 'Tigre', 'tigre'],
  ['dem', 'Dem', 'dem'],
  ['elite', 'Elite', 'elite-supermercati'],
  ['pewex', 'Pewex', 'pewex']
].map(([slug, name, dc]) => ({ slug, name, dc }));

const USER_AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124 Safari/537.36';

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function normalize(value) {
  return String(value || '')
    .toLocaleLowerCase('it-IT')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function shortHash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 16);
}

function toIsoDate(value, fallback = '') {
  if (!value) return fallback;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toISOString().slice(0, 10);
}

function numberFrom(value) {
  if (value === null || value === undefined || value === '') return null;
  const normalized = String(value).replace(/\s/g, '').replace(',', '.').replace(/[^0-9.-]/g, '');
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function flattenJsonLd(value, out = []) {
  if (Array.isArray(value)) {
    value.forEach(item => flattenJsonLd(item, out));
    return out;
  }
  if (!value || typeof value !== 'object') return out;
  out.push(value);
  if (Array.isArray(value['@graph'])) flattenJsonLd(value['@graph'], out);
  if (Array.isArray(value.itemListElement)) flattenJsonLd(value.itemListElement, out);
  if (value.item && typeof value.item === 'object') flattenJsonLd(value.item, out);
  if (value.mainEntity) flattenJsonLd(value.mainEntity, out);
  if (value.makesOffer) flattenJsonLd(value.makesOffer, out);
  return out;
}

function extractJsonLd(html) {
  const nodes = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(re)) {
    const raw = match[1].trim();
    if (!raw) continue;
    try {
      flattenJsonLd(JSON.parse(raw), nodes);
    } catch {
      // Una singola struttura JSON-LD rotta non deve bloccare l'intero aggiornamento.
    }
  }
  return nodes;
}

async function fetchText(url, retries = 2, stats) {
  let lastError;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      if(stats)stats.requests++;
      const response = await fetch(url, {
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'text/html,application/xhtml+xml',
          'Accept-Language': 'it-IT,it;q=0.9,en;q=0.7'
        },
        redirect: 'follow',
        signal: AbortSignal.timeout(20000)
      });
      if(response.url && new URL(response.url).host!=='www.doveconviene.it')throw Error('Redirect fuori ambito');
      if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`),{status:response.status});
      const html=await response.text();if(stats)stats.bytes+=Buffer.byteLength(html);return html;
    } catch (error) {
      lastError = error;if(stats)stats.errors++;
      if([401,403,429].includes(error.status))throw error;
      if (attempt < retries) await sleep(1000 * (attempt + 1));
    }
  }
  throw lastError;
}

function absoluteUrl(value) {
  if (!value) return '';
  try {
    return new URL(value, 'https://www.doveconviene.it').href;
  } catch {
    return '';
  }
}

function typeNames(node) {
  const type = node && node['@type'];
  return Array.isArray(type) ? type.map(String) : type ? [String(type)] : [];
}

function isType(node, expected) {
  return typeNames(node).some(type => type.toLowerCase() === expected.toLowerCase());
}

export function flyersFromHtml(html) {
  const nodes = extractJsonLd(html);
  const flyers = [];
  for (const node of nodes) {
    if (!['SaleEvent','OfferCatalog','Offer'].some(type=>isType(node,type))) continue;
    const url = absoluteUrl(node.url || node['@id']);
    if (!url.includes('flyerId=') || !/^https:\/\/www\.doveconviene\.it\//.test(url)) continue;
    flyers.push({id:url.match(/[?&]flyerId=(\d+)/)?.[1] || shortHash(url), title:node.name || 'Volantino',validFrom:toIsoDate(node.startDate || node.validFrom),validTo:toIsoDate(node.endDate || node.validThrough),url});
  }
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date());
  return [...new Map(flyers.filter(f=>(!f.validFrom || f.validFrom<=today) && (!f.validTo || f.validTo>=today)).map(f=>[f.id,f])).values()];
}

async function discoverFlyers(chain,stats) {
  const url = `https://www.doveconviene.it/${encodeURIComponent(AREA_SLUG)}/volantino/${encodeURIComponent(chain.dc)}`;
  console.log(`[${chain.name}] ricerca volantini: ${url}`);
  const html = await fetchText(url,2,stats);
  return flyersFromHtml(html);
}

function extractOfferObject(productNode) {
  const raw = productNode.offers;
  if (Array.isArray(raw)) return raw.length===1 ? raw[0] : null;
  return raw && typeof raw === 'object' ? raw : null;
}

export function extractPrice(offer) {
  if (!offer || offer.priceCurrency && offer.priceCurrency!=='EUR') return null;
  // A low/high range is not a known selling price. Do not select one end arbitrarily.
  const low=numberFrom(offer.lowPrice),high=numberFrom(offer.highPrice);
  if(low!=null&&high!=null&&low!==high&&offer.price==null)return null;
  return numberFrom(
    offer.price ??
    offer.lowPrice ??
    offer.highPrice ??
    offer.priceSpecification?.price
  );
}

function extractOriginalPrice(product, offer) {
  const candidates = [
    offer?.highPrice,
    offer?.priceSpecification?.maxPrice,
    product?.price,
    product?.listPrice
  ].map(numberFrom).filter(Number.isFinite);
  return candidates.length ? Math.max(...candidates) : null;
}

function categoryFor(name) {
  const text = normalize(name);
  const groups = [
    ['casa', ['detersiv', 'sgrassator', 'candeggina', 'ammorbident', 'lavatrice', 'lavapiatt', 'carta igienica', 'scottex', 'spugna', 'sacchi']],
    ['persona', ['shampoo', 'balsamo', 'bagnoschiuma', 'sapone', 'dentifric', 'spazzolino', 'deodor', 'rasoio', 'assorbent', 'salvaslip']],
    ['animali', ['crocchette', 'cane', 'gatto', 'lettiera', 'traversine', 'pet food']],
    ['ortofrutta', ['mela', 'pera', 'banana', 'arancia', 'limone', 'pomodor', 'insalat', 'patat', 'carot', 'zucchin', 'verdura', 'frutta']],
    ['latticini', ['latte', 'formagg', 'mozzarell', 'parmigian', 'grana', 'ricotta', 'burro', 'yogurt', 'uova', 'uovo']],
    ['carne', ['pollo', 'tacchin', 'manzo', 'suino', 'maiale', 'vitello', 'salsicci', 'prosciutt', 'salame', 'mortadell', 'wurstel']],
    ['pesce', ['salmone', 'tonno', 'orata', 'spigola', 'merluzzo', 'gamber', 'calamar', 'polpo', 'cozze', 'vongole']],
    ['surgelati', ['surgelat', 'gelato', 'bastoncini', 'pizza surgelata']],
    ['bevande', ['acqua', 'cola', 'pepsi', 'fanta', 'succo', 'aranciata', 'the', 'te ', 'caffe', 'bibita']]
  ];
  for (const [category, terms] of groups) {
    if (terms.some(term => text.includes(normalize(term)))) return category;
  }
  return 'dispensa';
}

function splitBrand(name) {
  const text = String(name || '').trim();
  const dash = text.match(/^(.{2,40}?)\s[-–—]\s(.+)$/);
  if (!dash) return { name: text, brand: null };
  return { brand: dash[1].trim(), name: dash[2].trim() };
}

function parseFlyer(html,chain,flyer,today) {
  const nodes = extractJsonLd(html);
  const products = [];

  for (const node of nodes) {
    if (!isType(node, 'Product') || !node.name) continue;
    const offerObject = extractOfferObject(node);
    const price = extractPrice(offerObject);
    if (!Number.isFinite(price) || price <= 0) continue;

    const rawName = String(node.name).trim();
    const split = splitBrand(rawName);
    const validFrom = toIsoDate(offerObject?.validFrom || flyer.validFrom);
    const validTo = toIsoDate(offerObject?.priceValidUntil || offerObject?.validThrough || flyer.validTo);
    const originalPrice = extractOriginalPrice(node, offerObject);
    const discountPct = originalPrice && originalPrice > price
      ? Math.round((1 - price / originalPrice) * 1000) / 10
      : null;

    products.push({
      id: shortHash(`${chain.slug}|${flyer.id}|${normalize(rawName)}|${price}`),
      source: 'doveconviene',
      chain: chain.slug,
      chainName: chain.name,
      flyerId: flyer.id,
      flyerTitle: flyer.title,
      validFrom,
      validTo,
      observedAt:today,
      name: split.name,
      brand: split.brand,
      rawName,
      price,
      originalPrice: originalPrice && originalPrice > price ? originalPrice : null,
      discountPct: discountPct && discountPct > 0 ? discountPct : null,
      qty: null,
      unitPrice: null,
      category: categoryFor(rawName),
      url: flyer.url
    });
  }

  return products;
}

function readPrevious() {
  try {
    if (!fs.existsSync(OUTPUT_PATH)) return null;
    return JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
  } catch {
    return null;
  }
}

function qualityGuard(nextOffers, previous) {
  if (!nextOffers.length) throw new Error('Nessuna offerta estratta: il file esistente non verrà sostituito.');
  const oldCount = Array.isArray(previous?.offers) ? previous.offers.length : 0;
  if (!ALLOW_SMALL_DATASET && oldCount >= 100 && nextOffers.length < Math.max(20, Math.floor(oldCount * 0.25))) {
    throw new Error(`Dataset anomalo: ${nextOffers.length} offerte contro ${oldCount} precedenti. Imposta ALLOW_SMALL_DATASET=1 solo se la riduzione è attesa.`);
  }
}

function writeAtomically(payload) {
  const directory = path.dirname(OUTPUT_PATH);
  fs.mkdirSync(directory, { recursive: true });
  const temp = `${OUTPUT_PATH}.tmp`;
  fs.writeFileSync(temp, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  fs.renameSync(temp, OUTPUT_PATH);
}

// Keep only still-valid, previously observed rows for the affected area/chain/flyer.
export function recoverFlyer(previous,area,chain,today,flyerId=null) {
  if(previous?.area?.id!==area || !previous.updatedAt) return {rows:[],flyers:[]};
  const rows=(previous.offers || []).filter(p=>p.chain===chain && (!flyerId || p.flyerId===flyerId) &&
    p.validTo>=today && (!p.validFrom || p.validFrom<=today)).map(p=>({...p,observedAt:p.observedAt ||
      new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date(previous.updatedAt))}));
  const ids=new Set(rows.map(p=>p.flyerId));
  return {rows,flyers:(previous.chains || []).find(c=>c.slug===chain)?.flyers?.filter(f=>ids.has(f.id)) || []};
}

async function main() {
  const startedAt = Date.now();
  const allOffers = [];
  const chainsMeta = [];
  const previous = readPrevious();
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Rome'}).format(new Date());
  const recovered=[];
  const flyCache=createPageCache({host:'www.doveconviene.it',today,previous:previous?.area?.id===AREA_SLUG?previous.offers:[],manifest:previous?.area?.id===AREA_SLUG?previous.pageCache:undefined,limit:100,maxBytes:128*1024,timeout:20000});
  const discoveryStats={requests:0,bytes:0,errors:0};let hostBlocked=false;
  const blocked=e=>[401,403,429].includes(e.status);
  const recover=(chain,meta,id=null)=>{
    const saved=recoverFlyer(previous,AREA_SLUG,chain.slug,today,id);
    allOffers.push(...saved.rows);meta.push(...saved.flyers);
    recovered.push({chain:chain.slug,flyerId:id,count:saved.rows.length});
  };

  console.log(`Aggiornamento offerte per ${AREA_NAME} (${AREA_SLUG})`);

  for (const chain of CHAINS) {
    const meta=[];
    try {
      if(hostBlocked){recover(chain,meta);if(meta.length)chainsMeta.push({slug:chain.slug,name:chain.name,flyers:meta});continue;}
      const flyers = await discoverFlyers(chain,discoveryStats);
      for (const flyer of flyers) {
        try {
          if(hostBlocked){recover(chain,meta,flyer.id);continue;}
          const {offers}=await flyCache.page(flyer.url,html=>({offers:parseFlyer(html,chain,flyer,today)}),'offers');
          if (offers.length) {
            allOffers.push(...offers);
            meta.push({
              id: flyer.id,
              title: flyer.title,
              validFrom: flyer.validFrom,
              validTo: flyer.validTo,
              url: flyer.url,
              products: offers.length
            });
          }else recover(chain,meta,flyer.id);
        } catch (error) {
          if(blocked(error))hostBlocked=true;
          recover(chain,meta,flyer.id);
          console.warn(`  Volantino ignorato (${flyer.url}): ${error.message}`);
        }
        await sleep(250);
      }

    } catch (error) {
      if(blocked(error))hostBlocked=true;
      recover(chain,meta);
      console.warn(`[${chain.name}] non aggiornato: ${error.message}`);
    }
    if(meta.length) chainsMeta.push({slug:chain.slug,name:chain.name,flyers:meta});
  }

  const deduped = [];
  const seen = new Set();
  for (const offer of allOffers) {
    const key = JSON.stringify([offer.chain,offer.flyerId,normalize(offer.brand),normalize(offer.name),offer.price,offer.validFrom,offer.validTo]);
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(offer);
  }

  deduped.sort((a, b) => a.price - b.price || a.chainName.localeCompare(b.chainName, 'it'));
  qualityGuard(deduped, previous);

  const contentHash = shortHash(JSON.stringify(deduped));
  const payload = {
    schema: 1,
    updatedAt: new Date().toISOString(),
    area: { id: AREA_SLUG, name: AREA_NAME },
    source: {
      name: 'DoveConviene',
      url: `https://www.doveconviene.it/${AREA_SLUG}`
    },
    contentHash,
    recovered,
    pageCache:flyCache.snapshot(),
    requests:{...flyCache.stats,requests:flyCache.stats.requests+discoveryStats.requests,bytes:flyCache.stats.bytes+discoveryStats.bytes,errors:flyCache.stats.errors+discoveryStats.errors},
    chains: chainsMeta,
    offers: deduped
  };

  if (previous?.contentHash === contentHash) {
    console.log(`Prezzi invariati: aggiorno la data della raccolta verificata (${deduped.length} offerte).`);
  }

  writeAtomically(payload);
  console.log(`Salvate ${deduped.length} offerte da ${chainsMeta.length} catene in ${OUTPUT_PATH}.`);
  console.log(`Durata: ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => {
  console.error(`Aggiornamento fallito: ${error.message}`);
  process.exitCode = 1;
});
