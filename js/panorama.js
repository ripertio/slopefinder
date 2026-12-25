// The panorama: ray casting, colours, contour lines, peak names, and turning the view on the canvas.
// Picture, view direction and tapped spot stay in this module.
import {$,DE,fmt,el,load,save,hasSymbol,tpl} from './util.js';
import {NAMES,aspectName,munter,slabs} from './risk.js';
import {MAXD,zoomFor,sourceNote,move,terrain,elevBest,maxSlopeAt,msa40At} from './terrain.js';
import {usableBulletin,problemHits} from './bulletin.js';

// panorama image covers TOP..BOTTOM degrees; the screen shows a VIEW-degree window of it that can be moved up and down
const PPD=8, TOP=60, BOTTOM=-60, VIEW=70, W=360*PPD, H=(TOP-BOTTOM)*PPD, R=6371000;
let cv, g; // canvas and its context, set by initPanorama
let pano, relief, rated, ratedFor=null, contours, contourPts=new Map(), hits, peaks=[], view={az:225,el:-5}; // default: south-west, centre 5° below the horizon
let layer=null, contoursOn=true; // colour layer 'slopes' | 'expert' | 'beginner' | 'slabs' | null
const ratingVariant=()=>layer==='slopes'?null:layer;
const clampEl=el=>Math.max(BOTTOM+VIEW/2,Math.min(TOP-VIEW/2,el));

// ---- names and colours of the risk layers ----
const SLABS_RGB=[null,[77,170,87],[242,140,40],[224,52,43]]; // by class, fixed steps (--s1..--s3 in the CSS)
export const RATING_NAME=['unter 30°','günstig','grenzwertig','ungünstig'];
// risk value 0..3 (0-1 günstig, 1-2 grenzwertig, 2-3 ungünstig) as a continuous colour ramp
export const RAMP=[[0,[34,130,70]],[.9,[150,196,70]],[1.25,[245,190,45]],[1.75,[240,120,35]],[2.2,[220,45,40]],[3,[125,18,38]]];
function rampRGB(x){
  x=Math.max(0,Math.min(3,x));
  for(let i=1;i<RAMP.length;i++) if(x<=RAMP[i][0]){ const [a,ca]=RAMP[i-1], [b,cb]=RAMP[i]; return mix(ca,cb,(x-a)/(b-a)); }
  return RAMP[RAMP.length-1][1];
}
export function ratingText(rt){
  if(rt.slabs) return `SLABS: ${fmt(rt.rr,rt.rr<1?2:1)}× Durchschnittsrisiko, Stufe ${rt.dl}, Hangneigung (85 % im Umkreis von 40 m) ${Math.round(rt.msa)}°, ${rt.dce>=960?'tief in':rt.dce>=0?`${Math.round(rt.dce)} m in`:`${Math.round(-rt.dce)} m außerhalb`} der kritischen Höhe, Exposition ${rt.aof?'kritisch':'nicht kritisch'}`;
  return `${rt.cls?RATING_NAME[rt.cls]:`unter ${rt.cut}°`}${rt.cls?` (${fmt(rt.risk,1)} von 3)`:''}: Stufe ${fmt(rt.L,1)}${rt.m<.5?' (außerhalb Kernzone)':''}, steilste Stelle im Umkreis von ${rt.r} m ${Math.round(rt.msa)}°, Grenze ${fmt(rt.limit,1)}° (${rt.beginner?'Einsteiger':'Erfahrene'})`;
}
// Munter and SLABS (js/risk.js) at a point of the terrain
export const munterAt=(b,la,lo,z,h,aspect,beginner)=>munter({bulletin:b,h,aspect,beginner,maxSlope:r=>maxSlopeAt(la,lo,z,r)});
export const slabsAt=(b,la,lo,z,h,aspect)=>slabs({bulletin:b,h,aspect,msa40:()=>msa40At(la,lo,z)});

// ---- panorama ----
const SNOW=[241,245,249], SHADOW=[124,148,178], HAZE=[180,198,218];
const mix=(a,b,t)=>a.map((v,i)=>v*(1-t)+b[i]*t);
// filter: which slopes 'Hangneigung' colours {mode,minEl,aspects}; bulletin: the valid one, or null
export function colour(t,h,d,rt,rateOn,filter,bulletin){
  // winter relief: snow lit from the north-west, shadowed faces turn blue-grey with steepness
  const lit=Math.cos((t.aspect-315)*Math.PI/180), k=Math.min(1,t.slope/35);
  const light=Math.max(0,Math.min(1,.8+.3*lit*k));
  let c=mix(SHADOW,SNOW,light);
  const haze=Math.min(.65,d/MAXD*.8), plain=mix(c,HAZE,haze); // relief only, for the layer switched off
  const mode=filter.mode, a=aspectName(t.aspect);
  // without a bulletin, show all steep slopes rather than none
  const hot=mode==='slope' || (mode==='manual' ? h>=filter.minEl && filter.aspects.includes(a)
    : !bulletin || (bulletin.b.avalancheProblems||[]).some(p=>problemHits(p,h,a)));
  const steep=t.slope>=30&&(t.slope<35?[242,212,61]:t.slope<40?[242,140,40]:t.slope<45?[224,52,43]:[142,59,181]).map(v=>v*(.75+.25*light));
  // günstig / grenzwertig / ungünstig layer; white where the slope area stays under 30°.
  // Without a valid bulletin (rt null) it shows all steep slopes.
  let rc=null;
  if(rateOn) rc=mix(rt?(rt.cls?(rt.slabs?SLABS_RGB[rt.cls]:rampRGB(rt.risk)).map(v=>v*(.75+.25*light)):c):steep||c,HAZE,haze);
  if(hot&&steep) c=steep;
  return [mix(c,HAZE,haze),plain,rc];
}

function renderPanorama(lat,lon,filter){
  const eye=elevBest(lat,lon,zoomFor(0)).h+10;
  const lines=new ImageData(W,H);
  contourPts=new Map(); // level -> Map(col -> [{row,d}]), for the labels
  hits=new Array(W);
  for(let col=0;col<W;col++){
    const az=col/PPD; let lowest=H, prev=NaN; hits[col]=[]; // prev: height of the last visible sample
    for(let d=8;d<MAXD;d+=Math.max(3,d*.004)){ // fine steps (half a screen pixel), or terrain turns into blocks and thin ridges get skipped
      const [la,lo]=move(lat,lon,az,d), {h,z}=elevBest(la,lo,zoomFor(d));
      if(z<0) continue; // no data at all: leave a gap, reported as missing tiles
      const drop=d*d/(2*R)*.87;
      const ang=Math.atan((h-drop-eye)/d)*180/Math.PI;
      const row=Math.max(0,Math.round((TOP-ang)*PPD));
      if(!(row<lowest)){ if(row>lowest+1) prev=NaN; continue; } // hidden behind nearer terrain: no contour across the gap
      const t=terrain(la,lo,z);
      if(!Number.isFinite(t.slope)) continue; // slope unknown (tile edge): never draw it as uncoloured, i.e. "safe"
      // contour line where the visible surface crosses a 100 m level; 100 m lines fade out from 6 to 12 km
      // (they get too dense to read), 500 m lines stay
      if(Number.isFinite(prev)&&lowest<H&&Math.floor(h/100)!==Math.floor(prev/100)){
        const major=Math.floor(h/500)!==Math.floor(prev/500);
        const a=major?.6:.4*Math.min(1,Math.max(0,(12000-d)/6000));
        if(a>0){
          lines.data.set([16,36,58,Math.round(a*255)],((lowest-1)*W+col)*4);
          const top=Math.max(h,prev), level=major?Math.floor(top/500)*500:Math.floor(top/100)*100;
          if(!contourPts.has(level)) contourPts.set(level,new Map());
          const byCol=contourPts.get(level); if(!byCol.has(col)) byCol.set(col,[]);
          byCol.get(col).push({row:lowest-1,d});
        }
      }
      prev=h;
      hits[col].push({top:row,bottom:lowest,h,d,la,lo,z,rt:null,...t});
      lowest=row;
    }
  }
  contours=new OffscreenCanvas(W,H);
  contours.getContext('2d').putImageData(lines,0,0);
  paint(filter);
}
// colours the stored samples (hits) into the images; a layer or filter change only repaints (~0.5 s),
// the ray casting above (~2.5 s) runs only for a new position or new tiles
function paint(filter){
  const variant=ratingVariant(), bulletin=usableBulletin(), rb=variant&&bulletin, beginner=variant==='beginner'; // rating only when its layer is on
  const img=new ImageData(W,H), bare=new ImageData(W,H), rateImg=variant?new ImageData(W,H):null; // bare: without slope colours
  const put=(a,o,c)=>{ a[o]=c[0]; a[o+1]=c[1]; a[o+2]=c[2]; a[o+3]=255; };
  for(let col=0;col<W;col++) for(const s of hits[col]){
    // günstig/ungünstig needs a valid bulletin; without one the layer shows all steep slopes
    s.rt=!rb?null:variant==='slabs'?slabsAt(rb.b,s.la,s.lo,s.z,s.h,s.aspect):munterAt(rb.b,s.la,s.lo,s.z,s.h,s.aspect,beginner);
    const [c,p,q]=colour(s,s.h,s.d,s.rt,!!variant,filter,bulletin);
    for(let y=s.top;y<s.bottom;y++){ const o=(y*W+col)*4; put(img.data,o,c); put(bare.data,o,p); if(q) put(rateImg.data,o,q); }
  }
  pano=new OffscreenCanvas(W,H);
  pano.getContext('2d').putImageData(img,0,0);
  relief=new OffscreenCanvas(W,H);
  relief.getContext('2d').putImageData(bare,0,0);
  rated=null; ratedFor=variant;
  if(rateImg){ rated=new OffscreenCanvas(W,H); rated.getContext('2d').putImageData(rateImg,0,0); }
}

// Peak names from OpenStreetMap. Inside the tile area they come with the tiles (tiles/peaks.json),
// because the public Overpass servers are often overloaded. Elsewhere Overpass is asked (two servers);
// every answer is kept locally for offline use.
let localPeaks=null; // tiles/peaks.json from scripts/build_peaks.py
export async function loadLocalPeaks(){
  try{ const r=await fetch('tiles/peaks.json'); if(r.ok) localPeaks=await r.json(); }
  catch(e){ console.warn('no local peak list',e); }
}
const OVERPASS=['https://overpass-api.de/api/interpreter','https://maps.mail.ru/osm/tools/overpass/api/interpreter'];
export async function fetchPeaks(lat,lon,radius){
  const q=`[out:json][timeout:25];node[natural=peak][name](around:${Math.round(radius)},${lat},${lon});out;`;
  let last;
  for(const url of OVERPASS){
    try{
      // busy servers can hold a request for minutes: give up after 20 s
      const res=await fetch(url,{method:'POST',body:new URLSearchParams({data:q}),signal:AbortSignal.timeout(20000)});
      if(!res.ok) throw new Error('Overpass '+res.status);
      const elements=(await res.json()).elements, store=load('peaks')||{};
      for(const n of elements) store[n.id]=[n.tags.name,n.lat,n.lon,parseFloat(n.tags.ele)||0];
      save('peaks',store);
      return elements;
    }catch(e){ last=e; }
  }
  throw last;
}
function peaksNear(list,lat,lon,radius){
  return list.map(([name,la,lo,ele])=>({lat:la,lon:lo,tags:{name,ele:ele||''}}))
    .filter(n=>Math.hypot((n.lat-lat)*111320,(n.lon-lon)*111320*Math.cos(lat*Math.PI/180))<=radius);
}
const storedPeaks=(lat,lon,radius)=>peaksNear(Object.values(load('peaks')||{}),lat,lon,radius);
// does the local peak list cover everything within radius?
export function localPeaksCover(lat,lon,radius){
  const b=localPeaks?.bbox, dlat=radius/111320, dlon=radius/(111320*Math.cos(lat*Math.PI/180));
  return !!b&&lat-dlat>=b[1]&&lat+dlat<=b[3]&&lon-dlon>=b[0]&&lon+dlon<=b[2];
}
export async function loadPeaks(lat,lon){
  peaks=[];
  let elements;
  if(localPeaksCover(lat,lon,MAXD)) elements=peaksNear(localPeaks.peaks,lat,lon,MAXD);
  else try{ elements=await fetchPeaks(lat,lon,MAXD); }catch(e){ elements=storedPeaks(lat,lon,MAXD); }
  try{
    const eye=elevBest(lat,lon,zoomFor(0)).h+10;
    for(const n of elements){
      const dy=(n.lat-lat)*111320, dx=(n.lon-lon)*111320*Math.cos(lat*Math.PI/180), d=Math.hypot(dx,dy);
      const h=parseFloat(n.tags.ele)||elevBest(n.lat,n.lon,zoomFor(d)).h;
      if(d<200||!h) continue;
      const az=(Math.atan2(dx,dy)*180/Math.PI+360)%360;
      const row=(TOP-Math.atan((h-d*d/(2*R)*.87-eye)/d)*180/Math.PI)*PPD;
      const col=Math.round(az*PPD)%W;
      // visible if terrain at about this distance reaches the screen
      if(hits[col].some(s=>Math.abs(s.d-d)<Math.max(250,d*.05))) peaks.push({name:n.tags.name,h,col,row,d});
    }
    peaks.sort((a,b)=>b.h-a.h);
  }catch(e){ console.warn('peaks unavailable',e); }
}

// ---- drawing the visible window ----
const scale=()=>cv.clientHeight/(VIEW*PPD);
const offY=()=>(TOP-view.el-VIEW/2)*PPD; // first panorama row on screen
// where the view points and how wide it is, in degrees
export const viewDirection=()=>({az:view.az,fov:Math.min(359,cv.clientWidth/scale()/PPD)});
export function updateDir(){
  const az=((view.az%360)+360)%360, i=Math.round(az/45)%8;
  $('dirTxt').textContent=`${DE[NAMES[i]]} ${Math.round(az)%360}°`;
  $('compass').setAttribute('aria-label',`Blickrichtung ${DE[NAMES[i]]}, ${Math.round(az)%360} Grad`);
  // icons/ui/compass.svg: blue wedge = horizontal field of view on screen, needle = view direction
  if(!hasSymbol('compass')) return;
  let c=$('compassSvg').firstChild;
  if(!c){ c=tpl('compass',34,34); $('compassSvg').append(c); }
  const {fov}=viewDirection(), R=30, p=(a,r)=>`${(32+r*Math.sin(a*Math.PI/180)).toFixed(1)},${(32-r*Math.cos(a*Math.PI/180)).toFixed(1)}`;
  c.$('view').setAttribute('d',`M32,32 L${p(az-fov/2,R)} A${R},${R} 0 ${fov>180?1:0} 1 ${p(az+fov/2,R)} Z`);
  c.$('needle').setAttribute('transform',`rotate(${az.toFixed(1)} 32 32)`);
}
export function draw(){
  const w=cv.clientWidth, h=cv.clientHeight, dpr=devicePixelRatio||1;
  cv.width=Math.round(w*dpr); cv.height=Math.round(h*dpr);
  g.setTransform(dpr,0,0,dpr,0,0);
  updateDir();
  if(!pano) return;
  const s=scale(), span=w/s, left=view.az*PPD-span/2;
  // +1 px overlap hides the hairline where the 360° image wraps
  for(let x=((-left%W)+W)%W-W; x<span; x+=W){
    g.drawImage(ratingVariant()&&rated?rated:layer==='slopes'?pano:relief,0,offY(),W,VIEW*PPD,x*s,0,W*s+1,h);
    if(contours&&contoursOn) g.drawImage(contours,0,offY(),W,VIEW*PPD,x*s,0,W*s+1,h);
  }
  g.font='600 13px system-ui,sans-serif'; g.textAlign='center'; g.lineJoin='round';
  const used=[];
  for(const p of peaks){
    const x=((p.col-left)%W+W)%W*s;
    const y=(p.row-offY())*s;
    // skip labels off screen (vertically too, the view can look up and down)
    if(x>w||y<0||y>h) continue;
    // label above the peak; near the top edge (under the top bar) below it, so it stays visible
    const dir=y<100?1:-1, ly=y+dir*(dir>0?44:36);
    const label=`${p.name} · ${fmt(Math.round(p.h))} m`;
    // keep the text on screen for peaks near the left or right edge
    const half=g.measureText(label).width/2+6, lx=Math.min(Math.max(x,half),w-half);
    // peaks come highest first: a lower peak whose label would overlap one already drawn gets none
    if(used.some(u=>lx-half<u.r&&lx+half>u.l&&Math.abs(ly-u.y)<18)) continue;
    used.push({l:lx-half,r:lx+half,y:ly});
    g.strokeStyle='#10243A'; g.lineWidth=1;
    g.beginPath(); g.moveTo(x,y); g.lineTo(x,y+dir*30); g.stroke();
    g.strokeStyle='rgba(255,255,255,.75)'; g.lineWidth=3; g.strokeText(label,lx,ly);
    g.fillStyle='#10243A'; g.fillText(label,lx,ly);
  }
  if(contours&&contoursOn) labelContours(s,w,h,left,used);
}
// height labels on the contour lines: 500 m lines everywhere, 100 m lines within 6 km (where they are fully drawn).
// Only where the line runs fairly flat for a few pixels (a real line, not a stray crossing), at most one label
// per height 1 label on a phone (leftmost), 3 on wider screens a third of the width apart, never over a peak label or another height label.
function labelContours(s,w,h,left,used){
  g.font='600 11px system-ui,sans-serif'; g.textAlign='center';
  const levels=[...contourPts.keys()].sort((a,b)=>(b%500===0)-(a%500===0)||b-a); // 500 m lines first
  const firstCol=Math.floor(left), cols=Math.ceil(w/s);
  for(const level of levels){
    const major=level%500===0, byCol=contourPts.get(level), label=fmt(level);
    const half=g.measureText(label).width/2+4;
    // per height on screen: phone 1 label, the leftmost place that fits; wider screens up to 3, a third of the width apart
    let lastX=-Infinity, count=0; const gap=Math.max(major?160:240,w/3), max=w<600?1:3;
    for(let i=0;i<cols&&count<max;i+=2){
      const col=((firstCol+i)%W+W)%W, pts=byCol.get(col); if(!pts) continue;
      const x=i*s; if(x-lastX<gap||x<half||x>w-half) continue;
      for(const p of pts){
        if(!major&&p.d>6000) continue;
        const y=(p.row-offY())*s; if(y<84||y>h-150) continue; // not under the top bar or the bottom panel
        // the same line a few columns left and right, at about the same height
        const near=c=>(byCol.get(((col+c)%W+W)%W)||[]).some(q=>Math.abs(q.row-p.row)<=3);
        if(!near(-4)||!near(4)) continue;
        const ly=y+4;
        if(used.some(u=>x-half<u.r&&x+half>u.l&&Math.abs(ly-u.y)<16)) continue;
        used.push({l:x-half,r:x+half,y:ly}); lastX=x; count++;
        g.strokeStyle='rgba(255,255,255,.85)'; g.lineWidth=3; g.strokeText(label,x,ly);
        g.fillStyle=major?'#10243A':'#4A5A6C'; g.fillText(label,x,ly);
        break;
      }
    }
  }
}

// ---- interface for app.js ----
// calculates the panorama for a position and raises the view to the skyline
export function show(lat,lon,filter){ renderPanorama(lat,lon,filter); fitView(); draw(); }
// colours again after a change of the filter
export function repaint(filter){ if(hits){ paint(filter); draw(); } }
export function setLayer(name,filter){
  layer=name;
  const v=ratingVariant();
  if(v&&(!rated||ratedFor!==v)&&hits) paint(filter); // the rating image is only computed while its layer is on
  draw();
}
export function setContours(on){ contoursOn=on; draw(); }
export const hideInfo=()=>{ $('info').hidden=true; };

// after a new render: raise the view until the skyline around the viewing direction is on screen
function fitView(){
  let sky=-90;
  for(let a=-25;a<=25;a++){
    const seg=hits[((Math.round((view.az+a)*PPD))%W+W)%W], top=seg[seg.length-1];
    if(top) sky=Math.max(sky,TOP-top.top/PPD);
  }
  view.el=clampEl(Math.max(-5,sky+6-VIEW/2));
}
const look=(daz,del)=>{ view.az=((view.az+daz)%360+360)%360; view.el=clampEl(view.el+del); $('info').hidden=true; draw(); };
let infoAt=null; // tapped spot shown on the info card
// connects the canvas: drag, wheel, arrow keys, tap. moveTo(lat,lon) moves the viewpoint, false if not possible now
export function initPanorama({moveTo}){
  cv=$('c'); g=cv.getContext('2d');
  let start=null, moved=false;
  cv.onpointerdown=e=>{start={x:e.clientX,y:e.clientY,az:view.az,el:view.el};moved=false;cv.setPointerCapture(e.pointerId)};
  cv.onpointermove=e=>{
    if(!start) return;
    if(Math.hypot(e.clientX-start.x,e.clientY-start.y)>3){ moved=true; $('info').hidden=true; }
    // the image follows the finger: drag down to look up
    view.az=((start.az-(e.clientX-start.x)/scale()/PPD)%360+360)%360;
    view.el=clampEl(start.el+(e.clientY-start.y)/scale()/PPD); draw();
  };
  cv.onpointerup=e=>{
    start=null;
    if(moved||!hits) return;
    const s=scale(), col=((Math.round(view.az*PPD+(e.offsetX-cv.clientWidth/2)/s))%W+W)%W, row=e.offsetY/s+offY();
    const h=hits[col].find(q=>row>=q.top&&row<q.bottom);
    $('info').hidden=false;
    $('info').textContent=h?`${fmt(Math.round(h.h))} m · ${Math.round(h.slope)}° · Exposition ${DE[aspectName(h.aspect)]} · ${fmt(h.d/1000,1)} km entfernt · ${sourceNote(h.la,h.lo,h.z)}`
      +(h.rt&&ratingVariant()?` · ${ratingText(h.rt)}`:''):'Himmel';
    infoAt=h?[h.la,h.lo]:null;
    $('info').classList.toggle('go',!!h);
    if(h) el('span','Hierhin stellen ›',$('info'),'gohint');
  };
  // tap on the info card: move the viewpoint to the tapped spot, keep the view direction
  $('info').onclick=()=>{
    if(infoAt&&moveTo(...infoAt)){ infoAt=null; hideInfo(); }
  };
  // wheel / trackpad: vertical scroll looks up and down, horizontal scroll turns
  cv.addEventListener('wheel',e=>{ e.preventDefault(); const k=1/scale()/PPD; look(e.deltaX*k,-e.deltaY*k); },{passive:false});
  addEventListener('keydown',e=>{
    if(document.querySelector('dialog[open]')||/INPUT|SELECT/.test(document.activeElement?.tagName)) return;
    const k={ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,5],ArrowDown:[0,-5]}[e.key];
    if(k){ e.preventDefault(); look(...k); }
  });
}
