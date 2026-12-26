// Start of the app: connects the modules, settings sheet, layers and legend.
import {NAMES} from './risk.js';
import {$,DE,fmt,setStatus,load,save,loadSymbols} from './util.js';
import {loadManifest,loadArea,retryTiles,clearTiles,elevBest,tileVersion} from './terrain.js';
import {usableBulletin,maxLevel,showBulletin,showIfChanged,loadBulletin,watchBulletin} from './bulletin.js';
import {initMap} from './map.js';
import {initOffline,offlineFields,updateOfflineInfo,updateFields} from './offline.js';
import * as panorama from './panorama.js';
import {applyTheme} from './theme.js';
import {listen,declination} from './heading.js';
let busy=false;
applyTheme(document.documentElement);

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

// position and elevation, read out with the map button
function showPosition(lat,lon){
  const {h}=elevBest(lat,lon,14);
  const text=`${fmt(Math.abs(lat),4)}° ${lat<0?'S':'N'}, ${fmt(Math.abs(lon),4)}° ${lon<0?'W':'O'}`+(Number.isFinite(h)?` · ${fmt(Math.round(h))} m`:'');
  showIfHere();
  $('mapBtn').setAttribute('aria-label',`Karte: Standpunkt wählen, jetzt ${text}`);
}

// Bulletin and terrain do not need each other and load at the same time. The panorama is drawn as soon as the terrain is
// there: without the bulletin all steep slopes are coloured, and the colours follow when it arrives.
// busy: terrain only, a hanging bulletin must not stop a move to another place.
let drawn=false; // the panorama of the current place is on the screen
async function run(){
  if(busy) return; busy=true; drawn=false;
  await symbolsReady; // chip symbols are templates in icons/ui
  panorama.hideInfo();
  const lat=+$('lat').value, lon=+$('lon').value;
  await Promise.all([runBulletin(lat,lon),runTerrain(lat,lon)]);
}
async function runBulletin(lat,lon){
  if(!await loadBulletin(lat,lon)) return; // moved on meanwhile
  if(drawn) recolour(); else updateLegend();
  showIfChanged($('bullOnStart').checked&&!$('aboutSheet').open); // not on top of the info sheet
}
let shown=null; // place of the panorama {lat,lon,missing}, missing: number of tiles that could not be loaded
async function runTerrain(lat,lon){
  shown=null;
  try{
    showPosition(lat,lon);
    setStatus('Gelände wird geladen…');
    const missing=await loadArea(lat,lon,(done,all)=>setStatus(`Gelände wird geladen ${done}/${all}`));
    await drawTerrain({lat,lon,missing});
  }catch(e){ setStatus('Fehler: '+e.message); clearTiles(); }
  busy=false;
}
async function drawTerrain(place,keepView){
  const {lat,lon,missing}=place;
  setStatus('Panorama wird berechnet…');
  await new Promise(r=>setTimeout(r,30));
  panorama.show(lat,lon,readFilter(),keepView); drawn=true; shown=place; showPosition(lat,lon);
  updateLegend(); updateNoData();
  setStatus('Gipfelnamen werden geladen…');
  await panorama.loadPeaks(lat,lon); panorama.draw();
  // gaps are unknown terrain, not safe terrain: keep the warning visible
  setStatus(missing?`${missing} Geländekacheln fehlen${navigator.onLine?'':' (offline)'}: dort gröbere Daten oder Lücken. Lücken sind nicht geprüftes Gelände.`:'');
}
// Missing tiles are asked for again every minute, back online and back in the foreground. Slopes and risk next to a gap depend
// on them too, so everything is calculated again when some have arrived.
let retrying=null; // the place it is done for; a move ends it, also if the connection hangs
async function retryTerrain(){
  const place=shown;
  if(busy||!place?.missing||retrying===place||!navigator.onLine) return;
  retrying=place;
  const nothing=!Number.isFinite(elevBest(place.lat,place.lon,14).h), missing=await retryTiles();
  if(retrying===place) retrying=null;
  if(busy||shown!==place||missing>=place.missing) return;
  busy=true; panorama.hideInfo();
  try{ await drawTerrain({...place,missing},!nothing); }catch(e){ setStatus('Fehler: '+e.message); }
  busy=false;
}
setInterval(retryTerrain,6e4);
addEventListener('online',retryTerrain);
document.addEventListener('visibilitychange',()=>{ if(!document.hidden) retryTerrain(); });
// another bulletin, or none any more, for the panorama on the screen; the info card may quote the old one
const recolour=()=>{ panorama.hideInfo(); rerender(); };
// Compass button: moves to the current location. Blue while the viewpoint is there, grey otherwise (also while unknown).
let me=null; // last known location {lat,lon,accuracy}
function showIfHere(){
  const lat=+$('lat').value, lon=+$('lon').value;
  const away=me?Math.hypot((lat-me.lat)*111320,(lon-me.lon)*111320*Math.cos(lat*Math.PI/180)):Infinity;
  const here=away<=Math.max(50,Math.min(me?.accuracy||0,200));
  $('compass').classList.toggle('here',here);
  $('compass').setAttribute('aria-description',here?'Standpunkt ist mein Standort':'Standpunkt ist nicht mein Standort');
}
const located=p=>{ me={lat:p.coords.latitude,lon:p.coords.longitude,accuracy:p.coords.accuracy}; showIfHere(); };
$('compass').onclick=()=>{
  setStatus('Standort wird bestimmt…');
  navigator.geolocation.getCurrentPosition(
    p=>{ $('lat').value=p.coords.latitude.toFixed(5); $('lon').value=p.coords.longitude.toFixed(5); located(p); run(); },
    e=>setStatus('Kein Standort: '+e.message));
};
// back in the app: still there? Only if the location was asked for before, so this never prompts
document.addEventListener('visibilitychange',()=>{
  if(me&&!document.hidden) navigator.geolocation.getCurrentPosition(located,()=>{ me=null; showIfHere(); });
});
showIfHere();
// position changed in ⚙: recalculate when the sheet closes (no extra button)
let shownAt='';
const posKey=()=>`${+$('lat').value},${+$('lon').value}`;
const openSettings=()=>{ shownAt=posKey(); updateOfflineInfo(); $('settings').showModal(); $('settings').focus(); };
$('settings').addEventListener('close',()=>{
  const lat=+$('lat').value, lon=+$('lon').value;
  if(posKey()!==shownAt&&Number.isFinite(lat)&&Number.isFinite(lon)&&Math.abs(lat)<=85&&Math.abs(lon)<=180) run();
});
$('settingsBtn').onclick=openSettings;
// info sheet: opens by itself until it has been closed once
function showAbout(){
  const built=new Date(tileVersion());
  if(!isNaN(built)) $('tilesDate').textContent=`Kacheln vom ${built.toLocaleDateString('de-DE',{day:'numeric',month:'long',year:'numeric'})}.`;
  $('aboutSheet').showModal(); $('aboutSheet').focus(); $('aboutSheet').scrollTop=0;
}
$('about').onclick=showAbout;
$('aboutBtn').onclick=()=>{ $('settings').close(); showAbout(); };
$('aboutSheet').addEventListener('close',()=>save('aboutSeen',true));
document.querySelectorAll('[data-close]').forEach(b=>b.onclick=()=>b.closest('dialog').close());
// a tap outside a sheet (on the dimmed panorama) closes it; Esc closes it too (built into modal dialogs)
for(const d of document.querySelectorAll('dialog.sheet')) d.addEventListener('click',e=>{
  if(e.target!==d) return; // inside the content
  const r=d.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom) d.close();
});
// sheets and popover open between the bulletin chip or a warning at the top and the legend at the bottom,
// so none of these is ever covered
const keepFree=()=>{
  const css=document.documentElement.style, chip=$('chip').getBoundingClientRect().bottom;
  css.setProperty('--chip-bottom',`${Math.round(chip)}px`); // a warning starts below the chip, also when the chip wraps
  const top=Math.max(chip,$('status').hidden?0:$('status').getBoundingClientRect().bottom);
  css.setProperty('--free-top',`${Math.round(top)}px`);
  css.setProperty('--free-bottom',`${Math.round(innerHeight-$('fixed').getBoundingClientRect().top)}px`);
  panorama.setCovered(['chip','status','settingsBtn','mapBtn','compass','layersBtn','follow','corr','fixed'].filter(id=>!$(id).hidden).map(id=>$(id).getBoundingClientRect()));
};
{ const o=new ResizeObserver(keepFree); for(const id of ['chip','status','corr','fixed']) o.observe($(id)); addEventListener('resize',keepFree); }
// Turn with the phone (js/heading.js): the view follows compass and tilt, a turn by hand becomes a correction that stays until reset
let stopFollowing=null, tilt=0, correction={az:0,el:0}; // tilt: of the phone; degrees
function showCorrection(){
  const parts=[['↔',correction.az],['↕',correction.el]].map(([sign,v])=>[sign,Math.round(v)]).filter(([,v])=>v);
  $('corr').hidden=!stopFollowing||!parts.length;
  $('corr').textContent=parts.map(([sign,v])=>`${sign} ${v>0?'+':'−'}${Math.abs(v)}°`).join('\n')+' ×';
  $('corr').setAttribute('aria-label',`Korrektur ${parts.map(([sign,v])=>`${sign==='↔'?'seitlich':'Höhe'} ${v} Grad`).join(', ')}, antippen zum Zurücksetzen`);
}
function following(stop){
  stopFollowing=stop; $('follow').setAttribute('aria-pressed',!!stop);
  panorama.setTurnListener(stop?(daz,el)=>{
    correction.az=(correction.az+daz+540)%360-180;
    if(el!==null) correction.el=el-tilt; // from what is on the screen: the picture ends before the phone does
    showCorrection();
  }:null);
  showCorrection();
}
// short message that gives way to what was there before, e.g. the warning about missing tiles
function notice(text){
  const before=$('status').textContent; setStatus(text);
  setTimeout(()=>{ if($('status').textContent===text) setStatus(before===text?'':before); },5000);
}
$('follow').hidden=$('followKey').hidden=!matchMedia('(any-pointer:coarse)').matches; // phones and tablets
$('follow').onclick=()=>{
  if(stopFollowing){ stopFollowing(); following(null); return; }
  let shown=null;
  following(listen({
    onHeading(phone){
      tilt=phone.el;
      const az=phone.az+declination(+$('lat').value,+$('lon').value)+correction.az, el=tilt+correction.el;
      if(shown&&Math.hypot(az-shown.az,el-shown.el)<.1) return; // nothing to see, saves battery
      shown={az,el}; panorama.setDirection(az,el);
    },
    onFail(text){ following(null); notice(text); }}));
};
$('corr').onclick=()=>{ correction={az:0,el:0}; showCorrection(); };
// layers popover below the layers button (and below a warning); a tap anywhere else closes it
function showLayers(on){
  $('layers').hidden=!on; $('layersBtn').setAttribute('aria-expanded',on);
  if(on) $('layers').style.setProperty('--below',`${Math.round($('layersBtn').getBoundingClientRect().bottom)}px`);
}
$('layersBtn').onclick=()=>showLayers($('layers').hidden);
document.addEventListener('pointerdown',e=>{ if(!$('layers').hidden&&!e.target.closest('#layers,#layersBtn')) showLayers(false); },true);
document.addEventListener('keydown',e=>{ if(e.key==='Escape') showLayers(false); });
const RISK_LAYERS=['grm','snowcard','slabs'];
const updateNoData=()=>{ $('noData').hidden=!panorama.hasGaps(); };
function updateLegend(){
  // without a valid bulletin the risk layers show all steep slopes
  const risk=RISK_LAYERS.find(k=>$(k).checked), usable=risk&&usableBulletin();
  for(const e of document.querySelectorAll('.lg-slope')) e.hidden=!!usable;
  for(const k of RISK_LAYERS) document.querySelector('.lg-'+k).hidden=!usable||k!==risk;
  document.querySelector('.lg-stop').hidden=!usable||maxLevel(usable.b)<5;
  $('legend').hidden=!risk&&!$('slopes').checked; // no colours, no legend
}
const rerender=()=>{ updateLegend(); $('manualOpts').hidden=$('mode').value!=='manual'; panorama.repaint(readFilter()); updateNoData(); };
for(const el of [$('mode'),$('minEl'),...document.querySelectorAll('#aspects input')]) el.onchange=rerender;
// colour layers: slope steepness or one of the three risk methods. All colour the terrain, so at most one is on; none shows the
// bare relief. localStorage 'layer': one of COLOUR_LAYERS or 'none'; the names are also the ids of the switches
const COLOUR_LAYERS=['slopes','grm','snowcard','slabs'];
function setLayer(name){
  for(const k of COLOUR_LAYERS) $(k).checked=k===name;
  save('layer',name||'none');
  updateLegend();
  panorama.setLayer(name,readFilter()); updateNoData();
}
for(const k of COLOUR_LAYERS) $(k).onchange=()=>setLayer($(k).checked?k:null);
$('bullOnStart').checked=load('bullOnStart')===true;
$('bullOnStart').onchange=()=>save('bullOnStart',$('bullOnStart').checked);
{ const l=load('layer'); setLayer(l==='none'?null:COLOUR_LAYERS.includes(l)?l:'slopes'); } // also for layers that no longer exist
$('contours').checked=load('contours')!==false; panorama.setContours($('contours').checked);
$('contours').onchange=()=>{ save('contours',$('contours').checked); panorama.setContours($('contours').checked); };
watchBulletin({busy:()=>busy,changed:recolour}); // expired or renewed while the app is open
// GPX track, stays on the device (localStorage 'track')
let track=load('track'); if(!track?.lines) track=null;
panorama.setTrack(track?.lines||[]);
initMap({moveTo,fields:offlineFields,
  track:{get:()=>track,set(t){ track=t; save('track',t); panorama.setTrack(t?.lines||[]); }},
  viewpoint:()=>({lat:+$('lat').value,lon:+$('lon').value,...panorama.viewDirection()}),
  onOpen(){ showLayers(false); panorama.hideInfo(); }});
initOffline();
addEventListener('resize',panorama.draw);
panorama.draw();
loadManifest().then(()=>{ if(!load('aboutSeen')) showAbout(); }).then(panorama.loadLocalPeaks).then(run).then(updateFields); // new tiles for the saved fields only after the panorama
