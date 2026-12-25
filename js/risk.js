// Avalanche risk after Munter (günstig / ungünstig) and SLABS. Pure calculation: no access to the page, the network
// or stored data. The caller passes the bulletin and the slopes around a point; heights come in through a lookup
// heights(z,x,y) -> Float32Array of 256 x 256 metres, or undefined for a missing tile.

// ---- bulletin: levels, bounds, core zone ----
export const NAMES=['N','NE','E','SE','S','SW','W','NW']; // bulletin codes
export const aspectName=a=>NAMES[Math.round(a/45)%8];
const TREELINE={lower:1600,upper:1900}; // assumption, chosen to include more terrain
export const LEVELS={low:[1,'gering'],moderate:[2,'mäßig'],considerable:[3,'erheblich'],high:[4,'groß'],very_high:[5,'sehr groß']};
export function bound(v,kind){ return v===undefined?null:v==='treeline'?TREELINE[kind]:+v; }
export const ratings=b=>(b.dangerRatings||[]).filter(r=>LEVELS[r.mainValue]);
const TAU=100, MIN_CRIT=1400, sig=x=>1/(1+Math.exp(-x));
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
// 0 = outside, 1 = inside the Kernzone; no problem named: everything above 1400 m counts as inside
function coreMembership(ps,h,aspect){
  if(!ps.length) return sig((h-MIN_CRIT)/TAU);
  let m=0;
  for(const p of ps){
    if(p.aspects?.length&&!p.aspects.includes(aspect)) continue;
    const lo=Math.max(bound(p.elevation?.lowerBound,'lower')??-Infinity,MIN_CRIT), hi=bound(p.elevation?.upperBound,'upper');
    m=Math.max(m,sig((h-lo)/TAU)*(hi===null?1:sig((hi-h)/TAU)));
  }
  return m;
}

// ---- günstig / ungünstig, area-wide (after Skitourenguru wiki a0004, a0023, a0055; not for routes) ----
// 1. Danger level at the point: the bulletin's level for this elevation, one lower outside the Kernzone
//    (critical aspects and elevations of the bulletin). Elevation bounds fade in over about ±200 m
//    (logistic, tau 100 m); no Kernzone below 1400 m. Gliding snow counts only if it is the only problem.
// 2. Steepest slope in the area that matters at that level (GRM): 20 m around the point at levels 1-2,
//    the whole slope (70 m) at 3, slope and runout (100 m) at 4-5.
// 3. Munter limits, 5° per level: level 1 <45°, 2 <40°, 3 <35°, 4 <30°, i.e. limit = 50° - 5° x level.
//    ungünstig at or above the limit, grenzwertig within 5° below it, günstig below; nothing under 30°.
const SEARCH_R={1:20,2:20,3:70,4:100,5:100};
// limits: experienced = Munter (50° - 5° x level); beginner = SLF beginner method, 5° stricter (a0004)
export const limitMunter=(level,beginner)=>50-5*level-(beginner?5:0);
// maxSlope(r): steepest slope within r metres of the point
export function munter({bulletin,h,aspect,beginner=false,maxSlope}){
  const level=levelAt(bulletin,h);
  if(!level) return null; // no level given: the page shows all steep slopes
  const m=coreMembership(coreProblems(bulletin),h,aspectName(aspect)), L=Math.max(1,level-(1-m));
  const r=SEARCH_R[Math.ceil(L-1e-9)], msa=maxSlope(r), limit=limitMunter(L,beginner);
  // risk: 1 where grenzwertig starts (5° below the Munter limit), 2 at the limit, 3 at 5° above it
  const risk=Math.max(0,Math.min(3,(msa-(limit-10))/5));
  const cut=Math.min(30,limit); // below 30° nothing, unless the limit itself is lower (beginner, level 4)
  const cls=msa<cut?0:risk>=2?3:risk>=1?2:1;
  return {cls,risk,L,m,r,msa,limit,cut,beginner};
}

// ---- SLABS (Degraeuwe, Schmudlach, Winkler, Köhler 2024, Cold Regions Sci. Technol. 221, 104169, CC BY 4.0) ----
// logit(p) = b0 + s1(MSA40) + b1*DL + s2(DCE) + b2*AOF. b1 = ln 4.3 and b2 = ln 3.4 from Table 1; the smoothers s1, s2
// are not published as numbers: nodes from Table 1 (5° / 500 m steps) and Fig. 2, monotone cubic in between,
// held at the maximum above 45° / 960 m (paper: 46° / 960 m; Table 1 gives a risk ratio of 1.0 from 45° to 50°). Shown as risk ratio to the average risk (RR); limits from
// Fig. 3: elevated from RR 2.52, high from RR 6.73. The offset K is set so that DL 1, inside the critical aspects,
// deep inside the critical elevation turns elevated at MSA40 = 40° (Fig. 3); with it all eight panels of Fig. 3
// come out within ~1° and ~30 m.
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
export const RR_DL=4.3, RR_AOF=3.4; // Table 1: per danger level (continuous), inside the critical aspects
export const s1=pchip([0,10,15,20,25,30,35,40,45],[-12.05,-12.05,-11.85,-11.10,-10.03,-8.84,-7.25,-6.09,-5.75]);
export const s2=pchip([-1000,-750,-500,-250,0,250,500,750,960],[-12.1,-11.05,-10.22,-9.33,-8.55,-7.95,-7.56,-7.47,-7.46]); // below -1000 m held (no data)
const SL_B1=Math.log(RR_DL), SL_B2=Math.log(RR_AOF), SL_K=Math.log(2.52)-(s1(40)+s2(960)+SL_B1+SL_B2);
const SL_LO=Math.log(2.52), SL_STEP=Math.log(6.73/2.52);
// level 1 without a core zone: the paper's risk-based default (W over N to SE, above 2000 m)
const SL_L1={aspects:['W','NW','N','NE','E','SE'],elevation:{lowerBound:'2000'}};
// msa40(): slope of the area around the point, see msa40Tile
export function slabs({bulletin,h,aspect,msa40}){
  const dl=levelAt(bulletin,h);
  if(!dl) return null; // no level given: all steep slopes
  let ps=coreProblems(bulletin); if(!ps.length&&dl===1) ps=[SL_L1];
  const a=aspectName(aspect);
  // core zone per problem: depth inside the critical elevation (DCE) and critical aspect (AOF, here the point's own
  // aspect instead of the share of aspects in the slope area); several problems: the most critical one
  let best=-Infinity, dce=960, aof=1;
  if(!ps.length) best=s2(960)+SL_B2; // a level but no core zone: everything counts as inside
  for(const p of ps){
    const plo=bound(p.elevation?.lowerBound,'lower'), phi=bound(p.elevation?.upperBound,'upper');
    const e=Math.min(plo===null?Infinity:h-plo, phi===null?Infinity:phi-h), f=!p.aspects?.length||p.aspects.includes(a)?1:0;
    const v=s2(Math.min(e,960))+SL_B2*f;
    if(v>best){ best=v; dce=e; aof=f; }
  }
  const msa=msa40(), rr=Math.exp(SL_K+s1(msa)+SL_B1*dl+best), risk=1+(Math.log(rr)-SL_LO)/SL_STEP;
  // 0..3 on a log scale: 1 = elevated (RR 2.52), 2 = high (RR 6.73); white below 0 (RR < 0.94, below average)
  return {slabs:true,cls:risk<0?0:risk<1?1:risk<2?2:3,risk:Math.min(3,risk),rr,dl,msa,dce,aof};
}

// ---- slope around a point, for a whole terrain tile ----
// MSA40: 85th percentile of the slope in the relevant slope area (control radius 40 m). The paper's area follows
// terrain folds; here a square of the same area as a 40 m circle (70 m side)
export const msa40Tile=(heights,z,X,Y)=>pctSlopeTile(heights,z,X,Y,35,.85);
function pctSlopeTile(heights,z,X,Y,half,q){
  const {s,N,P}=slopeGrid(heights,z,X,Y,half), w=2*P+1, k=Math.ceil(q*w*w), out=new Float32Array(65536), hist=new Int32Array(91);
  const bin=v=>Math.min(90,Math.floor(v));
  for(let j=0;j<256;j++){
    hist.fill(0);
    for(let jj=0;jj<w;jj++) for(let ii=0;ii<w;ii++) hist[bin(s[(j+jj)*N+ii])]++;
    for(let i=0;i<256;i++){
      if(i){ for(let jj=0;jj<w;jj++){ const o=(j+jj)*N+i; hist[bin(s[o-1])]--; hist[bin(s[o+w-1])]++; } }
      let c=0, b=0; while(c+hist[b]<k){ c+=hist[b]; b++; }
      out[j*256+i]=b+(k-c-.5)/hist[b]; // inside the 1° bin
    }
  }
  return out;
}
// slope grid of a tile with a border of P pixels (half-width in metres) from the neighbour tiles
function slopeGrid(heights,z,X,Y,r){
  const mpp=40075016*Math.cos(tileLat(z,Y+.5)*Math.PI/180)/(256*2**z), P=Math.round(r/mpp), N=256+2*P; // 0 = the pixel's own slope (coarse tiles far away)
  const nb=[]; for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) nb.push(heights(z,X+i,Y+j));
  const hAt=(gx,gy)=>{ const d=nb[((gy>>8)-Y+1)*3+(gx>>8)-X+1]; return d?d[(gy&255)*256+(gx&255)]:NaN; };
  const s=new Float32Array(N*N), x0=X*256-P, y0=Y*256-P;
  for(let j=0;j<N;j++) for(let i=0;i<N;i++){
    const gx=x0+i, gy=y0+j;
    const dx=(hAt(gx+1,gy)-hAt(gx-1,gy))/(2*mpp), dy=(hAt(gx,gy+1)-hAt(gx,gy-1))/(2*mpp);
    const v=Math.atan(Math.hypot(dx,dy))*57.29578; s[j*N+i]=v===v?v:0; // missing neighbour tile: ignored
  }
  return {s,N,P};
}
const tileLat=(z,y)=>Math.atan(Math.sinh(Math.PI*(1-2*y/2**z)))*180/Math.PI;
// steepest slope within r metres, per tile and radius (square window, a little larger than the circle)
export function maxSlopeTile(heights,z,X,Y,r){
  const {s,N,P}=slopeGrid(heights,z,X,Y,r), w=2*P+1, tmp=new Float32Array(N*256), out=new Float32Array(65536);
  for(let j=0;j<N;j++) for(let i=0;i<256;i++){ let mx=0; const o=j*N+i; for(let k=0;k<w;k++){ const v=s[o+k]; if(v>mx) mx=v; } tmp[j*256+i]=mx; }
  for(let j=0;j<256;j++) for(let i=0;i<256;i++){ let mx=0; for(let k=0;k<w;k++){ const v=tmp[(j+k)*256+i]; if(v>mx) mx=v; } out[j*256+i]=mx; }
  return out;
}
