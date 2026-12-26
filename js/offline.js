// Offline use (PWA): service worker, and the fields saved for offline use, chosen on the map.
import {$,fmt,setStatus,load,save} from './util.js';
import {MAXD,tileXY,hasOwnTile,hasOwnZoom,ownTileUrl,tileVersion} from './terrain.js';
import {REGIONS,regionFeatures,fetchBulletinFile} from './bulletin.js';
import {fetchPeaks,localPeaksCover} from './panorama.js';
import {openMap,closeMap,mapMarks,mapToScreen,screenToMap,px2ll} from './map.js';

let swReady; // registration of the service worker, or null; set by initOffline
const TILE_MB=.11; // average terrain tile size
// Offline fields: the web-map tiles of zoom 12 (about 6.7 x 6.7 km here), chosen on the map. Only fields covered by the
// own tiles (built from data/raw, user decision 23 Dec 2026: no AWS downloads) can be chosen. A field stores the own
// terrain tiles a panorama from any point inside it needs: z14 within 4 km, z13 within 10 km, z12 within 20 km,
// z11 within 25 km (as zoomFor; outside the own area the panorama has a gap and says so), plus a few OpenTopoMap overview tiles (z11-13; their server asks apps to avoid mass downloads, closer
// map tiles are kept only from viewing). localStorage 'cells': {'12/x/y': {at, bytes, v}}, v: version of the own tiles if
// all of them are saved.
const CELL_Z=12, MAP_SAVE_ZOOMS=[11,12,13], REACH={11:MAXD+200,12:20000,13:10000,14:4000};
const cellOf=(la,lo)=>{ const [x,y]=tileXY(la,lo,CELL_Z); return `${CELL_Z}/${Math.floor(x)}/${Math.floor(y)}`; };
function cellBox(k){ const [,x,y]=k.split('/').map(Number), [n,w]=px2ll(x*256,y*256,CELL_Z), [s,e]=px2ll((x+1)*256-1e-6,(y+1)*256-1e-6,CELL_Z); return {n,s,w,e}; }
function cellUrls(k){
  const b=cellBox(k), mid=(b.n+b.s)/2, urls=new Set();
  for(const z of [11,12,13,14]){
    if(z===14&&!hasOwnZoom(14)) continue;
    const m=REACH[z]+300, dla=m/111320, dlo=m/(111320*Math.cos(mid*Math.PI/180));
    const [x0,y0]=tileXY(b.n+dla,b.w-dlo,z), [x1,y1]=tileXY(b.s-dla,b.e+dlo,z);
    for(let x=Math.floor(x0);x<=Math.floor(x1);x++) for(let y=Math.floor(y0);y<=Math.floor(y1);y++){ const t=`${z}/${x}/${y}`; if(hasOwnTile(t)) urls.add(ownTileUrl(t)); }
  }
  for(const z of MAP_SAVE_ZOOMS){
    const [x0,y0]=tileXY(b.n,b.w,z), [x1,y1]=tileXY(b.s,b.e,z);
    for(let x=Math.floor(x0);x<=Math.floor(x1);x++) for(let y=Math.floor(y0);y<=Math.floor(y1);y++) urls.add(`https://${'abc'[(x+y)%3]}.tile.opentopomap.org/${z}/${x}/${y}.png`);
  }
  return urls;
}
const unionUrls=keys=>{ const u=new Set(); for(const k of keys) for(const x of cellUrls(k)) u.add(x); return u; };
const savedCells=()=>load('cells')||{};
const cellAvailable=k=>hasOwnTile(k); // field key = its own z12 tile
// the grid on the map: saved fields green, selected ones blue
function cellGrid(){
  const v=$('mapView'), [n,w]=screenToMap(0,0), [s,e]=screenToMap(v.clientWidth,v.clientHeight);
  const [x0,y0]=tileXY(n,w,CELL_Z), [x1,y1]=tileXY(s,e,CELL_Z), saved=savedCells();
  if((x1-x0)*(y1-y0)>2500) return ''; // zoomed out too far
  let out='';
  for(let x=Math.floor(x0);x<=Math.floor(x1);x++) for(let y=Math.floor(y0);y<=Math.floor(y1);y++){
    const k=`${CELL_Z}/${x}/${y}`, b=cellBox(k), [l,t]=mapToScreen(b.n,b.w), [r,bo]=mapToScreen(b.s,b.e);
    const sel=chosen.has(k), sv=k in saved;
    if(!cellAvailable(k)&&!sv){ out+=`<rect x="${l.toFixed(1)}" y="${t.toFixed(1)}" width="${(r-l).toFixed(1)}" height="${(bo-t).toFixed(1)}" fill="#10243A" fill-opacity=".18" stroke="none"/>`; continue; } // no own data: greyed out
    out+=`<rect x="${l.toFixed(1)}" y="${t.toFixed(1)}" width="${(r-l).toFixed(1)}" height="${(bo-t).toFixed(1)}" fill="${sel?'#2F6FB5':sv?'#2E9D4F':'none'}" fill-opacity="${sel?.4:.3}" stroke="${sv&&!sel?'#2E9D4F':'#10243A'}" stroke-opacity="${sel||sv?.9:.35}" stroke-width="${sel||sv?2:1}"/>`;
  }
  return out;
}
function toggleCell(la,lo){
  const k=cellOf(la,lo);
  if(!cellAvailable(k)&&!(k in savedCells())){ setStatus('Offline nur im Gebiet der eigenen Geländedaten (Bodensee bis Davos, St. Gallen bis Reutte).'); setTimeout(()=>setStatus(''),3000); return; }
  chosen.has(k)?chosen.delete(k):chosen.add(k);
  updateOffCard(); mapMarks();
}
function updateOffCard(){
  const saved=savedCells(), ns=Object.keys(saved).length, sel=[...chosen], selSaved=sel.filter(k=>k in saved);
  const fields=n=>n===1?'1 Feld':`${n} Felder`;
  let t;
  if(!sel.length) t=`<b>${ns?`${fields(ns)} offline gespeichert`:'Noch nichts offline gespeichert'}</b><br>Felder antippen zum Auswählen.`;
  else {
    const have=unionUrls(Object.keys(saved)), fresh=[...unionUrls(sel)].filter(u=>!have.has(u));
    const terr=fresh.filter(u=>!u.includes('opentopomap')).length;
    t=`<b>${fields(sel.length)} gewählt</b>${selSaved.length?` (${selSaved.length} schon gespeichert)`:''}<br>${fresh.length?`neu ca. ${fresh.length} Kacheln, ~${fmt(Math.max(1,terr*TILE_MB+(fresh.length-terr)*.04))} MB`:'nichts Neues zu laden'}`;
  }
  $('offWhat').innerHTML=t;
  $('offGo').hidden=!sel.length||sel.every(k=>k in saved); $('offDel').hidden=!selSaved.length;
}
// the service worker copies the tiles into 'tiles-saved' -> {done, failed, bytes}
let saveId=0;
function saveTiles(reg,urls,onProgress=()=>{}){
  const id=++saveId;
  return new Promise(done=>{
    const on=({data:d})=>{
      if(d?.id!==id) return;
      if(d.type==='save-progress') onProgress(d);
      if(d.type==='save-done'){ navigator.serviceWorker.removeEventListener('message',on); done(d); }
    };
    navigator.serviceWorker.addEventListener('message',on);
    reg.active.postMessage({type:'save-tiles',id,urls});
  });
}
// After a rebuild of the own tiles: loads the new ones for the saved fields in the background. The old ones stay, and the
// service worker keeps using them, until all are there; what is missing is tried again at the next start or back online.
const outdated=()=>tileVersion()?Object.entries(savedCells()).filter(([,c])=>c.v!==tileVersion()).map(([k])=>k):[];
let updating=false;
export async function updateFields(){
  const keys=outdated(), v=tileVersion();
  if(updating||!keys.length||!navigator.onLine) return;
  const reg=await swReady; if(!reg?.active||updating) return;
  updating=true;
  const urls=[...unionUrls(keys)].filter(u=>!u.includes('opentopomap')), {failed}=await saveTiles(reg,urls);
  if(!failed){
    const cells=savedCells(); for(const k of keys) if(k in cells) cells[k].v=v; save('cells',cells);
    await dropReplaced();
  }
  updating=false; updateOfflineInfo();
}
// removes saved own tiles of older versions, but only where the current one is saved too
async function dropReplaced(){
  const c=await caches.open('tiles-saved'), current=new Set(), old=[];
  for(const {url} of await c.keys()){
    const u=new URL(url); if(u.origin!==location.origin) continue;
    u.searchParams.get('v')===tileVersion()?current.add(u.pathname):old.push(u);
  }
  await Promise.all(old.filter(u=>current.has(u.pathname)).map(u=>c.delete(u.href)));
}
async function downloadCells(){
  const sel=[...chosen]; if(!sel.length) return;
  const reg=await swReady;
  if(!reg?.active){ setStatus('Offline-Speicher nicht verfügbar (kein Service Worker).'); return; }
  if(!navigator.onLine){ setStatus('Zum Speichern wird eine Verbindung gebraucht.'); return; }
  const urls=[...unionUrls(sel)];
  closeMap(); navigator.storage?.persist?.();
  setStatus('Lagebericht und Gipfelnamen werden gespeichert…');
  // all three warning services and region outlines (fields can cross borders); peak names one field after the other
  await Promise.allSettled([...REGIONS.map(fetchBulletinFile),...REGIONS.map(regionFeatures)]);
  for(const k of sel){ const b=cellBox(k), la=(b.n+b.s)/2, lo=(b.w+b.e)/2, r=6000+MAXD; if(!localPeaksCover(la,lo,r)) await fetchPeaks(la,lo,r).catch(()=>{}); }
  setStatus(`Offline-Felder werden gespeichert 0/${urls.length}`);
  const v=tileVersion(), result=await saveTiles(reg,urls,d=>setStatus(`Offline-Felder werden gespeichert ${d.done}/${d.total}`));
  const cells=savedCells(); for(const k of sel) cells[k]={at:Date.now(),bytes:Math.round(result.bytes/sel.length),...(!result.failed&&{v})}; save('cells',cells);
  setStatus(result.failed?`Gespeichert, aber ${result.failed} Kacheln fehlen. Bitte die Felder erneut speichern.`
    :`${sel.length===1?'1 Feld':sel.length+' Felder'} gespeichert: ${result.done} Kacheln, ${fmt(result.bytes/1e6,1)} MB.`);
  if(!result.failed) setTimeout(()=>setStatus(''),5000);
  updateOfflineInfo();
}
// removes only tiles that no remaining saved field needs (neighbours share the coarse tiles)
async function deleteCells(){
  const cells=savedCells(), del=[...chosen].filter(k=>k in cells); if(!del.length) return;
  for(const k of del) delete cells[k];
  const keep=unionUrls(Object.keys(cells)), drop=[...unionUrls(del)].filter(u=>!keep.has(u));
  const c=await caches.open('tiles-saved'); await Promise.all(drop.map(u=>c.delete(u,{ignoreSearch:true}))); // all versions
  save('cells',cells); for(const k of del) chosen.delete(k);
  updateOffCard(); mapMarks(); updateOfflineInfo();
  setStatus(`${del.length===1?'1 Feld':del.length+' Felder'} gelöscht.`); setTimeout(()=>setStatus(''),4000);
}
export async function updateOfflineInfo(){
  const n=Object.keys(savedCells()).length, legacy=(load('areas')||[]).length;
  let t=n?`${n===1?'1 Feld':n+' Felder'} offline gespeichert`:legacy?`${legacy===1?'1 Gebiet':legacy+' Gebiete'} gespeichert (Umkreis)`:'Noch nichts offline gespeichert.';
  if(outdated().length) t+=' · neue Geländedaten noch nicht vollständig geladen, bis dahin gelten die alten';
  const est=await navigator.storage?.estimate?.().catch(()=>null);
  if(est?.usage) t+=` · belegt ${fmt(est.usage/1e6)} MB`;
  $('offlineInfo').textContent=t;
}
async function clearOffline(){
  if(!confirm('Alle Offline-Felder, Lageberichte und Gipfelnamen löschen?')) return;
  await Promise.all(['tiles-saved','tiles-runtime','data'].map(k=>caches.delete(k)));
  for(const k of Object.keys(localStorage)) if(k==='areas'||k==='cells'||k==='peaks'||k.startsWith('bulletins:')) localStorage.removeItem(k);
  updateOfflineInfo();
}
let chosen=new Set(); // fields chosen on the map
// for map.js: what the field mode of the map shows and does
export const offlineFields={start(on){ chosen=new Set(); if(on) updateOffCard(); }, grid:cellGrid, toggle:toggleCell};

export function initOffline(){
  swReady='serviceWorker' in navigator
    ? navigator.serviceWorker.register('sw.js').then(()=>navigator.serviceWorker.ready).catch(e=>{ console.warn('no service worker',e); return null; })
    : Promise.resolve(null);
  $('offGo').onclick=downloadCells;
  $('offDel').onclick=deleteCells;
  $('offlinePick').onclick=()=>{ $('settings').close(); openMap(true); };
  $('clearOffline').onclick=clearOffline;
  addEventListener('offline',()=>setStatus('Offline – gespeicherte Daten werden verwendet.'));
  addEventListener('online',()=>{ updateFields(); if($('status').textContent.startsWith('Offline')) setStatus(''); });
}
