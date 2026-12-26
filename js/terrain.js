// Terrain: elevation tiles (own LiDAR tiles in tiles/, AWS Terrain Tiles elsewhere), heights, slope and aspect.
// Loaded tiles stay in this module; everyone else asks by position.
import {fmt} from './util.js';
import {foldArea,foldTile,slopeAreaTile,steepestInSlope,steepestTile,wholeSlopeTile} from './risk.js';

const TILE='https://s3.amazonaws.com/elevation-tiles-prod/terrarium/';
const LOCAL='tiles/'; // built by scripts/build_tiles.py; manifest lists the tiles and their source resolution
export const MAXD=25000; // how far the panorama looks, in metres
let local={tiles:{},zooms:[]};
const tiles=new Map(); // '<z>/<x>/<y>' -> loading, ':d' -> heights
const grids=new Map(); // '<z>/<x>/<y>' -> {'s<r>', 'slope', 'area' and 'fold': slope grids for js/risk.js}

// finest tiles as far out as they still add detail: slopes are measured over 2 tile pixels
// (z14 13 m, z13 26 m, z12 52 m), a screen pixel is 1/8° (9 m at 4 km, 22 m at 10 km, 44 m at 20 km)
export const zoomFor=d=>d<4000&&local.zooms.includes(14)?14:d<10000?13:d<20000?12:11;
export async function loadManifest(){
  try{ const r=await fetch(LOCAL+'manifest.json'); if(r.ok) local=await r.json(); }
  catch(e){ console.warn('no local tiles',e); }
}
// what the elevation at a point comes from, for the tap info
export function sourceNote(lat,lon,z){
  const [x,y]=tileXY(lat,lon,z), t=local.tiles[`${z}/${Math.floor(x)}/${Math.floor(y)}`];
  return t?`Gelände ${fmt(t.res_m)} m LiDAR`:'Gelände grob (Terrain Tiles)';
}
export function tileXY(lat,lon,z){
  const n=2**z, r=lat*Math.PI/180;
  return [(lon+180)/360*n, (1-Math.asinh(Math.tan(r))/Math.PI)/2*n];
}
// Version of the own tiles: the time of their build. In the URL it keeps tiles of an older build, which the browser or the
// service worker still have, from passing as the current ones.
export const tileVersion=()=>local.generated||'';
const ownPath=key=>`${LOCAL}${key}.png${tileVersion()?'?v='+encodeURIComponent(tileVersion()):''}`;
const tileUrl=key=>key in local.tiles?ownPath(key):`${TILE}${key}.png`;
// Decode a PNG without a canvas. Browsers with fingerprinting protection (Firefox strict mode, private windows,
// Brave, Safari) add noise to canvas pixel reads; in terrarium encoding 1 step of red is 256 m, so every slope
// would come out extreme. Handles 8-bit RGB/RGBA, not interlaced (our tiles and AWS); null for anything else.
async function decodePNG(buf){
  const b=new Uint8Array(buf), dv=new DataView(buf);
  if(dv.getUint32(0)!==0x89504E47) return null;
  let off=8, w, h, depth, type, interlace; const idat=[];
  while(off+8<=b.length){
    const len=dv.getUint32(off), name=String.fromCharCode(...b.subarray(off+4,off+8));
    if(name==='IHDR'){ w=dv.getUint32(off+8); h=dv.getUint32(off+12); depth=b[off+16]; type=b[off+17]; interlace=b[off+20]; }
    else if(name==='IDAT') idat.push(b.subarray(off+8,off+8+len));
    else if(name==='IEND') break;
    off+=12+len;
  }
  if(depth!==8||interlace!==0||(type!==2&&type!==6)) return null;
  const bpp=type===2?3:4, stride=w*bpp;
  const raw=new Uint8Array(await new Response(new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
  if(raw.length<h*(stride+1)) return null;
  const px=new Uint8Array(h*stride);
  for(let y=0;y<h;y++){
    const f=raw[y*(stride+1)], src=y*(stride+1)+1, row=y*stride, up=row-stride;
    for(let i=0;i<stride;i++){
      const a=i>=bpp?px[row+i-bpp]:0, u=y?px[up+i]:0, c=i>=bpp&&y?px[up+i-bpp]:0;
      let v=raw[src+i];
      if(f===1) v+=a; else if(f===2) v+=u; else if(f===3) v+=(a+u)>>1;
      else if(f===4){ const p=a+u-c, pa=Math.abs(p-a), pb=Math.abs(p-u), pc=Math.abs(p-c); v+=pa<=pb&&pa<=pc?a:pb<=pc?u:c; }
      px[row+i]=v&255;
    }
  }
  return {w,h,bpp,px};
}
export function loadTile(z,x,y){
  const key=`${z}/${x}/${y}`;
  if(!tiles.has(key)) tiles.set(key,(async()=>{
    const res=await fetch(tileUrl(key));
    if(!res.ok) throw new Error('Kachel '+key+': '+res.status);
    const buf=await res.arrayBuffer(), h=new Float32Array(65536);
    const img=typeof DecompressionStream==='function'?await decodePNG(buf):null;
    if(img&&img.w===256&&img.h===256){
      const p=img.px, n=img.bpp;
      for(let i=0;i<65536;i++) h[i]=p[n*i]*256+p[n*i+1]+p[n*i+2]/256-32768;
    }else{ // old browser or unexpected PNG: canvas (exact in normal browsers)
      const bmp=await createImageBitmap(new Blob([buf]),{colorSpaceConversion:'none',premultiplyAlpha:'none'});
      const cv=new OffscreenCanvas(256,256), g=cv.getContext('2d',{willReadFrequently:true});
      g.drawImage(bmp,0,0);
      const p=g.getImageData(0,0,256,256).data;
      for(let i=0;i<65536;i++) h[i]=p[4*i]*256+p[4*i+1]+p[4*i+2]/256-32768;
    }
    tiles.set(key+':d',h); lastTile=[];
    // slope grids reach into the neighbour tiles: calculate those around the new tile again
    for(let i=-1;i<=1;i++) for(let j=-1;j<=1;j++) grids.delete(`${z}/${x+i}/${y+j}`);
  })().catch(e=>{ tiles.delete(key); throw e; })); // allow a retry, e.g. back online
  return tiles.get(key);
}
// The panorama asks for millions of heights, nearly always in the same tile as before: the last tile per zoom is remembered,
// so the key is only built when the tile changes. d is undefined for a missing tile. Emptied when tiles are loaded or removed.
let lastTile=[]; // zoom -> {x,y,d}
function pixel(z,px,py){
  const x=px>>8, y=py>>8; let t=lastTile[z];
  if(!t||t.x!==x||t.y!==y) t=lastTile[z]={x,y,d:tiles.get(`${z}/${x}/${y}:d`)};
  return t.d?t.d[(py&255)*256+(px&255)]:NaN;
}
export function elev(lat,lon,z){
  const [tx,ty]=tileXY(lat,lon,z), x=tx*256-.5, y=ty*256-.5, i=Math.floor(x), j=Math.floor(y), fx=x-i, fy=y-j;
  return (pixel(z,i,j)*(1-fx)+pixel(z,i+1,j)*fx)*(1-fy)+(pixel(z,i,j+1)*(1-fx)+pixel(z,i+1,j+1)*fx)*fy;
}
export function move(lat,lon,az,d){
  const a=az*Math.PI/180;
  return [lat+d*Math.cos(a)/111320, lon+d*Math.sin(a)/(111320*Math.cos(lat*Math.PI/180))];
}
// slope in degrees and aspect = compass direction the slope faces
export function terrain(lat,lon,z){
  const s=40075016*Math.cos(lat*Math.PI/180)/(256*2**z);
  const e=(la,lo)=>elev(la,lo,z);
  const dx=(e(...move(lat,lon,90,s))-e(...move(lat,lon,270,s)))/(2*s);
  const dy=(e(...move(lat,lon,0,s))-e(...move(lat,lon,180,s)))/(2*s);
  return {slope:Math.atan(Math.hypot(dx,dy))*180/Math.PI, aspect:(Math.atan2(-dx,-dy)*180/Math.PI+360)%360};
}
// finest zoom from z down that has data here (offline, finer tiles can be missing)
export function elevBest(lat,lon,z){
  for(;z>=11;z--){ const h=elev(lat,lon,z); if(Number.isFinite(h)) return {h,z}; }
  return {h:NaN,z:-1};
}

let failed=[]; // tiles of the last area that could not be loaded
async function loadAll(keys,onTile){ // -> how many are missing
  const left=failed=[];
  await Promise.all(keys.map(async k=>{
    try{ await loadTile(...k.split('/').map(Number)); }catch(e){ left.push(k); }
    onTile?.();
  }));
  return left.length;
}
export const retryTiles=()=>loadAll(failed);
export async function loadArea(lat,lon,onProgress){
  const need=new Set();
  for(let az=0;az<360;az+=1) for(let d=0;d<=MAXD+200;d+=150){
    const [la,lo]=move(lat,lon,az,d);
    for(const z of [zoomFor(d),zoomFor(Math.max(0,d-150)),zoomFor(d+150)]){
      const [x,y]=tileXY(la,lo,z);
      for(const ox of [-.02,.02]) for(const oy of [-.02,.02]) need.add(`${z}/${Math.floor(x+ox)}/${Math.floor(y+oy)}`);
    }
  }
  let done=0;
  return loadAll([...need],()=>onProgress(++done,need.size)); // offline outside a saved area: render what is there, but say so
}
export const clearTiles=()=>{ tiles.clear(); grids.clear(); lastTile=[]; };
// own tiles, for the offline fields
export const hasOwnTile=key=>key in local.tiles;
export const hasOwnZoom=z=>local.zooms.includes(z);
export const ownTileUrl=key=>new URL(ownPath(key),location.href).href;

// ---- slope grids for js/risk.js, calculated once per tile ----
const heights=(z,x,y)=>tiles.get(`${z}/${x}/${y}:d`);
function gridAt(la,lo,z,kind,tile){ // -> [grid of the tile, index of the point in it]
  const [tx,ty]=tileXY(la,lo,z), X=Math.floor(tx), Y=Math.floor(ty), key=`${z}/${X}/${Y}`;
  if(!grids.has(key)) grids.set(key,{});
  const g=grids.get(key)[kind]??=tile(X,Y);
  return [g,Math.min(255,Math.floor((ty-Y)*256))*256+Math.min(255,Math.floor((tx-X)*256))];
}
// At the edge of the fine tiles a part of the search area can be missing: coarser tiles complete it, and the
// higher of the two values counts. gap stays true only if no zoom covers the area.
// results that are calculated only for the pixels that are asked for: grid(heights,z,X,Y) once per tile, at(grid,x,y) per pixel
function perPixel(la,lo,z,kind,grid,at){
  const [g,i]=gridAt(la,lo,z,kind,(X,Y)=>({grid:grid(heights,z,X,Y),done:new Map()}));
  let r=g.done.get(i); if(!r) g.done.set(i,r=at(g.grid,i&255,i>>8));
  return r;
}
// steepest place within r metres (GRM, SnowCard); whole: in the whole slope, up to the next ridge
export function steepestAt(la,lo,z,r,whole=false){
  let deg, gap;
  if(whole) ({deg,gap}=perPixel(la,lo,z,'slope',wholeSlopeTile,steepestInSlope));
  else{ const [g,i]=gridAt(la,lo,z,'s'+r,(X,Y)=>steepestTile(heights,z,X,Y,r)); deg=g.deg[i]; gap=!!g.gap[i]; }
  if(!gap) return {deg,gap};
  const c=z>11?steepestAt(la,lo,z-1,r,whole):null;
  return {deg:c?higher(deg,c.deg):deg,gap:!c||c.gap};
}
const higher=(a,b)=>a!==a?b:b!==b?a:Math.max(a,b); // NaN = unknown
const FOLD_ZOOM=14; // terrain folds are measured over 20 m: only the finest tiles show them
// slope area around the point (SLABS)
export function slopeAreaAt(la,lo,z){
  let area;
  if(z>=FOLD_ZOOM) area=perPixel(la,lo,z,'fold',foldTile,foldArea); // up to the next terrain fold
  else{
    const [g,i]=gridAt(la,lo,z,'area',(X,Y)=>slopeAreaTile(heights,z,X,Y));
    area={msa:g.msa[i],sectors:g.sectors.subarray(i*8,i*8+8),gap:!!g.gap[i]};
  }
  const c=area.gap&&z>11?slopeAreaAt(la,lo,z-1):null;
  return c&&!c.gap?{...c,msa:higher(area.msa,c.msa)}:area;
}
