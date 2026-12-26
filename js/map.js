// Map view: choose the viewpoint on OpenTopoMap, or the offline fields.
// Own small slippy map (no library, no build step): drag, pinch, wheel, +/-; a tap sets a pin, 'Hierhin stellen'
// moves the viewpoint there and recalculates, same view direction. Tiles are cached by the service worker.
// Which fields there are and what choosing one does comes from outside (fields, see offline.js).
import {$,fmt} from './util.js';
import {elevBest} from './terrain.js';
import {parseGpx,trackLength} from './gpx.js';
import {TRACK} from './theme.js';

const MAP={z:13,lat:0,lon:0,pin:null,imgs:new Map(),ptrs:new Map(),moved:false,offline:false,MIN:5,MAX:17};
const ll2px=(la,lo,z)=>{ const n=256*2**z, s=Math.sin(la*Math.PI/180); return [(lo+180)/360*n,(.5-Math.log((1+s)/(1-s))/(4*Math.PI))*n]; };
export const px2ll=(x,y,z)=>{ const n=256*2**z; return [Math.atan(Math.sinh(Math.PI*(1-2*y/n)))*180/Math.PI,x/n*360-180]; };
export function mapToScreen(la,lo){ const v=$('mapView'), [cx,cy]=ll2px(MAP.lat,MAP.lon,MAP.z), [x,y]=ll2px(la,lo,MAP.z); return [v.clientWidth/2+x-cx,v.clientHeight/2+y-cy]; }
export function screenToMap(sx,sy){ const v=$('mapView'), [cx,cy]=ll2px(MAP.lat,MAP.lon,MAP.z); return px2ll(cx+sx-v.clientWidth/2,cy+sy-v.clientHeight/2,MAP.z); }
function mapRender(){
  const v=$('mapView'), w=v.clientWidth, h=v.clientHeight, tz=Math.max(MAP.MIN,Math.min(MAP.MAX,Math.round(MAP.z)));
  const need=new Set(), n=2**tz, [cx,cy]=ll2px(MAP.lat,MAP.lon,tz), s=2**(MAP.z-tz);
  const x0=Math.floor((cx-w/2/s)/256), x1=Math.floor((cx+w/2/s)/256), y0=Math.max(0,Math.floor((cy-h/2/s)/256)), y1=Math.min(n-1,Math.floor((cy+h/2/s)/256));
  let complete=true;
  for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++){
    const xx=((x%n)+n)%n, k=`${tz}/${xx}/${y}`; need.add(k);
    let im=MAP.imgs.get(k);
    if(!im){ im=new Image(); im.crossOrigin='anonymous'; im.alt=''; im.onload=im.onerror=()=>{ im.done=true; if(!$('mapView').hidden) mapRender(); };
      im.src=`https://${'abc'[(xx+y)%3]}.tile.opentopomap.org/${k}.png`; im.dataset.z=tz; im.dataset.x=x; im.dataset.y=y; MAP.imgs.set(k,im); $('mapTiles').append(im); }
    im.dataset.x=x; if(!im.done) complete=false;
  }
  // tiles of another zoom stay underneath until the current ones are loaded (no blank flashes while zooming)
  for(const [k,im] of MAP.imgs){
    const z=+im.dataset.z;
    if(!need.has(k)&&(z===tz||complete)){ im.remove(); MAP.imgs.delete(k); continue; }
    const sc=2**(MAP.z-z), [ox,oy]=ll2px(MAP.lat,MAP.lon,z);
    const l=w/2+(im.dataset.x*256-ox)*sc, t=h/2+(im.dataset.y*256-oy)*sc, size=256*sc;
    if(z!==tz&&(l>w||t>h||l+size<0||t+size<0)){ im.remove(); MAP.imgs.delete(k); continue; }
    im.style.cssText=`left:${l.toFixed(1)}px;top:${t.toFixed(1)}px;width:${(size+.5).toFixed(1)}px;height:${(size+.5).toFixed(1)}px;z-index:${z===tz?2:1}`;
  }
  mapMarks();
}
// current viewpoint (blue dot with the field of view, as on the compass) and the chosen spot (pin)
export function mapMarks(){
  const g=$('mapMarks'), {lat,lon,az,fov}=viewpoint(), [vx,vy]=mapToScreen(lat,lon);
  const R=46, p=a=>`${(vx+R*Math.sin(a*Math.PI/180)).toFixed(1)},${(vy-R*Math.cos(a*Math.PI/180)).toFixed(1)}`;
  const d=(track.get()?.lines||[]).map(l=>'M'+l.map(q=>mapToScreen(...q).map(c=>c.toFixed(1)).join(',')).join('L')).join('');
  let html=[[TRACK.edge,TRACK.edgeWidth],[TRACK.colour,TRACK.width]].map(([c,w])=>d&&`<path class="track" d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`).join('');
  html+=`<path d="M${vx.toFixed(1)},${vy.toFixed(1)} L${p(az-fov/2)} A${R},${R} 0 ${fov>180?1:0} 1 ${p(az+fov/2)} Z" fill="#5B9BE0" fill-opacity=".35" stroke="#2F6FB5" stroke-width="1"/>
    <circle cx="${vx}" cy="${vy}" r="7" fill="#2F6FB5" stroke="#fff" stroke-width="2.5"/>`;
  if(MAP.pin){ const [px,py]=mapToScreen(...MAP.pin);
    html+=`<path d="M${px},${py} c-3,-9 -10,-13 -10,-21 a10,10 0 1 1 20,0 c0,8 -7,12 -10,21Z" fill="#E0342B" stroke="#fff" stroke-width="2"/><circle cx="${px}" cy="${py-21}" r="3.5" fill="#fff"/>`; }
  if(MAP.offline) html=fields.grid()+html;
  g.innerHTML=html;
}
function mapZoom(f,sx,sy){
  const v=$('mapView'); sx??=v.clientWidth/2; sy??=v.clientHeight/2;
  const [la,lo]=screenToMap(sx,sy), z=Math.max(MAP.MIN,Math.min(MAP.MAX+1,MAP.z+Math.log2(f)));
  const [px,py]=ll2px(la,lo,z); [MAP.lat,MAP.lon]=px2ll(px-(sx-v.clientWidth/2),py-(sy-v.clientHeight/2),z); MAP.z=z; // spot under the finger stays
  mapRender();
}
function mapPan(dx,dy){ const [cx,cy]=ll2px(MAP.lat,MAP.lon,MAP.z); [MAP.lat,MAP.lon]=px2ll(cx-dx,cy-dy,MAP.z); }
function mapPick(la,lo){
  MAP.pin=[la,lo];
  const {h,z}=elevBest(la,lo,14);
  $('mapWhere').innerHTML=`<b>Neuer Standpunkt</b><br>${fmt(la,4)}, ${fmt(lo,4)}${z>=0?` · ${fmt(Math.round(h))} m`:''}`;
  $('mapCard').hidden=false; mapMarks();
}
export function openMap(offline=false){
  const {lat,lon}=viewpoint();
  MAP.lat=lat||47.49453; MAP.lon=lon||10.44531; MAP.z=offline?11:13;
  onOpen(); $('mapView').hidden=false; setMapMode(offline);
}
function setMapMode(offline){
  MAP.offline=offline; MAP.pin=null;
  $('mapOff').setAttribute('aria-pressed',offline); $('mapCard').hidden=true; $('offCard').hidden=!offline;
  $('mapHint').textContent=offline?'Felder antippen, die offline verfügbar sein sollen (je ca. 7 × 7 km; grau: keine eigenen Geländedaten).':'Tippe auf die Karte, um einen Standpunkt zu wählen.';
  fields.start(offline);
  mapRender();
}
// ---- GPX track: the button loads one, or removes the one that is shown ----
function showTrackButton(){
  const on=!!track.get();
  $('mapTrack').setAttribute('aria-pressed',on); $('mapTrack').setAttribute('aria-label',on?'GPX-Track entfernen':'GPX-Track laden');
}
async function openTrack(file){
  try{
    const lines=parseGpx(await file.text()), name=file.name.replace(/\.gpx$/i,'');
    track.set({name,lines}); showTrackButton(); showWhole(lines);
    $('mapHint').textContent=`${name}: ${fmt(trackLength(lines)/1000,1)} km. Tippe auf die Karte, um einen Standpunkt zu wählen.`;
  }catch(e){ $('mapHint').textContent=e.message+'.'; }
}
// moves the map so that all lines fit between the hint and the bottom, clear of the buttons
function showWhole(lines){
  const v=$('mapView'), p=lines.flat().map(q=>ll2px(...q,0)), side=i=>{ let lo=Infinity, hi=-Infinity; for(const q of p){ lo=Math.min(lo,q[i]); hi=Math.max(hi,q[i]); } return [lo,hi]; };
  const [x0,x1]=side(0), [y0,y1]=side(1), fit=Math.min((v.clientWidth-160)/(x1-x0||1e-9),(v.clientHeight-200)/(y1-y0||1e-9));
  MAP.z=Math.max(MAP.MIN,Math.min(15,Math.log2(fit))); [MAP.lat,MAP.lon]=px2ll((x0+x1)/2,(y0+y1)/2,0);
  mapRender();
}
export const closeMap=()=>{ $('mapView').hidden=true; };

// set by initMap:
// viewpoint() -> {lat,lon,az,fov}; moveTo(lat,lon) moves it, false if not possible now; onOpen() before the map shows;
// track: {get() -> {name,lines} or null, set(track or null)};
// fields: {start(on) entering or leaving the field mode, grid() -> SVG, toggle(lat,lon)}
let viewpoint, onOpen, fields, track;
export function initMap(o){
  ({viewpoint,onOpen,fields,track}=o);
  const {moveTo}=o;
  $('mapBtn').onclick=()=>openMap(false);
  $('mapOff').onclick=()=>setMapMode(!MAP.offline);
  $('mapClose').onclick=closeMap;
  $('mapTrack').onclick=()=>{ if(!track.get()) return $('trackFile').click(); track.set(null); showTrackButton(); setMapMode(MAP.offline); };
  $('trackFile').onchange=e=>{ const [file]=e.target.files; e.target.value=''; if(file) openTrack(file); }; // emptied: the same file can be chosen again
  showTrackButton();
  $('mapIn').onclick=()=>mapZoom(2);
  $('mapOut').onclick=()=>mapZoom(.5);
  $('mapGo').onclick=()=>{
    if(MAP.pin&&moveTo(...MAP.pin)) closeMap();
  };
  const v=$('mapView'), ui=e=>e.target.closest('.mapbtns,.mapcard,.mapattr,.maphint');
  let last=null, travel=0;
  const pair=()=>{ const [a,b]=[...MAP.ptrs.values()]; return {d:Math.hypot(a.x-b.x,a.y-b.y),x:(a.x+b.x)/2,y:(a.y+b.y)/2}; };
  v.addEventListener('pointerdown',e=>{
    if(ui(e)) return;
    v.setPointerCapture(e.pointerId); MAP.ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(MAP.ptrs.size===1){ travel=0; last={x:e.clientX,y:e.clientY}; } else { last=pair(); travel=99; }
  });
  v.addEventListener('pointermove',e=>{
    if(!MAP.ptrs.has(e.pointerId)) return;
    MAP.ptrs.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(MAP.ptrs.size===1){ const dx=e.clientX-last.x, dy=e.clientY-last.y; travel+=Math.abs(dx)+Math.abs(dy); last={x:e.clientX,y:e.clientY}; mapPan(dx,dy); mapRender(); }
    else if(MAP.ptrs.size===2){ const p=pair(); mapPan(p.x-last.x,p.y-last.y); mapZoom(p.d/last.d,p.x,p.y); last=p; }
  });
  const up=e=>{
    if(!MAP.ptrs.has(e.pointerId)) return;
    MAP.ptrs.delete(e.pointerId);
    if(!MAP.ptrs.size&&travel<8&&e.type==='pointerup') (MAP.offline?fields.toggle:mapPick)(...screenToMap(e.clientX,e.clientY));
    if(MAP.ptrs.size===1){ const [a]=MAP.ptrs.values(); last={...a}; }
  };
  v.addEventListener('pointerup',up); v.addEventListener('pointercancel',up);
  v.addEventListener('wheel',e=>{ e.preventDefault(); mapZoom(Math.exp(-e.deltaY*(e.deltaMode?.05:.002)),e.clientX,e.clientY); },{passive:false});
  addEventListener('resize',()=>{ if(!v.hidden) mapRender(); });
  document.addEventListener('keydown',e=>{ if(e.key==='Escape'&&!v.hidden) closeMap(); });
}
