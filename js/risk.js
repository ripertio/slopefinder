// Avalanche risk after GRM, SnowCard and SLABS. Pure calculation: no access to the page, the network
// or stored data. The caller passes the bulletin and the slopes around a point; heights come in through a lookup
// heights(z,x,y) -> Float32Array of 256 x 256 metres, or undefined for a missing tile.

// ---- bulletin: levels, bounds, core zone ----
export const NAMES=['N','NE','E','SE','S','SW','W','NW']; // bulletin codes
export const aspectName=a=>NAMES[Math.round(a/45)%8];
const TREELINE={lower:1600,upper:1900}; // assumption, chosen to include more terrain
export const LEVELS={low:[1,'gering'],moderate:[2,'mäßig'],considerable:[3,'erheblich'],high:[4,'groß'],very_high:[5,'sehr groß']};
export function bound(v,kind){ return v===undefined?null:v==='treeline'?TREELINE[kind]:+v; }
export const ratings=b=>(b.dangerRatings||[]).filter(r=>LEVELS[r.mainValue]);
export function levelAt(b,h){ // rating that applies at this elevation; several periods of the day: the highest
  const r=ratings(b); if(!r.length) return 0;
  const fit=r.filter(x=>{ const lo=bound(x.elevation?.lowerBound,'lower'), hi=bound(x.elevation?.upperBound,'upper'); return (lo===null||h>=lo)&&(hi===null||h<hi); });
  return Math.max(...(fit.length?fit:r).map(x=>LEVELS[x.mainValue][0]));
}
function coreProblems(b){
  let ps=(b.avalancheProblems||[]).filter(p=>!['no_distinct_avalanche_problem','favourable_situation'].includes(p.problemType));
  const noGlide=ps.filter(p=>p.problemType!=='gliding_snow'); if(noGlide.length) ps=noGlide;
  const lv=p=>LEVELS[p.dangerRatingValue]?.[0]; // with a level per problem, only the highest ones count
  if(ps.length&&ps.every(lv)){ const m=Math.max(...ps.map(lv)); ps=ps.filter(p=>lv(p)===m); }
  return ps;
}

// ---- core zone, the same for all methods ----
const namesZone=p=>!!p.aspects?.length||bound(p.elevation?.lowerBound,'lower')!==null||bound(p.elevation?.upperBound,'upper')!==null;
// problems with aspects or elevations; none if the bulletin names no core zone, or one problem concerns all slopes
function coreZone(b){ const ps=coreProblems(b); return ps.every(namesZone)?ps:[]; }
// how deep the point is inside the critical elevations of a problem, in metres; negative outside
function depth(p,h){
  const lo=bound(p.elevation?.lowerBound,'lower'), hi=bound(p.elevation?.upperBound,'upper');
  return Math.min(lo===null?Infinity:h-lo, hi===null?Infinity:hi-h);
}
// aspect and elevation inside the core zone of the same problem; without a core zone everything is critical
function isCritical(b,h,aspect){
  const zone=coreZone(b), a=aspectName(aspect);
  return !zone.length||zone.some(p=>(!p.aspects?.length||p.aspects.includes(a))&&depth(p,h)>=0);
}
// Result of every method: null without a danger level (the page shows all steep slopes), {stop,level} at level 5
// (not calculated), else {cls,...}: 0 no colour, 1 green, above that the warning colours.
const STOP=5;
// Elevation data missing in the search area: what is known can already be a risk, but never low risk
const checked=(r,gap)=>gap&&r.cls<=1?{...r,cls:0,unknown:true}:r;

// ---- GRM, Graphical Reduction Method (SLF) ----
// Outside the core zone one level lower. Limits: the line for less experienced people in the SLF graphic (40/35/30°),
// continued to 25° at level 4; high risk from 5° above it.
const GRM_RADIUS=[0,20,20,70,100];
// steepest(r): {deg,gap} of the steepest place (about 20 x 20 m) within r metres, see steepestTile
export function grm({bulletin,h,aspect,steepest}){
  const given=levelAt(bulletin,h);
  if(!given) return null;
  if(given===STOP) return {stop:true,level:given};
  const critical=isCritical(bulletin,h,aspect), level=critical?given:Math.max(1,given-1), r=GRM_RADIUS[level];
  const {deg,gap}=steepest(r), limit=45-5*level;
  return checked({method:'grm',cls:deg>=limit+5?3:deg>=limit?2:1,level,given,critical,r,deg,limit},gap);
}

// ---- SnowCard (DAV) ----
// Own implementation: start of yellow, orange and red in degrees, read from the two graphics at the middle of each level.
// null: not reached before the graphic ends at 42°. No level is subtracted, the two tables make the difference.
const CARD={
  critical:[null,[34,38.5,null],[32.5,35,39],[30,31.5,34],[27,28,30]],
  other:[null,[null,null,null],[38,null,null],[32,37,41],[27.5,29,31]]};
const CARD_RADIUS=[0,20,40,70,100], CARD_MIN=27, CARD_MAX=42, CARD_FADE=3; // degrees; green fades into yellow over CARD_FADE
// value for the colour: 0 green, 1 yellow, 2 orange, 3 red, continuous in between
function cardValue(starts,deg){
  const x=Math.min(deg,CARD_MAX), n=starts.filter(s=>s!==null&&x>=s).length; // n: colours reached
  const from=n?starts[n-1]:starts[0]-CARD_FADE, to=starts[n]??null;
  const v=to===null?n:Math.max(0,n+(x-from)/(to-from));
  return deg>CARD_MAX?Math.max(1,v):v; // beyond the graphic: the colour reached, at least yellow
}
export function snowcard({bulletin,h,aspect,steepest}){
  const level=levelAt(bulletin,h);
  if(!level) return null;
  if(level===STOP) return {stop:true,level};
  const critical=isCritical(bulletin,h,aspect), r=CARD_RADIUS[level], {deg,gap}=steepest(r);
  const value=cardValue(CARD[critical?'critical':'other'][level],deg);
  // cls: 0 grey (under 27°), 1 green, 2 yellow, 3 orange, 4 red
  return checked({method:'snowcard',cls:deg>=CARD_MIN?1+Math.floor(value):0,value,level,critical,r,deg},gap);
}

// ---- SLABS (Degraeuwe, Schmudlach, Winkler, Köhler 2024, Cold Regions Sci. Technol. 221, 104169, CC BY 4.0) ----
// logit(p) = b0 + s1(MSA40) + b1*DL + s2(DCE) + b2*AOF, used as relative risk f(MSA40) * 4.3^(DL-1) * g(DCE) * 3.4^AOF.
// f: risk ratios of Table 1 multiplied up, logarithmic in between, constant outside. g: Table 1 (500 m steps) and Fig. 2c,
// monotone cubic in between, held above 960 m (as the paper) and below -1000 m (no data).
const logInterp=(xs,ys)=>x=>{
  if(!(x>xs[0])) return x===x?ys[0]:NaN;
  if(x>=xs[xs.length-1]) return ys[ys.length-1];
  let i=0; while(x>xs[i+1]) i++;
  return ys[i]*(ys[i+1]/ys[i])**((x-xs[i])/(xs[i+1]-xs[i]));
};
export const slopeFactor=logInterp([20,25,30,35,40,45],[1,2.9,9.6,47,150,210]);
function pchip(xs,ys){
  const n=xs.length, h=[], d=[], m=new Array(n);
  for(let i=0;i<n-1;i++){ h[i]=xs[i+1]-xs[i]; d[i]=(ys[i+1]-ys[i])/h[i]; }
  m[0]=d[0]; m[n-1]=d[n-2];
  for(let i=1;i<n-1;i++){ if(d[i-1]*d[i]<=0) m[i]=0; else { const w1=2*h[i]+h[i-1], w2=h[i]+2*h[i-1]; m[i]=(w1+w2)/(w1/d[i-1]+w2/d[i]); } }
  return x=>{
    if(x<=xs[0]) return ys[0]; if(x>=xs[n-1]) return ys[n-1];
    let i=0; while(x>xs[i+1]) i++;
    const t=(x-xs[i])/h[i], t2=t*t, t3=t2*t;
    return (2*t3-3*t2+1)*ys[i]+(t3-2*t2+t)*h[i]*m[i]+(-2*t3+3*t2)*ys[i+1]+(t3-t2)*h[i]*m[i+1];
  };
}
const logElevation=pchip([-1000,-750,-500,-250,0,250,500,750,960],[-3.55,-2.5,-1.67,-.78,0,.6,.99,1.08,1.09]); // natural log
export const elevationFactor=dce=>Math.exp(logElevation(dce));
const RR_DL=4.3, RR_AOF=3.4, ELEVATED=2.52, HIGH=6.73; // Table 1; limits as multiples of the average risk, Fig. 3
// average risk on this scale: level 1 inside the critical aspects, deep inside the critical elevations, turns elevated at 40° (Fig. 3)
const AVERAGE=slopeFactor(40)*elevationFactor(1000)*RR_AOF/ELEVATED;
// level 1 without a core zone: the paper's risk-based default (W over N to SE, above 2000 m)
const LEVEL1={aspects:['W','NW','N','NE','E','SE'],elevation:{lowerBound:'2000'}};
// area(): the slope area around the point, {msa, sectors, gap}, see slopeAreaTile
export function slabs({bulletin,h,aspect,area}){
  const dl=levelAt(bulletin,h);
  if(!dl) return null;
  if(dl===STOP) return {stop:true,level:dl};
  let zone=coreZone(bulletin); if(!zone.length&&dl===1) zone=[LEVEL1];
  const {msa,sectors,gap}=area(), cells=sectors.reduce((a,b)=>a+b,0), own=NAMES.indexOf(aspectName(aspect));
  // AOF: share of the cells over 25° that face a critical aspect; no such cell: the aspect of the point
  const share=p=>!p.aspects?.length?1:cells?NAMES.reduce((sum,n,i)=>sum+(p.aspects.includes(n)?sectors[i]:0),0)/cells:+p.aspects.includes(NAMES[own]);
  let best=0, dce=Infinity, aof=1;
  if(!zone.length) best=elevationFactor(Infinity)*RR_AOF; // a level but no core zone: everything counts as inside
  for(const p of zone){ // several problems: the most critical one
    const d=depth(p,h), f=share(p), v=elevationFactor(d)*RR_AOF**f;
    if(v>best){ best=v; dce=d; aof=f; }
  }
  const rr=slopeFactor(msa)*RR_DL**(dl-1)*best/AVERAGE, risk=1+Math.log(rr/ELEVATED)/Math.log(HIGH/ELEVATED);
  // risk on a log scale: 1 = elevated, 2 = high; below 0 (RR < 0.94) the risk is below average: lighter green
  return checked({method:'slabs',cls:risk>=2?3:risk>=1?2:1,below:risk<0,risk:Math.min(3,risk),rr,dl,msa,dce,aof},gap);
}

// ---- slopes around a point, for a whole terrain tile ----
// gap: 1 where elevation data is missing in the area; the values then come from the known part (NaN if there is none)
const mpp=(z,Y)=>40075016*Math.cos(tileLat(z,Y+.5)*Math.PI/180)/(256*2**z); // metres per pixel
// steepest place of about 20 x 20 m (mean slope of the cells in it) within r metres
export function steepestTile(heights,z,X,Y,r){
  const m=mpp(z,Y), R=Math.floor(r/m), B=Math.max(0,Math.round((20/m-1)/2)); // reach and half patch in cells; 0 on coarse tiles
  const {s,N}=slopeGrid(heights,z,X,Y,R+B), M=256+2*R, w=2*B+1;
  // mean of the known cells of each patch; NaN if it has none
  const patch=new Float32Array(M*M), holes=new Uint8Array(M*M);
  for(let j=0;j<M;j++) for(let i=0;i<M;i++){
    let sum=0, n=0;
    for(let jj=0;jj<w;jj++) for(let ii=0;ii<w;ii++){ const v=s[(j+jj)*N+i+ii]; if(v===v){ sum+=v; n++; } }
    patch[j*M+i]=n?sum/n:-1; holes[j*M+i]=n<w*w?1:0;
  }
  // highest value in a circle: per row of the circle two overlapping windows of 2^k cells
  const highest=(from,out)=>{
    const steps=[from];
    for(let k=1;2**k<=2*R+1;k++){ const a=steps[k-1], b=a.slice(), o=2**(k-1); for(let j=0;j<M;j++) for(let i=0;i+2*o<=M;i++){ const v=a[j*M+i+o]; if(v>b[j*M+i]) b[j*M+i]=v; } steps.push(b); }
    out.fill(-1);
    for(let dy=-R;dy<=R;dy++){
      const half=Math.floor(Math.sqrt((r/m)**2-dy*dy)), k=Math.floor(Math.log2(2*half+1)), a=steps[k], end=2*half+1-2**k;
      for(let j=0;j<256;j++){ let p=(j+R+dy)*M+R-half; for(let i=0;i<256;i++,p++){ const v=a[p]>a[p+end]?a[p]:a[p+end]; if(v>out[j*256+i]) out[j*256+i]=v; } }
    }
    return out;
  };
  const deg=highest(patch,new Float32Array(65536)), gap=new Uint8Array(65536);
  if(holes.includes(1)) gap.set(highest(holes,new Int8Array(65536)));
  for(let i=0;i<65536;i++) if(deg[i]<0) deg[i]=NaN;
  return {deg,gap};
}
// Slope area of SLABS. msa: 85th percentile of the slope (MSA40, control radius 40 m). sectors: cells over 25° per aspect
// N..NW, 8 numbers per point. The paper's area follows terrain folds; here a square of the area of a 40 m circle (70 m side)
export function slopeAreaTile(heights,z,X,Y){
  const P=Math.round(35/mpp(z,Y)), {s,a,N}=slopeGrid(heights,z,X,Y,P), w=2*P+1; // P 0 = the pixel's own slope (coarse tiles far away)
  const msa=new Float32Array(65536), gap=new Uint8Array(65536), sectors=new Uint8Array(65536*8), hist=new Int32Array(361), sect=new Int32Array(8);
  let known;
  const count=(o,n)=>{ const v=s[o]; if(v!==v) return; known+=n; hist[Math.floor(v*4)]+=n; if(v>25) sect[a[o]]+=n; };
  for(let j=0;j<256;j++){
    hist.fill(0); sect.fill(0); known=0;
    for(let jj=0;jj<w;jj++) for(let ii=0;ii<w;ii++) count((j+jj)*N+ii,1);
    for(let i=0;i<256;i++){
      if(i) for(let jj=0;jj<w;jj++){ const o=(j+jj)*N+i; count(o-1,-1); count(o+w-1,1); }
      const q=j*256+i;
      if(known<w*w) gap[q]=1;
      sectors.set(sect,q*8);
      if(!known){ msa[q]=NaN; continue; }
      const k=Math.ceil(.85*known); let c=0, b=0; while(c+hist[b]<k){ c+=hist[b]; b++; }
      msa[q]=(b+(k-c-.5)/hist[b])/4; // inside the 0.25° bin
    }
  }
  return {msa,sectors,gap};
}
// slope (s, degrees, NaN without data) and aspect sector (a, 0 = N .. 7 = NW) of a tile and P pixels around it
function slopeGrid(heights,z,X,Y,P){
  const m=mpp(z,Y), N=256+2*P;
  const nb=[]; for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) nb.push(heights(z,X+i,Y+j));
  const hAt=(gx,gy)=>{ const d=nb[((gy>>8)-Y+1)*3+(gx>>8)-X+1]; return d?d[(gy&255)*256+(gx&255)]:NaN; };
  const s=new Float32Array(N*N), a=new Uint8Array(N*N), x0=X*256-P, y0=Y*256-P;
  for(let j=0;j<N;j++) for(let i=0;i<N;i++){
    const gx=x0+i, gy=y0+j;
    const dx=(hAt(gx+1,gy)-hAt(gx-1,gy))/(2*m), dy=(hAt(gx,gy+1)-hAt(gx,gy-1))/(2*m); // y grows to the south
    s[j*N+i]=Math.atan(Math.hypot(dx,dy))*57.29578;
    a[j*N+i]=Math.round(Math.atan2(-dx,dy)*4/Math.PI+8)%8;
  }
  return {s,a,N};
}
const tileLat=(z,y)=>Math.atan(Math.sinh(Math.PI*(1-2*y/2**z)))*180/Math.PI;
