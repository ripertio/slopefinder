// GPX files: reads tracks (or planned routes) as lines [[lat,lon],...]. Pure calculation, imports nothing.
const MIN_STEP=5; // metres; closer points add nothing to the picture
export const metres=([la1,lo1],[la2,lo2])=>Math.hypot((la2-la1)*111320,(lo2-lo1)*111320*Math.cos((la1+la2)/2*Math.PI/180));
export const trackLength=lines=>lines.reduce((sum,line)=>line.reduce((s,p,i)=>i?s+metres(line[i-1],p):s,sum),0);
// one line per track segment; routes only if the file has no track. Throws if there is nothing to draw
export function parseGpx(text){
  const found={trkpt:[],rtept:[]};
  let line=null;
  for(const [,tag,attributes] of text.replace(/<!--[\s\S]*?-->/g,'').matchAll(/<(?:[\w-]+:)?(trkseg|rte|trkpt|rtept)\b([^>]*)>/g)){
    if(tag==='trkseg'||tag==='rte'){ found[tag==='rte'?'rtept':'trkpt'].push(line=[]); continue; }
    const value=name=>parseFloat(attributes.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)`))?.[1]);
    const la=value('lat'), lo=value('lon');
    if(line&&Math.abs(la)<=85&&Math.abs(lo)<=180) line.push([+la.toFixed(5),+lo.toFixed(5)]);
  }
  const usable=lines=>lines.map(l=>l.filter((p,i)=>{ if(i&&i<l.length-1&&metres(l.kept,p)<MIN_STEP) return false; l.kept=p; return true; })).filter(l=>l.length>1);
  const tracks=usable(found.trkpt), lines=tracks.length?tracks:usable(found.rtept);
  if(!lines.length) throw new Error('Keine Trackpunkte in dieser Datei');
  return lines;
}
// the same line with a point at least every step metres, so it can follow the terrain
export function dense(line,step){
  const out=[line[0]];
  for(let i=1;i<line.length;i++){
    const [a,b]=[line[i-1],line[i]], n=Math.max(1,Math.ceil(metres(a,b)/step-1e-6));
    for(let k=1;k<=n;k++) out.push([a[0]+(b[0]-a[0])*k/n,a[1]+(b[1]-a[1])*k/n]);
  }
  return out;
}
