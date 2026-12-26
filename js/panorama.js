// The panorama: ray casting, colours, contour lines, peak names, and turning the view on the canvas.
// Picture, view direction and tapped spot stay in this module.
import {$,DE,fmt,el,load,save,hasSymbol,tpl} from './util.js';
import {NAMES,aspectName,grm,snowcard,slabs} from './risk.js';
import {MAXD,zoomFor,sourceNote,move,terrain,elevBest,steepestAt,slopeAreaAt} from './terrain.js';
import {dense} from './gpx.js';
import {usableBulletin,problemHits} from './bulletin.js';
import {LAYERS,cardRGB,RELIEF,RIDGES,RIDGE_MIN_JUMP,CONTOURS,NO_DATA,LABELS,SKYLINE_AT,TRACK} from './theme.js';

// panorama image covers TOP..BOTTOM degrees; the screen shows a window of it (VIEW degrees high, divided by the zoom) that can be moved up and down
const PPD=8, TOP=90, BOTTOM=-90, VIEW=70, W=360*PPD, H=(TOP-BOTTOM)*PPD, R=6371000;
let cv, g; // canvas and its context, set by initPanorama
let pano, relief, rated, ratedFor=null, unknown=false, contourLines, contourPts=new Map(), hits, peaks=[],
  gaps,  // per column [{top,bottom}]: directions where elevation data is missing
  ridges, view={az:225,el:-5,zoom:1}; // default: south-west, centre 5° below the horizon
let layer=null, contoursOn=true; // colour layer 'slopes' | 'grm' | 'snowcard' | 'slabs' | null
const riskLayer=()=>layer in RATE?layer:null;
const visible=()=>VIEW/view.zoom; // degrees from the top to the bottom of the screen
const clampEl=el=>Math.max(BOTTOM,Math.min(TOP,el)); // the middle of the screen: from straight down to straight up
const wrap=az=>((az%360)+360)%360;

// ---- risk layers: texts and colours (theme.js) ----
const steepestText=rt=>`steilste Stelle im ${rt.whole?`ganzen Hang (bis ${rt.r} m)`:`Umkreis von ${rt.r} m`} ${Math.round(rt.deg)}°`;
const RISK_TEXT={
  grm:rt=>`GRM: ${['','tiefes','erhöhtes','hohes'][rt.cls]} Risiko, Stufe ${rt.level}${rt.level<rt.given?` statt ${rt.given}`:''}, ${rt.critical?'':'keine '}kritische Lage, ${steepestText(rt)} (erhöht ab ${rt.limit}°, hoch ab ${rt.limit+5}°)`,
  snowcard:rt=>`SnowCard: ${rt.cls?['Grün','Gelb','Orange','Rot'][rt.cls-1]:'unter 27° nicht bewertet'}, Stufe ${rt.level}, ${rt.critical?'ungünstig':'günstig'}, ${steepestText(rt)}${rt.deg>42?' (über 42° endet die Grafik)':''}`,
  slabs:rt=>`SLABS: ${fmt(rt.rr,rt.rr<1?2:1)}× Durchschnittsrisiko, Stufe ${rt.dl}, Hangneigung (85 % im Hangbereich) ${Math.round(rt.msa)}°, ${rt.dce>=960?'tief in':rt.dce>=0?`${Math.round(rt.dce)} m in`:`${Math.round(-rt.dce)} m außerhalb`} der kritischen Höhe, kritische Expositionen ${Math.round(rt.aof*100)} %`,
};
export const ratingText=rt=>rt.stop?'Stufe 5: Verzicht':rt.unknown?'Risiko unbekannt: Höhendaten fehlen in der Umgebung':RISK_TEXT[rt.method](rt);
// null: no colour (SnowCard under 27°)
const riskRGB=rt=>rt.stop?LAYERS.stop:!rt.cls?null:rt.method==='snowcard'?cardRGB(rt.value):rt.below?LAYERS.below:LAYERS.risk[rt.cls-1];
// the risk methods (js/risk.js) at a point of the terrain
export const grmAt=(b,la,lo,z,h,aspect)=>grm({bulletin:b,h,aspect,steepest:(r,whole)=>steepestAt(la,lo,z,r,whole)});
export const snowcardAt=(b,la,lo,z,h,aspect)=>snowcard({bulletin:b,h,aspect,steepest:(r,whole)=>steepestAt(la,lo,z,r,whole)});
export const slabsAt=(b,la,lo,z,h,aspect)=>slabs({bulletin:b,h,aspect,area:()=>slopeAreaAt(la,lo,z)});
const RATE={grm:grmAt,snowcard:snowcardAt,slabs:slabsAt};

// ---- panorama ----
// filter: which slopes 'Hangneigung' colours {mode,minEl,aspects}; bulletin: the valid one, or null
export function colour(t,h,d,rt,rateOn,filter,bulletin){
  // relief lit from the north-west, 45° high (hill shading): 1 = faces the light, 0 = turned away
  const lit=Math.cos((t.aspect-315)*Math.PI/180), sl=t.slope*Math.PI/180;
  const light=Math.max(0,Math.min(1,Math.SQRT1_2*(Math.cos(sl)+Math.sin(sl)*lit)/RELIEF.full));
  const near=RELIEF.shade+(RELIEF.lit-RELIEF.shade)*light, grey=near+(RELIEF.far-near)*Math.min(RELIEF.haze,d/MAXD*.8);
  const plain=[grey,grey,grey];
  const mode=filter.mode, a=aspectName(t.aspect);
  // without a bulletin, show all steep slopes rather than none
  const hot=mode==='slope' || (mode==='manual' ? h>=filter.minEl && filter.aspects.includes(a)
    : !bulletin || (bulletin.b.avalancheProblems||[]).some(p=>problemHits(p,h,a)));
  // layer colours: the legend colour on lit slopes, darker on shaded ones, so the relief stays visible; no haze
  const shaded=c=>{ const f=RELIEF.colourShade+(1-RELIEF.colourShade)*light; return c.map(v=>v*f); };
  const steep=t.slope>=30&&shaded(LAYERS.slopes[t.slope<35?0:t.slope<40?1:t.slope<45?2:3]);
  // Risk layer. Without a valid bulletin (rt null) or with missing elevation data nearby it shows all steep slopes.
  let rc=null;
  if(rateOn){ const c=rt&&!rt.unknown?riskRGB(rt):null; rc=c?shaded(c):rt&&!rt.unknown?plain:steep||plain; }
  return [hot&&steep?steep:plain,plain,rc];
}

function renderPanorama(lat,lon,filter){
  const eye=elevBest(lat,lon,zoomFor(0)).h+10;
  contourPts=new Map(); // level -> Map(col -> [{row,y,d}])
  hits=new Array(W); gaps=new Array(W);
  const horizon=TOP*PPD;
  for(let col=0;col<W;col++){
    const az=col/PPD; let lowest=H, prev=NaN, prevY=0; hits[col]=[]; gaps[col]=[]; // prev: height of the last visible sample
    // missing: no data since the last visible sample; dip: how far the terrain falls behind it (hidden)
    let missing=!Number.isFinite(eye), dip=0, last=null;
    for(let d=8;d<MAXD;d+=Math.max(3,d*.004)){ // fine steps (half a screen pixel), or terrain turns into blocks and thin ridges get skipped
      const [la,lo]=move(lat,lon,az,d), {h,z}=elevBest(la,lo,zoomFor(d));
      if(z<0){ missing=true; continue; } // no data at all: marked below, and reported as missing tiles
      const drop=d*d/(2*R)*.87;
      const ang=Math.atan((h-drop-eye)/d)*180/Math.PI;
      const y=(TOP-ang)*PPD, row=Math.max(0,Math.round(y));
      if(!(row<lowest)){ if(row>lowest+1) prev=NaN; if(last){ if(y<last.y) last.y=y; else if(y-last.y>dip) dip=y-last.y; } continue; } // hidden behind nearer terrain: no contour across the gap
      const t=terrain(la,lo,z);
      if(!Number.isFinite(t.slope)){ missing=true; continue; } // slope unknown (tile edge): never draw it as uncoloured, i.e. "safe"
      // contour line where the visible surface crosses a 100 m level; 100 m lines fade out from 6 to 12 km
      // (they get too dense to read), 500 m lines stay
      if(Number.isFinite(prev)&&lowest<H&&Math.floor(h/100)!==Math.floor(prev/100)){
        const major=Math.floor(h/500)!==Math.floor(prev/500);
        if(major||d<12000){
          const top=Math.max(h,prev), level=major?Math.floor(top/500)*500:Math.floor(top/100)*100;
          if(!contourPts.has(level)) contourPts.set(level,new Map());
          const byCol=contourPts.get(level); if(!byCol.has(col)) byCol.set(col,[]);
          const f=(level-prev)/(h-prev); // where between the two samples
          byCol.get(col).push({row:lowest-1,y:prevY+(y-prevY)*Math.max(0,Math.min(1,f)),d});
        }
      }
      prev=h; prevY=y;
      // after missing data the rows in between are unknown, not part of the terrain behind
      let bottom=lowest;
      if(missing&&lowest-row>1){ gaps[col].push({top:row+1,bottom:lowest}); bottom=row+1; }
      last={top:row,bottom,y,dip,h,d,la,lo,z,rt:null,...t}; hits[col].push(last);
      lowest=row; missing=false; dip=0;
    }
    // no data up to the end of the view: terrain of unknown height could stand there
    if(missing) gaps[col].push({top:Math.max(0,Math.min(horizon,lowest-10)),bottom:lowest});
  }
  contourLines=linkContours(); ridges=findRidges();
  place={lat,lon,eye}; placeTrack();
  paint(filter);
}
// Contour points of neighbouring columns joined to lines, per column [y, y in the next column, style in CONTOURS.lines]
function linkContours(){
  const out=Array.from({length:W},()=>[]);
  for(const [level,byCol] of contourPts) for(const [col,pts] of byCol){
    const next=byCol.get((col+1)%W); if(!next) continue;
    for(const p of pts){
      let best=null, dist=5;
      for(const n of next){ const q=Math.abs(n.y-p.y); if(q<dist&&n.d/p.d<1.25&&p.d/n.d<1.25){ dist=q; best=n; } }
      if(best) out[col].push([p.y,best.y,level%500===0?0:p.d<8000?1:2]);
    }
  }
  return out;
}
// Lines along the edges where nearer terrain hides what is behind it, per column [y, y in the next column, kind].
// Kind = index in RIDGES: 0 skyline, then by the jump in distance.
function findRidges(){
  const edges=hits.map((list,col)=>list.map((a,i)=>{
    const b=list[i+1];
    if(!b) return gaps[col].some(q=>q.bottom===a.top)?null:{y:a.y,d:a.d,kind:0};
    if(b.d-a.d<RIDGE_MIN_JUMP) return null;
    const kind=RIDGES.findIndex((r,k)=>k&&b.d/a.d>=r.ratio&&b.dip>=r.dip);
    return kind>0?{y:a.y,d:a.d,kind}:null;
  }).filter(Boolean));
  return edges.map((list,col)=>{
    const next=edges[(col+1)%W], out=[];
    for(const e of list){
      let best=null, dist=e.kind?4:Infinity; // the skyline never breaks, other lines need a close neighbour at a similar distance
      for(const n of next) if(e.kind?n.d/e.d<1.25&&e.d/n.d<1.25:n.kind===0){ const q=Math.abs(n.y-e.y); if(q<dist){ dist=q; best=n; } }
      if(best) out.push([e.y,best.y,e.kind]);
    }
    return out;
  });
}
// does the picture contain directions without elevation data?
// (with a risk layer also: places where data for the rating is missing)
export const hasGaps=()=>!!gaps&&gaps.some(list=>list.length)||!!riskLayer()&&unknown;
// colours the stored samples (hits) into the images; a layer or filter change only repaints (~0.5 s),
// the ray casting above (~2.5 s) runs only for a new position or new tiles
function paint(filter){
  const method=riskLayer(), rateOn=!!method, bulletin=usableBulletin(); // rating only when its layer is on
  const img=new ImageData(W,H), bare=new ImageData(W,H), rateImg=rateOn?new ImageData(W,H):null; // bare: without slope colours
  const put=(a,o,c)=>{ a[o]=c[0]; a[o+1]=c[1]; a[o+2]=c[2]; a[o+3]=255; };
  unknown=false;
  const striped=(col,y)=>(col+y)%NO_DATA.period<NO_DATA.width;
  for(let col=0;col<W;col++) for(const s of hits[col]){
    // a risk layer needs a valid bulletin; without one it shows all steep slopes
    s.rt=rateOn&&bulletin?RATE[method](bulletin.b,s.la,s.lo,s.z,s.h,s.aspect):null;
    const [c,p,q]=colour(s,s.h,s.d,s.rt,rateOn,filter,bulletin);
    const hatch=s.rt?.unknown&&!(s.slope>=30); // not steep itself, surroundings unknown: marked like missing data
    if(s.rt?.unknown) unknown=true;
    for(let y=s.top;y<s.bottom;y++){ const o=(y*W+col)*4; put(img.data,o,c); put(bare.data,o,p); if(q) put(rateImg.data,o,hatch&&striped(col,y)?NO_DATA.stripe:q); }
  }
  for(let col=0;col<W;col++) for(const s of gaps[col]) for(let y=s.top;y<s.bottom;y++){
    const o=(y*W+col)*4, c=striped(col,y)?NO_DATA.stripe:NO_DATA.ground;
    put(img.data,o,c); put(bare.data,o,c); if(rateImg) put(rateImg.data,o,c);
  }
  pano=new OffscreenCanvas(W,H);
  pano.getContext('2d').putImageData(img,0,0);
  relief=new OffscreenCanvas(W,H);
  relief.getContext('2d').putImageData(bare,0,0);
  rated=null; ratedFor=method;
  if(rateImg){ rated=new OffscreenCanvas(W,H); rated.getContext('2d').putImageData(rateImg,0,0); }
}

// ---- GPX track ----
let track=[], trackLines=[], place=null; // lines of the file; their visible parts in the picture; viewpoint {lat,lon,eye}
// Visible parts of the lines as [{x,y}] in image pixels, x runs on past the edge of the 360° picture. Elevations come from the
// terrain, not from the file. Hidden: nearer terrain in the same direction reaches higher. height(lat,lon,distance) -> metres
export function trackInView(lines,{lat,lon,eye},hits,height){
  const out=[], KM=111320, k=KM*Math.cos(lat*Math.PI/180);
  for(const line of lines){
    let part=null, before=0;
    for(const [la,lo] of dense(line,10)){
      const dx=(lo-lon)*k, dy=(la-lat)*KM, d=Math.hypot(dx,dy), h=d<15||d>MAXD?NaN:height(la,lo,d);
      const y=(TOP-Math.atan((h-d*d/(2*R)*.87-eye)/d)*180/Math.PI)*PPD, c=wrap(Math.atan2(dx,dy)*180/Math.PI)*PPD;
      const near=d-Math.max(15,d*.01); // the slope the track runs on does not hide it
      if(!(y===y)||hits[Math.round(c)%W].some(s=>s.d<near&&s.top<y-2)){ part=null; continue; }
      if(!part) out.push(part=[]);
      const x=part.length?before+((c-before)%W+W*1.5)%W-W/2:c; // the short way round
      part.push({x,y}); before=x;
    }
  }
  return out.filter(p=>p.length>1);
}
const placeTrack=()=>{ trackLines=hits&&place?trackInView(track,place,hits,(la,lo,d)=>elevBest(la,lo,zoomFor(d)).h):[]; };
export function setTrack(lines){ track=lines; placeTrack(); draw(); }
function drawTrack(s,left,span){
  if(!trackLines.length) return;
  const path=new Path2D(), oy=offY();
  for(const part of trackLines){
    const xs=part.map(p=>p.x), low=Math.min(...xs), high=Math.max(...xs);
    for(let turn=Math.ceil((left-high)/W);low+turn*W<=left+span;turn++) // where the 360° picture repeats
      part.forEach((p,i)=>path[i?'lineTo':'moveTo']((p.x+turn*W-left)*s,(p.y-oy)*s));
  }
  g.lineCap=g.lineJoin='round';
  g.strokeStyle=TRACK.edge; g.lineWidth=TRACK.edgeWidth; g.stroke(path);
  g.strokeStyle=TRACK.colour; g.lineWidth=TRACK.width; g.stroke(path);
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
const scale=()=>cv.clientHeight/(visible()*PPD);
const offY=()=>(TOP-view.el-visible()/2)*PPD; // first panorama row on screen
// where the view points and how wide it is, in degrees
export const viewDirection=()=>({az:view.az,fov:Math.min(359,cv.clientWidth/scale()/PPD)});
export function updateDir(){
  const az=wrap(view.az), i=Math.round(az/45)%8;
  $('dirTxt').textContent=`${DE[NAMES[i]]} ${Math.round(az)%360}°`;
  $('compass').setAttribute('aria-label',`Zu meinem Standort. Blickrichtung ${DE[NAMES[i]]}, ${Math.round(az)%360} Grad`);
  // icons/ui/compass.svg: blue wedge = horizontal field of view on screen, needle = view direction
  if(!hasSymbol('compass')) return;
  let c=$('compassSvg').firstChild;
  if(!c){ c=tpl('compass',44,44); $('compassSvg').append(c); }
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
  const image=riskLayer()&&rated?rated:layer==='slopes'?pano:relief, below=(H-offY())*s; // y where the picture ends
  // +1 px overlap hides the hairline where the 360° image wraps
  for(let x=((-left%W)+W)%W-W; x<span; x+=W){
    g.drawImage(image,0,offY(),W,visible()*PPD,x*s,0,W*s+1,h);
    if(below<h) g.drawImage(image,0,H-1,W,1,x*s,below-1,W*s+1,h-below+1); // past the point under the feet: ground, not sky
  }
  if(contoursOn) drawLines(contourLines,CONTOURS.lines,s,left,span);
  drawLines(ridges,RIDGES,s,left,span);
  drawTrack(s,left,span);
  if(contoursOn) labelContours(s,w,h,left,[]);
  drawPeaks(s,w,h,left);
}
// lines: per column [y, y in the next column, index in styles]; the first style is drawn last, on top
function drawLines(lines,styles,s,left,span){
  const paths=styles.map(()=>new Path2D()), oy=offY();
  for(let i=-1,first=Math.floor(left);i<=span+1;i++){
    const x=(first+i+.5-left)*s;
    for(const [a,b,kind] of lines[((first+i)%W+W)%W]){ paths[kind].moveTo(x,(a-oy)*s); paths[kind].lineTo(x+s,(b-oy)*s); }
  }
  g.lineCap='round';
  for(let k=styles.length-1;k>=0;k--){ g.strokeStyle=styles[k].colour; g.lineWidth=styles[k].width; g.stroke(paths[k]); }
}
// Screen areas under cards and buttons (from app.js): peak names and height labels keep clear of them
let covered=[];
export function setCovered(rects){ covered=rects; draw(); }
// What fits of a peak label starting at (x,y): 'full' (name and elevation), 'name', or 'none'. Lengths along the tilted pill
export function labelText(x,y,full,name,rects){
  const a=LABELS.angle*Math.PI/180, r=LABELS.height/2;
  const free=length=>{
    for(let t=-LABELS.pad;t<=length+LABELS.pad;t+=4){
      const px=x+t*Math.cos(a), py=y-t*Math.sin(a);
      if(rects.some(c=>Math.hypot(Math.max(c.left-px,0,px-c.right),Math.max(c.top-py,0,py-c.bottom))<r)) return false;
    }
    return true;
  };
  return free(full)?'full':free(name)?'name':'none';
}
// Peak names: tilted pills that all start at one height, with a line down to the summit. Peaks come highest first;
// one whose pill would touch a pill already placed is left out.
function drawPeaks(s,w,h,left){
  const L=LABELS, a=L.angle*Math.PI/180, room=(L.height+L.gap)/Math.sin(a), shown=[];
  for(const p of peaks){
    const x=((p.col-left)%W+W)%W*s, y=(p.row-offY())*s;
    if(x>w||y>h||y<L.minBase+L.clear) continue;
    if(!shown.some(q=>Math.abs(q.x-x)<room)) shown.push({p,x,y});
  }
  if(!shown.length) return;
  const base=Math.max(L.minBase,Math.min(h*L.base,...shown.map(q=>q.y-L.clear)));
  for(const q of shown){
    g.font=L.name; q.name=g.measureText(q.p.name).width;
    g.font=L.elevation; q.elevation=`${fmt(Math.round(q.p.h))} m`; q.full=q.name+6+g.measureText(q.elevation).width;
    q.text=labelText(q.x,base-L.height/2,q.full,q.name,covered);
  }
  const fits=shown.filter(q=>q.text!=='none');
  g.strokeStyle=L.line; g.lineWidth=L.lineWidth; g.beginPath();
  for(const q of fits){ g.moveTo(q.x,base); g.lineTo(q.x,q.y); }
  g.stroke();
  g.textAlign='left'; g.textBaseline='middle';
  for(const {p,x,name,full,elevation,text} of fits){
    const all=text==='full'?full:name;
    g.save(); g.translate(x,base-L.height/2); g.rotate(-a);
    g.fillStyle=L.pill; g.beginPath(); g.roundRect(-L.pad,-L.height/2,all+2*L.pad,L.height,L.height/2); g.fill();
    g.fillStyle=L.ink; if(text==='full'){ g.font=L.elevation; g.fillText(elevation,name+6,1); } g.font=L.name; g.fillText(p.name,0,0);
    g.restore();
  }
  g.textBaseline='alphabetic';
}
// height labels on the contour lines: 500 m lines everywhere, 100 m lines within 6 km (where they are fully drawn).
// Only where the line runs fairly flat for a few pixels (a real line, not a stray crossing), at most one label
// per height 1 label on a phone (leftmost), 3 on wider screens a third of the width apart, never over a peak label or another height label.
function labelContours(s,w,h,left,used){
  g.font='600 11px system-ui,sans-serif'; g.textAlign='center'; g.lineJoin='round';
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
        const y=(p.row-offY())*s; if(y<84||y>h-20) continue;
        if(covered.some(c=>x+half>c.left&&x-half<c.right&&y+8>c.top&&y-8<c.bottom)) continue; // not under a card or button
        // the same line a few columns left and right, at about the same height
        const near=c=>(byCol.get(((col+c)%W+W)%W)||[]).some(q=>Math.abs(q.row-p.row)<=3);
        if(!near(-4)||!near(4)) continue;
        const ly=y+4;
        if(used.some(u=>x-half<u.r&&x+half>u.l&&Math.abs(ly-u.y)<16)) continue;
        used.push({l:x-half,r:x+half,y:ly}); lastX=x; count++;
        g.strokeStyle=CONTOURS.halo; g.lineWidth=3; g.strokeText(label,x,ly);
        g.fillStyle=major?CONTOURS.label:CONTOURS.labelMinor; g.fillText(label,x,ly);
        break;
      }
    }
  }
}

// ---- interface for app.js ----
// calculates the panorama for a position and raises the view to the skyline
// keepView: same place with more terrain data, do not move the view
export function show(lat,lon,filter,keepView){ renderPanorama(lat,lon,filter); if(!keepView) fitView(); draw(); }
// colours again after a change of the filter
export function repaint(filter){ if(hits){ paint(filter); draw(); } }
export function setLayer(name,filter){
  layer=name;
  if(riskLayer()&&ratedFor!==layer&&hits) paint(filter); // the rating image is only computed while its layer is on
  draw();
}
export function setContours(on){ contoursOn=on; draw(); }
export const hideInfo=()=>{ $('info').hidden=true; };

// after a new render: put the highest skyline around the viewing direction at SKYLINE_AT
function fitView(){
  let sky=-90;
  for(let a=-25;a<=25;a++){
    const seg=hits[((Math.round((view.az+a)*PPD))%W+W)%W], top=seg[seg.length-1];
    if(top) sky=Math.max(sky,TOP-top.top/PPD);
  }
  // leaves room for the peak names above; on a low screen (landscape) that needs a larger share
  const at=Math.max(SKYLINE_AT,Math.min(.65,(LABELS.minBase+LABELS.clear+6)/cv.clientHeight));
  view.el=clampEl(sky+(at-.5)*visible());
}
// turned by hand. onTurn(daz,el): the phone steers the view; it takes the turn as a correction. el: the new elevation, null if only turned
let onTurn=null;
export const setTurnListener=f=>{ onTurn=f; };
const turn=(daz,del)=>{ view.az=wrap(view.az+daz); view.el=clampEl(view.el+del); if(daz||del) onTurn?.(daz,del?view.el:null); };
const look=(daz,del)=>{ turn(daz,del); $('info').hidden=true; draw(); };
// view direction from outside (sensor), drawn at most once per frame
let frame=0;
export function setDirection(az,el){ view.az=wrap(az); view.el=clampEl(el); frame||=requestAnimationFrame(()=>{ frame=0; draw(); }); }
// zooms by f around the spot dx,dy pixels from the middle; ppd: screen pixels per degree before
export const ZOOM={min:.6,max:4}; // beyond 4 the picture only gets blurred, it has 8 pixels per degree
export function zoomed({az,el,zoom},f,dx,dy,ppd){
  const z=Math.max(ZOOM.min,Math.min(ZOOM.max,zoom*f)), k=(1-zoom/z)/ppd;
  return {az:wrap(az+dx*k),el:el-dy*k,zoom:z};
}
function zoomBy(f,x=cv.clientWidth/2,y=cv.clientHeight/2){
  // while the phone steers, the direction stays
  Object.assign(view,zoomed(view,f,onTurn?0:x-cv.clientWidth/2,onTurn?0:y-cv.clientHeight/2,scale()*PPD));
  view.el=clampEl(view.el); $('info').hidden=true; draw();
}
let infoAt=null; // tapped spot shown on the info card
// connects the canvas: drag, pinch, wheel, keys, tap. moveTo(lat,lon) moves the viewpoint, false if not possible now
export function initPanorama({moveTo}){
  cv=$('c'); g=cv.getContext('2d');
  const fingers=new Map(); let start=null, moved=false, upDown=false; // pointerId -> {x,y}
  cv.onpointerdown=e=>{
    if(!fingers.size){ start={x:e.clientX,y:e.clientY}; moved=false; } else moved=true; // a second finger: no tap
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY}); cv.setPointerCapture(e.pointerId);
  };
  cv.onpointermove=e=>{
    const p=fingers.get(e.pointerId); if(!p) return;
    if(!moved&&Math.hypot(e.clientX-start.x,e.clientY-start.y)<=3) return;
    if(!moved){ moved=true; $('info').hidden=true; upDown=Math.abs(e.clientY-start.y)>Math.abs(e.clientX-start.x); }
    const other=[...fingers].find(([id])=>id!==e.pointerId)?.[1], k=1/scale()/PPD;
    if(other){ // pinch: each finger moves the middle by half its way
      const before=Math.hypot(p.x-other.x,p.y-other.y), after=Math.hypot(e.clientX-other.x,e.clientY-other.y);
      if(!onTurn) turn(-(e.clientX-p.x)/2*k,(e.clientY-p.y)/2*k);
      if(before>10&&after>10) zoomBy(after/before,(e.clientX+other.x)/2,(e.clientY+other.y)/2);
    }else // the image follows the finger: drag down to look up. While the phone steers a drag corrects only one of the two directions
      turn(onTurn&&upDown?0:-(e.clientX-p.x)*k,onTurn&&!upDown?0:(e.clientY-p.y)*k);
    p.x=e.clientX; p.y=e.clientY; draw();
  };
  cv.onpointercancel=e=>fingers.delete(e.pointerId);
  cv.onpointerup=e=>{
    fingers.delete(e.pointerId);
    if(moved||!hits) return;
    const s=scale(), col=((Math.round(view.az*PPD+(e.offsetX-cv.clientWidth/2)/s))%W+W)%W, row=Math.min(H-1,e.offsetY/s+offY());
    const h=hits[col].find(q=>row>=q.top&&row<q.bottom);
    const gap=!h&&gaps[col].some(q=>row>=q.top&&row<q.bottom);
    $('info').hidden=false;
    $('info').textContent=h?`${fmt(Math.round(h.h))} m · ${Math.round(h.slope)}° · Exposition ${DE[aspectName(h.aspect)]} · ${fmt(h.d/1000,1)} km entfernt · ${sourceNote(h.la,h.lo,h.z)}`
      +(h.rt&&riskLayer()?` · ${ratingText(h.rt)}`:''):gap?'Keine Höhendaten: nicht geprüftes Gelände':'Himmel';
    infoAt=h?[h.la,h.lo]:null;
    $('info').classList.toggle('go',!!h);
    if(h) el('span','Hierhin stellen ›',$('info'),'gohint');
  };
  // tap on the info card: move the viewpoint to the tapped spot, keep the view direction
  $('info').onclick=()=>{
    if(infoAt&&moveTo(...infoAt)){ infoAt=null; hideInfo(); }
  };
  // wheel / trackpad: vertical scroll looks up and down, horizontal scroll turns
  cv.addEventListener('wheel',e=>{ e.preventDefault(); const k=1/scale()/PPD;
    if(e.ctrlKey) zoomBy(Math.exp(-e.deltaY*.005),e.clientX,e.clientY); // also two fingers on a trackpad
    else look(e.deltaX*k,-e.deltaY*k);
  },{passive:false});
  addEventListener('keydown',e=>{
    if(document.querySelector('dialog[open]')||/INPUT|SELECT/.test(document.activeElement?.tagName)) return;
    const k={ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,5],ArrowDown:[0,-5]}[e.key];
    if(k){ e.preventDefault(); look(...k); }
    if(e.ctrlKey||e.metaKey||e.altKey) return; // the browser's own zoom
    const f={'+':1.25,'=':1.25,'-':.8,'0':1/view.zoom}[e.key];
    if(f) zoomBy(f);
  });
}
