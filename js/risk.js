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
// The bulletin gives a lower level for this elevation than elsewhere (common in Tyrol and Bavaria): that is already the
// reduction for being outside the core zone, so the methods must not reduce again
const levelLowered=(b,h)=>levelAt(b,h)<Math.max(...ratings(b).map(r=>LEVELS[r.mainValue][0]));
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
// do the elevations of a problem and of a danger level have a part in common?
function overlap(p,r){
  const lo=x=>bound(x.elevation?.lowerBound,'lower')??-Infinity, hi=x=>bound(x.elevation?.upperBound,'upper')??Infinity;
  return Math.max(lo(p),lo(r))<Math.min(hi(p),hi(r));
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
// Outside the core zone one level lower, unless the bulletin itself gives a lower level there. Limits: the line for less experienced people in the SLF graphic (40/35/30°),
// continued to 25° at level 4; high risk from 5° above it.
// Search area: a circle. PAUSED (user, 26 Dec 2026): at level 3 the whole slope up to the next ridge instead of 70 m.
// To switch it on: WHOLE_SLOPE=3 and 150 instead of 70 in GRM_RADIUS and CARD_RADIUS (own limit, the sources give none)
const WHOLE_SLOPE=null, GRM_RADIUS=[0,20,20,70,100];
// steepest(r,whole): {deg,gap} of the steepest place (about 20 x 20 m) within r metres, see steepestTile; whole: only up to
// the next ridge, see steepestInSlope
export function grm({bulletin,h,aspect,steepest}){
  const given=levelAt(bulletin,h);
  if(!given) return null;
  if(given===STOP) return {stop:true,level:given};
  const critical=isCritical(bulletin,h,aspect), level=critical||levelLowered(bulletin,h)?given:Math.max(1,given-1), r=GRM_RADIUS[level], whole=level===WHOLE_SLOPE;
  const {deg,gap}=steepest(r,whole), limit=45-5*level;
  return checked({method:'grm',cls:deg>=limit+5?3:deg>=limit?2:1,level,given,critical,r,whole,deg,limit},gap);
}

// ---- SnowCard (DAV) ----
// Own implementation: start of yellow, orange and red in degrees, read from the two graphics at the middle of each level.
// null: not reached before the graphic ends at 42°. No level is subtracted, the two tables make the difference;
// where the bulletin itself gives a lower level, the critical table applies.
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
  const critical=isCritical(bulletin,h,aspect)||levelLowered(bulletin,h), r=CARD_RADIUS[level], whole=level===WHOLE_SLOPE, {deg,gap}=steepest(r,whole);
  const value=cardValue(CARD[critical?'critical':'other'][level],deg);
  // cls: 0 grey (under 27°), 1 green, 2 yellow, 3 orange, 4 red
  return checked({method:'snowcard',cls:deg>=CARD_MIN?1+Math.floor(value):0,value,level,critical,r,whole,deg},gap);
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
// area(): the slope area around the point, {msa, sectors, gap}, see foldArea and slopeAreaTile
export function slabs({bulletin,h,aspect,area}){
  const dl=levelAt(bulletin,h);
  if(!dl) return null;
  if(dl===STOP) return {stop:true,level:dl};
  let zone=coreZone(bulletin); if(!zone.length&&dl===1) zone=[LEVEL1];
  const {msa,sectors,gap}=area(), cells=sectors.reduce((a,b)=>a+b,0), own=NAMES.indexOf(aspectName(aspect));
  // AOF: share of the cells over 25° that face a critical aspect; no such cell: the aspect of the point
  const share=p=>!p.aspects?.length?1:cells?NAMES.reduce((sum,n,i)=>sum+(p.aspects.includes(n)?sectors[i]:0),0)/cells:+p.aspects.includes(NAMES[own]);
  // The danger level is valid in the core zone, DCE is the reduction outside (paper, 2.2). With a second level for the other
  // elevations the level of the core zone and the distance to it count, not the lower level and the distance.
  let best={v:0};
  const consider=(level,d,f)=>{ const v=RR_DL**(level-1)*elevationFactor(d)*RR_AOF**f; if(v>best.v) best={v,dl:level,dce:d,aof:f}; };
  if(!zone.length) consider(dl,Infinity,1); // a level but no core zone: everything counts as inside
  for(const p of zone){ // the most critical problem and level
    const f=share(p), d=depth(p,h);
    consider(dl,d,f);
    for(const r of ratings(bulletin)) if(overlap(p,r)) consider(Math.min(STOP-1,LEVELS[r.mainValue][0]),Math.min(d,depth(r,h)),f); // level 5 is not in the model
  }
  const rr=slopeFactor(msa)*best.v/AVERAGE, risk=1+Math.log(rr/ELEVATED)/Math.log(HIGH/ELEVATED);
  // risk on a log scale: 1 = elevated, 2 = high; below 0 (RR < 0.94) the risk is below average: lighter green
  return checked({method:'slabs',cls:risk>=2?3:risk>=1?2:1,below:risk<0,risk:Math.min(3,risk),rr,dl:best.dl,msa,dce:best.dce,aof:best.aof},gap);
}

// ---- slopes around a point, for a whole terrain tile ----
// gap: 1 where elevation data is missing in the area; the values then come from the known part (NaN if there is none)
const mpp=(z,Y)=>40075016*Math.cos(tileLat(z,Y+.5)*Math.PI/180)/(256*2**z); // metres per pixel
// mean slope of about 20 x 20 m around each cell of a tile and R cells around it; holes: 1 where part of the data is missing
function patchGrid(heights,z,X,Y,R,full){
  const m=mpp(z,Y), B=Math.max(0,Math.round((20/m-1)/2)); // reach and half patch in cells; 0 on coarse tiles
  const {s,N,h}=slopeGrid(heights,z,X,Y,R+B,full), M=256+2*R, w=2*B+1;
  // mean of the known cells of each patch; NaN if it has none
  const patch=new Float32Array(M*M), holes=new Uint8Array(M*M);
  for(let j=0;j<M;j++) for(let i=0;i<M;i++){
    let sum=0, n=0;
    for(let jj=0;jj<w;jj++) for(let ii=0;ii<w;ii++){ const v=s[(j+jj)*N+i+ii]; if(v===v){ sum+=v; n++; } }
    patch[j*M+i]=n?sum/n:-1; holes[j*M+i]=n<w*w?1:0;
  }
  return {patch,holes,M,m,B,N,h};
}
// steepest place of about 20 x 20 m within r metres
export function steepestTile(heights,z,X,Y,r){
  const R=Math.floor(r/mpp(z,Y)), {patch,holes,M,m}=patchGrid(heights,z,X,Y,R);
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
// Steepest place in the whole slope around a point: along RAYS directions up to 150 m, uphill and downhill. A ridge ends it: the
// ground rises by RIDGE metres or more and then falls again by as much; what lies behind the highest point does not count.
// Flat parts, small humps and the foot of the slope do not end it, nor does the opposite side of a gully (on the safe side).
const RAYS=48, RIDGE=5, SLOPE_REACH=150;
export function wholeSlopeTile(heights,z,X,Y){
  const R=Math.ceil(SLOPE_REACH/mpp(z,Y))+1;
  return {...patchGrid(heights,z,X,Y,R,true),R};
}
const RAY_DIRS=Array.from({length:RAYS},(_,k)=>[Math.sin(k*2*Math.PI/RAYS),Math.cos(k*2*Math.PI/RAYS)]);
export function steepestInSlope({patch,holes,h,M,N,B,R,m},px,py){
  const i0=px+R, j0=py+R, q0=j0*M+i0, h0=h[(j0+B)*N+i0+B], n=Math.floor(SLOPE_REACH/m);
  let deg=patch[q0], gap=holes[q0]===1;
  for(const [dx,dy] of RAY_DIRS){
    let low=h0, high=h0, best=-1, bestHigh=-1, open=false, openHigh=false, ridge=false; // ..High: up to the highest point
    for(let k=1;k<=n;k++){
      const i=Math.round(i0+dx*k), j=Math.round(j0+dy*k), q=j*M+i, v=h[(j+B)*N+i+B];
      if(v!==v){ open=true; break; }
      if(patch[q]>best) best=patch[q];
      if(holes[q]) open=true;
      if(v<low){ if(high-low<RIDGE||v<low-RIDGE) high=v; low=v; }
      if(v>=high){ high=v; bestHigh=best; openHigh=open; }
      else if(high-low>=RIDGE&&high-v>=RIDGE){ ridge=true; break; }
    }
    if(ridge){ best=bestHigh; open=openHigh; }
    if(best>deg) deg=best;
    gap||=open;
  }
  return {deg:deg<0?NaN:deg,gap};
}
// Slope area of SLABS. msa: 85th percentile of the slope (MSA40, control radius 40 m). sectors: cells over 25° per aspect
// N..NW, 8 numbers per point. The paper's area follows terrain folds; here a square of the area of a 40 m circle (70 m side).
// Used on coarse tiles; fine ones see foldArea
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
// ---- slope area of SLABS on fine tiles: base form, cut at terrain folds ----
// Own implementation after Appendix A.3 of the paper: an area that looks mostly uphill (two linked circle segments) and ends
// where the accumulated terrain folds reach a threshold. The paper does not give the threshold; FOLD_END and FOLD_MIN are
// derived from the three areas drawn in Fig. A.10 and A.11 (mean error of the slope's end about 20 m; best 78° with
// 10 m terrain data, 52° with 20 m data; 70° for
// both, user's choice: with 20 m data (Germany) slopes end later, which is on the strict side). Left out: forest, and the size on ridges and in gullies
// (depends on a plan curvature whose unit is not published).
const FOLD_START=20, FOLD_MIN=4, FOLD_END=70; // metres without counting, degrees that do not count, sum of degrees per 10 m
const AREA_RADIUS=40, REACH=320; // control radius of MSA40; longest base form in metres
// up/down: radius of the segments uphill and downhill in metres, angle: opening angle in degrees
export function slopeForm(deg){
  if(deg<5) return {up:AREA_RADIUS,down:AREA_RADIUS,angle:180}; // flat: circle
  const t=Math.min(1,(deg-5)/40), angle=120-90*t, ratio=.3-.2*t, a=angle*Math.PI/180, s=Math.sin(a/2), c=Math.cos(a/2);
  // radius so that the form has the area of the control circle, then larger on steep slopes (from 25°, 2.5 times at 55°)
  const area=(a-Math.sin(a))*(1+ratio*ratio)/2+(1+ratio)*(1+ratio)*s*c;
  const up=AREA_RADIUS*Math.sqrt(Math.PI/area)*(1+1.5*Math.min(1,Math.max(0,(deg-25)/30)));
  return {up,down:up*ratio,angle};
}
// length of the form in RAYS directions, clockwise from uphill, per full degree of slope
const forms=[];
function formReach(deg){
  const k=Math.min(90,Math.round(deg));
  return forms[k]??=Array.from({length:RAYS},(_,i)=>{
    const {up,down,angle}=slopeForm(k), half=angle/2*Math.PI/180, t=Math.min(i,RAYS-i)*2*Math.PI/RAYS; // left and right are the same
    if(t<=half) return up;
    if(t>=Math.PI-half) return down;
    // the straight side from the end of one segment to the end of the other
    const x1=up*Math.sin(half), y1=up*Math.cos(half), x2=down*Math.sin(half), y2=-down*Math.cos(half);
    return (x1*y2-y1*x2)/(Math.sin(t)*(y2-y1)-Math.cos(t)*(x2-x1));
  });
}
// slope, aspect and terrain fold (largest angle between 5 pairs of opposite slope normals on a circle of 10 m radius)
// of a tile and its surroundings
export function foldTile(heights,z,X,Y){
  const m=mpp(z,Y), P=Math.min(255,Math.ceil(REACH/m)+4), g=slopeGrid(heights,z,X,Y,P,true), {N,s,dir}=g;
  const nx=new Float32Array(N*N), ny=new Float32Array(N*N), nz=new Float32Array(N*N), fold=new Float32Array(N*N).fill(NaN);
  for(let i=0;i<N*N;i++){ const t=s[i]/57.29578, h=Math.sin(t); nx[i]=h*Math.sin(dir[i]); ny[i]=h*Math.cos(dir[i]); nz[i]=Math.cos(t); }
  const B=Math.ceil(10/m)+1, pairs=[0,1,2,3,4].map(k=>{
    const x=10/m*Math.sin(k*Math.PI/5), y=10/m*Math.cos(k*Math.PI/5), i=Math.floor(x), j=Math.floor(y), u=x-i, v=y-j;
    return {o:j*N+i,w:[(1-u)*(1-v),u*(1-v),(1-u)*v,u*v]};
  });
  // bilinear at the offset, and mirrored at the opposite one
  const near=(a,q,{o,w},d)=>a[q+d*o]*w[0]+a[q+d*(o+1)]*w[1]+a[q+d*(o+N)]*w[2]+a[q+d*(o+N+1)]*w[3];
  for(let j=B;j<N-B;j++) for(let i=B;i<N-B;i++){
    const q=j*N+i; let low=2;
    for(const p of pairs){
      const ax=near(nx,q,p,1), ay=near(ny,q,p,1), az=near(nz,q,p,1), bx=near(nx,q,p,-1), by=near(ny,q,p,-1), bz=near(nz,q,p,-1);
      const cos=(ax*bx+ay*by+az*bz)/Math.sqrt((ax*ax+ay*ay+az*az)*(bx*bx+by*by+bz*bz));
      if(!(cos>=low)) low=cos; // NaN stays: no data
      if(low!==low) break;
    }
    fold[q]=low===low?Math.acos(Math.max(-1,Math.min(1,low)))*57.29578:NaN;
  }
  return {...g,fold,P,m};
}
// distance in metres from cell q to the end of the slope in direction (dx,dy) in cells, at most max; visit(cell, metres) on the way
export function foldEnd({N,fold,m},i0,j0,dx,dy,max,visit){
  let sum=0;
  for(let r=m;r<=max;r+=m){
    const q=Math.round(j0+dy*r/m)*N+Math.round(i0+dx*r/m), f=fold[q];
    if(visit?.(q,r)===false) return r;
    if(r>=FOLD_START&&f>FOLD_MIN) sum+=(f-FOLD_MIN)*m/10;
    if(sum>=FOLD_END) return r;
  }
  return max;
}
const areaHist=new Float64Array(361);
// slope area around pixel (px,py) of the tile: msa, sectors and gap as in slopeAreaTile, sectors as shares of 255
export function foldArea(grid,px,py){
  const {s,a,dir,N,P,m}=grid, i0=px+P, j0=py+P, q0=j0*N+i0, sect=new Float64Array(8), sectors=new Uint8Array(8);
  if(s[q0]!==s[q0]) return {msa:NaN,sectors,gap:true};
  areaHist.fill(0); let total=0, gap=false;
  const add=(q,w)=>{ const v=s[q]; total+=w; areaHist[Math.floor(v*4)]+=w; if(v>25) sect[a[q]]+=w; };
  add(q0,RAYS*m/8); // the cell itself; further out a sample stands for a ring sector, which grows with the distance
  const reach=formReach(s[q0]), up=dir[q0]+Math.PI;
  for(let k=0;k<RAYS;k++){
    const t=up+k*2*Math.PI/RAYS;
    foldEnd(grid,i0,j0,Math.sin(t),-Math.cos(t),reach[k],(q,r)=>{ if(s[q]!==s[q]||grid.fold[q]!==grid.fold[q]){ gap=true; return false; } add(q,r); });
  }
  let c=0, b=0; while(c+areaHist[b]<.85*total&&b<360) c+=areaHist[b++];
  const most=Math.max(...sect); if(most) for(let k=0;k<8;k++) sectors[k]=Math.round(sect[k]/most*255);
  return {msa:(b+(.85*total-c)/areaHist[b])/4,sectors,gap};
}
// slope (s, degrees, NaN without data) and aspect sector (a, 0 = N .. 7 = NW) of a tile and P pixels around it
// full: also the aspect in radians (dir) and the heights (h)
function slopeGrid(heights,z,X,Y,P,full){
  const m=mpp(z,Y), N=256+2*P;
  const nb=[]; for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) nb.push(heights(z,X+i,Y+j));
  const hAt=(gx,gy)=>{ const d=nb[((gy>>8)-Y+1)*3+(gx>>8)-X+1]; return d?d[(gy&255)*256+(gx&255)]:NaN; };
  const s=new Float32Array(N*N), a=new Uint8Array(N*N), dir=full?new Float32Array(N*N):null, h=full?new Float32Array(N*N):null, x0=X*256-P, y0=Y*256-P;
  for(let j=0;j<N;j++) for(let i=0;i<N;i++){
    const gx=x0+i, gy=y0+j;
    const dx=(hAt(gx+1,gy)-hAt(gx-1,gy))/(2*m), dy=(hAt(gx,gy+1)-hAt(gx,gy-1))/(2*m); // y grows to the south
    s[j*N+i]=Math.atan(Math.hypot(dx,dy))*57.29578;
    const t=Math.atan2(-dx,dy);
    a[j*N+i]=Math.round(t*4/Math.PI+8)%8; if(full){ dir[j*N+i]=t; h[j*N+i]=hAt(gx,gy); }
  }
  return {s,a,dir,h,N};
}
const tileLat=(z,y)=>Math.atan(Math.sinh(Math.PI*(1-2*y/2**z)))*180/Math.PI;
