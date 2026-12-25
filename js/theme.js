// The look of the panorama in one place: layer colours, relief, line widths, labels.
// Colours are [r,g,b], widths and distances CSS pixels. The layer colours also feed the legend (applyTheme),
// so picture and legend cannot differ. Buttons, cards and spacing are CSS variables at the top of style.css.
export const mix=(a,b,t)=>a.map((v,i)=>v*(1-t)+b[i]*t);

export const LAYERS={
  slopes:[[242,212,61],[242,140,40],[224,52,43],[142,59,181]], // 30-35, 35-40, 40-45, over 45°
  slabs:[[77,170,87],[242,140,40],[224,52,43]],                // up to 2.5x, 6.7x, above
};
// Munter: risk 0..3 (0-1 günstig, 1-2 grenzwertig, 2-3 ungünstig) as a continuous ramp
export const RAMP=[[0,[34,130,70]],[.9,[150,196,70]],[1.25,[245,190,45]],[1.75,[240,120,35]],[2.2,[220,45,40]],[3,[125,18,38]]];
export function rampRGB(x){
  x=Math.max(0,Math.min(3,x));
  for(let i=1;i<RAMP.length;i++) if(x<=RAMP[i][0]){ const [a,ca]=RAMP[i-1], [b,cb]=RAMP[i]; return mix(ca,cb,(x-a)/(b-a)); }
  return RAMP[RAMP.length-1][1];
}

// grey levels of the relief; 'far' is what distant terrain fades to, by at most 'haze'. A slope gets the full light
// from 'full' on. Layer colours: legend colour in full light, down to colourShade of it on shaded slopes.
export const RELIEF={lit:252,shade:158,far:240,haze:.45,full:.96,colourShade:.64};
// ridge lines, by how much farther the terrain behind is (ratio) and how deep the hidden dip is (dip, image pixels)
export const RIDGES=[
  {width:1.7,colour:'#0B0B0B'},                      // skyline
  {width:1.2,colour:'#2B2B2B',ratio:1.6,dip:1.5},    // big jump in distance
  {width:.8,colour:'#6E6E6E',ratio:1.18,dip:.9},
  {width:.6,colour:'#A8A8A8',ratio:1.05,dip:.5},     // minor edge
];
export const RIDGE_MIN_JUMP=40; // metres; smaller steps in the terrain get no line
export const CONTOURS={
  lines:[{width:.9,colour:'rgba(50,50,50,.6)'},{width:.6,colour:'rgba(60,60,60,.42)'},{width:.5,colour:'rgba(60,60,60,.22)'}], // 500 m, 100 m, 100 m beyond 8 km
  label:'#3A3A3A',labelMinor:'#6A6A6A',halo:'rgba(255,255,255,.85)'};
// missing elevation data: dark diagonal stripes, unlike the plain grey relief and every layer colour
export const NO_DATA={stripe:[70,70,70],ground:[255,255,255],period:10,width:3}; // image pixels
export const LABELS={
  angle:45,height:21,gap:3,pad:8,      // tilted pill
  name:'500 14px system-ui,-apple-system,sans-serif',elevation:'400 11px system-ui,-apple-system,sans-serif',
  ink:'#161616',pill:'rgba(255,255,255,.78)',line:'#3C3C3C',lineWidth:.8,
  base:.4,minBase:190,clear:18,        // common start height: share of the screen, lowest value, distance to the highest summit
};
export const SKYLINE_AT=.52;           // after a new calculation the highest skyline sits here (share of the screen)

const css=c=>`rgb(${c.map(Math.round).join(' ')})`;
export function applyTheme(root){
  LAYERS.slopes.forEach((c,i)=>root.style.setProperty('--c'+[30,35,40,45][i],css(c)));
  LAYERS.slabs.forEach((c,i)=>root.style.setProperty('--s'+(i+1),css(c)));
  root.style.setProperty('--ramp',`linear-gradient(to right,${RAMP.map(([x,c])=>`${css(c)} ${(x/3*100).toFixed(1)}%`).join(',')})`);
}
