// Start of the app: connects the modules, settings sheet, layers and legend.
import {NAMES} from './risk.js';
import {$,DE,setStatus,load,save,loadSymbols} from './util.js';
import {loadManifest,loadArea,clearTiles} from './terrain.js';
import {usableBulletin,showBulletin,showIfChanged,loadBulletin} from './bulletin.js';
import {initMap} from './map.js';
import {initOffline,offlineFields,updateOfflineInfo} from './offline.js';
import * as panorama from './panorama.js';
let busy=false;

NAMES.forEach(n=>{
  $('aspects').insertAdjacentHTML('beforeend',`<label><input type="checkbox" value="${n}" ${['NW','N','NE','E'].includes(n)?'checked':''}>${DE[n]}</label>`);
});

// moves the viewpoint, same view direction; false while a calculation is running
function moveTo(lat,lon){
  if(busy) return false;
  $('lat').value=lat.toFixed(5); $('lon').value=lon.toFixed(5);
  run(); return true;
}
const symbolsReady=loadSymbols().then(()=>panorama.updateDir());
panorama.initPanorama({moveTo});
$('chip').onclick=showBulletin;
// which slopes the layer 'Hangneigung' colours (⚙)
const readFilter=()=>({mode:$('mode').value,minEl:+$('minEl').value,aspects:[...document.querySelectorAll('#aspects input:checked')].map(c=>c.value)});

async function run(){
  if(busy) return; busy=true;
  await symbolsReady; // chip symbols are templates in icons/ui
  panorama.hideInfo();
  try{
    const lat=+$('lat').value, lon=+$('lon').value;
    setStatus('Lagebericht wird geladen…');
    await loadBulletin(lat,lon);
    updateLegend(); showIfChanged($('bullOnStart').checked);
    const missing=await loadArea(lat,lon,(done,all)=>setStatus(`Gelände wird geladen ${done}/${all}`));
    setStatus('Panorama wird berechnet…');
    await new Promise(r=>setTimeout(r,30));
    panorama.show(lat,lon,readFilter());
    setStatus('Gipfelnamen werden geladen…');
    await panorama.loadPeaks(lat,lon); panorama.draw();
    // gaps are unknown terrain, not safe terrain: keep the warning visible
    setStatus(missing?`${missing} Geländekacheln fehlen${navigator.onLine?'':' (offline)'}: dort gröbere Daten oder Lücken. Lücken sind nicht geprüftes Gelände.`:'');
  }catch(e){ setStatus('Fehler: '+e.message); clearTiles(); }
  busy=false;
}
$('gps').onclick=()=>{
  setStatus('Standort wird bestimmt…');
  navigator.geolocation.getCurrentPosition(
    p=>{$('lat').value=p.coords.latitude.toFixed(5);$('lon').value=p.coords.longitude.toFixed(5);run()},
    e=>setStatus('Kein Standort: '+e.message));
};
// position changed in ⚙: recalculate when the sheet closes (no extra button)
let shownAt='';
const posKey=()=>`${+$('lat').value},${+$('lon').value}`;
const openSettings=()=>{ shownAt=posKey(); updateOfflineInfo(); $('settings').showModal(); $('settings').focus(); };
$('settings').addEventListener('close',()=>{
  const lat=+$('lat').value, lon=+$('lon').value;
  if(posKey()!==shownAt&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=85&&Math.abs(lon)<=180) run();
});
$('settingsBtn').onclick=openSettings;
$('about').onclick=()=>{ $('limits').open=true; openSettings(); };
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
// a tap outside a sheet (on the dimmed panorama) closes it; Esc closes it too (built into modal dialogs)
for(const d of document.querySelectorAll('dialog.sheet')) d.addEventListener('click',e=>{
  if(e.target!==d) return; // inside the content
  const r=d.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) d.close();
});
$('ramp').style.background=`linear-gradient(to right,${panorama.RAMP.map(([x,c])=>`rgb(${c.map(Math.round)}) ${(x/3*100).toFixed(1)}%`).join(',')})`;
for(const e of document.querySelectorAll('.rampSw')) e.style.background=$('ramp').style.background;
// layers popover under the layers button; a tap anywhere else closes it
function showLayers(on){
  $('layers').hidden=!on; $('layersBtn').setAttribute('aria-expanded',on);
  if(on){ const b=$('layersBtn').getBoundingClientRect(); $('layers').style.top=`${b.bottom+8}px`; }
}
$('layersBtn').onclick=()=>showLayers($('layers').hidden);
document.addEventListener('pointerdown',e=>{ if(!$('layers').hidden&&!e.target.closest('#layers,#layersBtn')) showLayers(false); },true);
document.addEventListener('keydown',e=>{ if(e.key==='Escape') showLayers(false); });
function updateLegend(){
  const on=!!ratingVariant(), r=on&&!!usableBulletin();
  for(const e of document.querySelectorAll('.lg-slope')) e.hidden=r;
  // SLABS shows multiples of the average risk in fixed steps, not the Munter terms
  const slabsOn=ratingVariant()==='slabs';
  for(const e of document.querySelectorAll('.lg-rating')) e.hidden=!r||slabsOn;
  for(const e of document.querySelectorAll('.lg-slabs')) e.hidden=!r||!slabsOn;
  $('legend').hidden=!on&&!$('slopes').checked; // no colours, no legend
}
const rerender=()=>{ updateLegend(); $('manualOpts').hidden=$('mode').value!=='manual'; panorama.repaint(readFilter()); };
for(const el of [$('mode'),$('minEl'),...document.querySelectorAll('#aspects input')]) el.onchange=rerender;
// colour layers: slope steepness, günstig/ungünstig for experienced users or for beginners. All colour the
// terrain, so at most one is on; none shows the bare relief. localStorage 'layer': 'slopes' | 'expert' | 'beginner' | 'slabs' | 'none'
const COLOUR_LAYERS={slopes:'slopes',expert:'rating',beginner:'ratingB',slabs:'ratingS'};
function ratingVariant(){ return $('rating').checked?'expert':$('ratingB').checked?'beginner':$('ratingS').checked?'slabs':null; }
function setLayer(name){
  for(const [k,id] of Object.entries(COLOUR_LAYERS)) $(id).checked=k===name;
  save('layer',name||'none');
  updateLegend();
  panorama.setLayer(name,readFilter());
}
for(const [k,id] of Object.entries(COLOUR_LAYERS)) $(id).onchange=()=>setLayer($(id).checked?k:null);
$('bullOnStart').checked=load('bullOnStart')===true;
$('bullOnStart').onchange=()=>save('bullOnStart',$('bullOnStart').checked);
{ const l=load('layer'); setLayer(l==='none'?null:l in COLOUR_LAYERS?l:load('rating')===true?'expert':load('slopes')===false?null:'slopes'); } // older keys: 'slopes', 'rating' 
$('contours').checked=load('contours')!==false; panorama.setContours($('contours').checked);
$('contours').onchange=()=>{ save('contours',$('contours').checked); panorama.setContours($('contours').checked); };
initMap({moveTo,fields:offlineFields,
  viewpoint:()=>({lat:+$('lat').value,lon:+$('lon').value,...panorama.viewDirection()}),
  onOpen(){ showLayers(false); panorama.hideInfo(); }});
initOffline();
addEventListener('resize',panorama.draw);
panorama.draw();
loadManifest().then(panorama.loadLocalPeaks).then(run);
