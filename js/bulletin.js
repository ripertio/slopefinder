// Avalanche bulletin (EAWS data): finds the region, loads and stores the bulletin, shows chip and sheet.
// The current bulletin stays in this module; others get it through usableBulletin().
import {$,DE,el,load,save,tpl} from './util.js';
import {NAMES,LEVELS,bound,ratings} from './risk.js';

export const REGIONS=['DE-BY','AT-08','AT-07'];
const BULL='https://static.avalanche.report/eaws_bulletins/';
const LEVEL_BG=['#D5DFEB','#B5DC6A','#F2D43D','#F28C28','#E0342B','#7A1F1F'];
const PROBLEM={new_snow:'Neuschnee',wind_slab:'Triebschnee',persistent_weak_layers:'Altschnee',wet_snow:'Nassschnee',gliding_snow:'Gleitschnee',cornices:'Wechten',no_distinct_avalanche_problem:'Kein ausgeprägtes Lawinenproblem',favourable_situation:'Günstige Situation'};
const PERIOD={earlier:'vormittags',later:'nachmittags'};
let bulletin=null, bulletinNote='', shownKey=null, regionCache={};
function ago(t){
  const m=(Date.now()-t)/6e4;
  return m<60?`vor ${Math.max(1,Math.round(m))} min`:m<2880?`vor ${Math.round(m/60)} h`:`vor ${Math.round(m/1440)} Tagen`;
}
export const validNow=(b,now=Date.now())=>Date.parse(b.validTime.startTime)<=now&&now<Date.parse(b.validTime.endTime);

function inRing(x,y,ring){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const [xi,yi]=ring[i], [xj,yj]=ring[j];
    if((yi>y)!==(yj>y) && x<(xj-xi)*(y-yi)/(yj-yi)+xi) inside=!inside;
  }
  return inside;
}
// region outlines: the service worker keeps a copy for offline use
export async function regionFeatures(code){
  if(!regionCache[code]){
    const r=await fetch(`https://regions.avalanches.org/micro-regions/${code}_micro-regions.geojson.json`);
    if(!r.ok) throw new Error('Regionsdatei '+r.status);
    regionCache[code]=(await r.json()).features;
  }
  return regionCache[code];
}
async function findRegion(lat,lon){
  const today=new Date().toISOString().slice(0,10);
  for(const code of REGIONS){
    for(const f of await regionFeatures(code)){
      const p=f.properties;
      if((p.end_date&&p.end_date<today)||(p.start_date&&p.start_date>today)) continue;
      const polys=f.geometry.type==='Polygon'?[f.geometry.coordinates]:f.geometry.coordinates;
      if(polys.some(q=>inRing(lon,lat,q[0])&&!q.slice(1).some(h=>inRing(lon,lat,h)))) return {code,id:p.id};
    }
  }
  return null;
}
// The current bulletin file of a warning service, stored with the time it was fetched.
// Throws when offline or when the answers take longer than BULL_TIMEOUT in total; returns null when no current file exists.
const BULL_TIMEOUT=5000;
export async function fetchBulletinFile(code){
  const now=Date.now(), signal=AbortSignal.timeout(BULL_TIMEOUT); // one limit for all addresses together
  // a bulletin published in the afternoon is filed under the next day
  for(const offset of [1,0]){
    const day=new Date(now+offset*864e5).toISOString().slice(0,10);
    for(const suffix of ['.de.json','.json']){
      const res=await fetch(`${BULL}${day}/${day}-${code}${suffix}`,{signal});
      if(!res.ok) continue;
      const list=(await res.json()).bulletins||[];
      if(list.some(b=>validNow(b,now))){ save('bulletins:'+code,{fetchedAt:now,bulletins:list}); return list; }
    }
  }
  return null;
}
async function fetchBulletin(code,id){
  return (await fetchBulletinFile(code))?.find(b=>b.regions.some(r=>r.regionID===id)&&validNow(b))||null;
}
// newest stored bulletin for a region, for offline use
function storedBulletin(code,id){
  const s=load('bulletins:'+code);
  const b=s?.bulletins.filter(b=>b.regions.some(r=>r.regionID===id))
    .sort((a,c)=>Date.parse(c.validTime.endTime)-Date.parse(a.validTime.endTime))[0];
  return b?{b,fetchedAt:s.fetchedAt}:null;
}
export function problemHits(p,h,aspect){
  const lo=bound(p.elevation?.lowerBound,'lower'), hi=bound(p.elevation?.upperBound,'upper');
  return (!p.aspects?.length||p.aspects.includes(aspect)) && (lo===null||h>=lo) && (hi===null||h<=hi);
}
function elevationText(e){
  const t=v=>v==='treeline'?'Waldgrenze':v+' m', lo=e?.lowerBound, hi=e?.upperBound;
  return lo&&hi?`${t(lo)} bis ${t(hi)}`:lo?`ab ${t(lo)}`:hi?`bis ${t(hi)}`:'alle Höhenlagen';
}
// "NW bis O" for a contiguous range, otherwise a list
export function aspectText(list,sep){
  if(!list?.length||list.length>=8) return 'alle';
  const set=new Set(list), starts=NAMES.filter((n,i)=>set.has(n)&&!set.has(NAMES[(i+7)%8]));
  if(starts.length!==1) return NAMES.filter(n=>set.has(n)).map(n=>DE[n]).join(', ');
  let i=NAMES.indexOf(starts[0]); const first=NAMES[i];
  while(set.has(NAMES[(i+1)%8])) i=(i+1)%8;
  return first===NAMES[i]?DE[first]:DE[first]+sep+DE[NAMES[i]];
}
const problemName=p=>p?PROBLEM[p.problemType]||p.problemType:'Kein Lawinenproblem angegeben';
export const maxLevel=b=>Math.max(0,...ratings(b).map(r=>LEVELS[r.mainValue][0]));
function dangerText(b){
  const r=ratings(b);
  if(!r.length) return 'Keine Gefahrenstufe angegeben';
  if(new Set(r.map(x=>x.mainValue)).size===1) return 'Gefahrenstufe '+LEVELS[r[0].mainValue][1];
  return 'Gefahrenstufe '+[...new Set(r.map(x=>`${LEVELS[x.mainValue][1]} ${elevationText(x.elevation)}${PERIOD[x.validTimePeriod]?' ('+PERIOD[x.validTimePeriod]+')':''}`))].join(', ');
}
// bulletin texts can carry <br/> and other markup: keep line breaks, drop tags (shown as text only)
const plain=t=>t.replace(/<br\s*\/?>/gi,'\n').replace(/<[^>]*>/g,'');
function setLevel(node,n,unknown){
  node.textContent=n||unknown; node.style.background=LEVEL_BG[n]; node.style.backgroundImage=''; node.style.color=n===5?'#fff':'';
}
// an expired bulletin is shown for information but never used to filter slopes. Checked at every use: it can expire while the app is open
const isExpired=x=>!!x&&Date.now()>=Date.parse(x.b.validTime.endTime);
export const usableBulletin=()=>bulletin&&!isExpired(bulletin)?bulletin:null;
const published=b=>Date.parse(b.b.publicationTime)||b.fetchedAt;
// always visible in the chip: when the bulletin was published and until when it is valid
const dayTime=t=>new Date(t).toLocaleString('de-DE',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
function dateText(){
  if(!bulletin) return (loading?'bis dahin gelten ':'')+'alle Steilhänge '+(loading?'':'gelten ')+'als kritisch';
  const day=new Date(published(bulletin)||Date.parse(bulletin.b.validTime.startTime)).toLocaleDateString('de-DE',{day:'2-digit',month:'2-digit'});
  const end=dayTime(bulletin.b.validTime.endTime);
  return isExpired(bulletin)?`Stand ${ago(published(bulletin))} · abgelaufen ${end}`:`vom ${day} · gültig bis ${end}`;
}
const LOADING='Lagebericht wird geladen…';
let loading=false; // for a new place: there is no bulletin yet
let chipFor=null; // the usable bulletin the chip shows
function updateChip(){
  const expired=isExpired(bulletin); chipFor=usableBulletin();
  $('chip').classList.toggle('warn',expired); $('chipWarn').hidden=!expired;
  $('chipWarn').textContent=expired?(renewing?'Neuer wird geladen':'Kein neuer verfügbar')+': alle Steilhänge gelten als kritisch':'';
  $('chip').setAttribute('aria-label',expired?'Lawinenbericht öffnen: abgelaufen, alle Steilhänge gelten als kritisch':'Lawinenbericht öffnen');
  $('chipDate').textContent=dateText();
  if(!bulletin){
    setLevel($('chipLvl'),0,loading?'·':'!'); $('chipTxt').textContent=loading?LOADING:'Kein gültiger Lagebericht';
  }else if(expired){
    setLevel($('chipLvl'),0,'!'); $('chipTxt').textContent='Lagebericht abgelaufen';
  }else{
    const problems=bulletin.b.avalancheProblems||[], main=problems[0];
    setLevel($('chipLvl'),maxLevel(bulletin.b),'?');
    levelBar($('chipLvl'),bulletin.b);
    $('chipTxt').textContent=bulletin.offline?`Stand ${ago(published(bulletin))}`:'';
    $('chipTxt').hidden=!bulletin.offline;
    if(main){ // symbols for the main problem; the others are in the sheet
      const box=$('chipSym'); box.replaceChildren(problemIcon(main),aspectRose(main.aspects),elevIcon(main.elevation));
      if(problems.length>1) el('span',`+${problems.length-1}`,box,'more');
      box.hidden=false; $('chip').classList.add('sym');
      $('chip').setAttribute('aria-label',`Lawinenbericht öffnen: Gefahrenstufe ${maxLevel(bulletin.b)}, ${problemName(main)}, ${aspectText(main.aspects,' bis ')}, ${elevationText(main.elevation)}`);
      return;
    }
    $('chipTxt').textContent=dangerText(bulletin.b)+(bulletin.offline?` · Stand ${ago(published(bulletin))}`:'');
    $('chipTxt').hidden=false;
  }
  $('chipSym').hidden=true; $('chip').classList.remove('sym'); $('chipTxt').hidden=false;
}
// ---- symbols: SVG templates in icons/ui (rose, elevation, compass), EAWS pictograms in icons/problems ----
const SYM_BLUE='#5B9BE0';
// level bar: one colour, or split by elevation (upper part = level above the bound)
function levelBar(node,b){
  const r=ratings(b), hiR=r.find(x=>x.elevation?.lowerBound), loR=r.find(x=>x.elevation?.upperBound);
  node.style.backgroundImage=hiR&&loR&&hiR.mainValue!==loR.mainValue
    ?`linear-gradient(${LEVEL_BG[LEVELS[hiR.mainValue][0]]} 50%,${LEVEL_BG[LEVELS[loR.mainValue][0]]} 50%)`:'';
}
// official pictogram if present (icons/problems/<problemType>.svg or .png), else the name
function problemIcon(p){
  const img=new Image(); img.alt=problemName(p); img.title=problemName(p);
  const name=document.createElement('span'); name.className='pname'; name.textContent=problemName(p);
  let tried=0; img.onerror=()=>{ if(++tried===1) img.src=`icons/problems/${p.problemType}.png`; else img.replaceWith(name); };
  img.src=`icons/problems/${p.problemType}.svg`;
  return img;
}
// aspect rose (icons/ui/aspect-rose.svg): listed aspects blue
function aspectRose(list){
  const on=new Set(list?.length?list:NAMES), e=tpl('aspect-rose',40,40);
  for(const n of NAMES) if(on.has(n)) e.$(n).setAttribute('fill',SYM_BLUE);
  return e;
}
// elevation (icons/ui/elevation.svg): affected part of the mountain blue, arrow and bound(s)
function elevIcon(el_){
  const lo=el_?.lowerBound, hi=el_?.upperBound, t=v=>v==='treeline'?'Waldgr.':v+'m';
  const band=lo&&hi?[10,26]:lo?[0,22]:hi?[22,40]:[0,40], lines=lo&&hi?[10,26]:lo||hi?[22]:[]; // y, 0 = summit
  const icon=tpl('elevation',44,40), b=icon.$('band');
  b.setAttribute('y',band[0]); b.setAttribute('height',band[1]-band[0]);
  ['line1','line2'].forEach((id,i)=>{ const l=icon.$(id);
    if(lines[i]===undefined) l.setAttribute('visibility','hidden');
    else{ l.setAttribute('y1',lines[i]); l.setAttribute('y2',lines[i]); l.setAttribute('visibility','visible'); } });
  const box=document.createElement('span'); box.className='elev'; box.append(icon);
  if(lo||hi) el('span',lo&&hi?`${t(lo)}–${t(hi)}`:lo?`↑ ${t(lo)}`:`↓ ${t(hi)}`,box);
  return box;
}
export function showBulletin(){
  const box=$('bull'); box.replaceChildren();
  const fold=el('button','',box,'collapse'); fold.setAttribute('aria-label','Einklappen'); fold.onclick=()=>box.close();
  fold.innerHTML='<img src="icons/ui/collapse.svg" width="14" height="14" alt="">';
  const f=t=>new Date(t).toLocaleString('de-DE',{dateStyle:'short',timeStyle:'short'});
  const label=el('div','Lawinenbericht',box,'label'), head=el('div','',box,'head');
  const badge=el('div','',head,'badge'), titles=el('div','',head);
  if(!bulletin){
    setLevel(badge,0,'!');
    el('h1',loading?LOADING:'Kein gültiger Lagebericht',titles);
    if(bulletinNote) el('p',bulletinNote,box);
    el('p','In der Ansicht „Nur Brennpunkte laut Lagebericht“ werden darum alle Steilhänge eingefärbt.',box);
  }else{
    const expired=isExpired(bulletin), {b,name,id}=bulletin, [main,...rest]=b.avalancheProblems||[];
    label.textContent=`Lawinenbericht · ${name||id} · `+(expired?'abgelaufen':bulletin.offline?'offline gespeichert':`gültig bis ${f(b.validTime.endTime)}`);
    setLevel(badge,maxLevel(b),'?'); levelBar(badge,b);
    const lv=maxLevel(b);
    el('h1',lv?`Stufe ${lv} · ${Object.values(LEVELS).find(x=>x[0]===lv)[1]}`:'Gefahrenstufe unbekannt',titles);
    if(ratings(b).length!==1) el('div',dangerText(b),titles); // split by elevation or time of day, or none given
    if(bulletin.offline||expired){
      const pub=published(bulletin);
      el('p',`${bulletin.offline?'Offline: ':''}Stand ${f(pub)} (${ago(pub)}). Neuere Meldungen sind möglich.`
        +(expired?`\nAbgelaufen seit ${f(b.validTime.endTime)}. Brennpunkte werden darum nicht gefiltert, alle Steilhänge sind eingefärbt.`
          :` Gültig bis ${f(b.validTime.endTime)}.`),box,'warn');
    }
    if(!main) el('p','Kein Lawinenproblem angegeben. Die Beschreibung kann trotzdem Gefahren nennen.',box);
    for(const p of [main,...rest].filter(Boolean)){ // every problem as a card with the symbols
      const card=el('div','',box,'prob'), sy=el('div','',card,'syms');
      sy.append(problemIcon(p),aspectRose(p.aspects),elevIcon(p.elevation));
      el('strong',problemName(p),card);
      el('span',`Exposition ${aspectText(p.aspects,' bis ')} · ${elevationText(p.elevation)}`
        +(PERIOD[p.validTimePeriod]?` · ${PERIOD[p.validTimePeriod]}`:''),card,'txt');
    }
    const more=el('details','',box);
    el('summary','Beschreibung',more);
    for(const text of [b.avalancheActivity?.highlights,b.avalancheActivity?.comment,b.snowpackStructure?.comment,b.travelAdvisory?.comment]) if(text) el('p',plain(text),more);
    el('p',`Region ${name||''} (${id}) · gültig ${f(b.validTime.startTime)} bis ${f(b.validTime.endTime)}`,more);
    const a=el('a','Offizieller Lagebericht',el('p','',more)); a.href=/^https:/.test(b.source?.provider?.website)?b.source.provider.website:'https://www.avalanches.org/'; a.target='_blank'; a.rel='noopener';
  }
  if(!box.open) box.showModal();
  box.focus();
}
// -> {bulletin, note}: from the network, else the stored one; without a bulletin the note says why
async function findBulletin(lat,lon){
  try{
    const region=await findRegion(lat,lon);
    if(!region) return {bulletin:null,note:'Dieser Standort liegt außerhalb der abgedeckten Regionen (Bayern, Vorarlberg, Tirol).'};
    const entry=(b,more)=>({bulletin:{b,id:region.id,name:b.regions.find(r=>r.regionID===region.id)?.name,...more},note:''});
    let b;
    try{ b=await fetchBulletin(region.code,region.id); }
    catch(e){
      const s=storedBulletin(region.code,region.id);
      return s?entry(s.b,{offline:true,fetchedAt:s.fetchedAt})
        :{bulletin:null,note:`Keine Verbindung zum Lagebericht-Dienst, und für Region ${region.id} ist kein Lagebericht gespeichert.`};
    }
    return b?entry(b):{bulletin:null,note:`Für Region ${region.id} wurde kein gültiger Lagebericht gefunden. Bitte beim offiziellen Lawinenwarndienst nachsehen.`};
  }catch(e){ return {bulletin:null,note:'Der Lagebericht konnte nicht geladen werden: '+e.message}; }
}
let triedAt=-Infinity; // last try to replace an expired bulletin
let place=null, loads=0; // position of the bulletin; number of the latest load, an earlier one that ends later is dropped
// -> false if another load has started meanwhile
export async function loadBulletin(lat,lon){
  const mine=++loads; place=[lat,lon]; triedAt=-Infinity; bulletin=null; bulletinNote=''; loading=true;
  updateChip(); // not the bulletin of the last place
  const found=await findBulletin(lat,lon);
  if(mine!==loads) return false;
  bulletin=found.bulletin; bulletinNote=found.note; loading=false;
  updateChip(); if($('bull').open) showBulletin();
  return true;
}
// ---- the app can stay open longer than the bulletin is valid ----
const CHECK_EVERY=6e4, RETRY_EVERY=5*6e4;
let renewing=false;
// Checks the validity every minute and when the app comes back to the foreground. An expired bulletin stays visible with a
// warning until a valid one is found. changed(): the usable bulletin is another one or gone, so colours and legend must follow.
// busy(): a panorama is being loaded.
export function watchBulletin({busy,changed}){
  const update=()=>{
    const other=usableBulletin()!==chipFor;
    updateChip(); if($('bull').open) showBulletin();
    if(other) changed();
  };
  async function check(now){ // now: do not wait for the next try
    if(!isExpired(bulletin)) return;
    if(chipFor) update(); // first of all, no colours from the expired one while the new one loads
    if(busy()||renewing||(!now&&Date.now()-triedAt<RETRY_EVERY)) return;
    const mine=++loads; renewing=true; triedAt=Date.now(); updateChip();
    const found=await findBulletin(...place);
    renewing=false;
    if(mine!==loads) return; // the viewpoint has moved meanwhile
    if(found.bulletin&&!isExpired(found.bulletin)) bulletin=found.bulletin;
    update();
  }
  setInterval(check,CHECK_EVERY,false);
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden) check(true); });
}
// opens the sheet when the bulletin shown has changed (chosen in ⚙); otherwise the chip opens it
export function showIfChanged(enabled){
  const key=bulletin?bulletin.id+bulletin.b.validTime.startTime+(bulletin.offline?'offline':''):bulletinNote;
  if(key!==shownKey){ shownKey=key; if(enabled) showBulletin(); }
}
