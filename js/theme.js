// The look of the panorama in one place: layer colours, relief, line widths, labels.
// Colours are [r,g,b], widths and distances CSS pixels. The layer colours also feed the legend (applyTheme),
// so picture and legend cannot differ. Buttons, cards and spacing are CSS variables at the top of style.css.

export const LAYERS={
  slopes:[[242,212,61],[242,140,40],[224,52,43],[142,59,181]], // 30-35, 35-40, 40-45, over 45°
  risk:[[77,170,87],[242,140,40],[224,52,43]],                 // GRM and SLABS: low, elevated, high
  below:[186,224,170],                                         // SLABS: below the average risk
  snowcard:[[77,170,87],[250,218,60],[242,140,40],[224,52,43]], // green, yellow, orange, red, smooth in between
  stop:[104,14,34],                                            // level 5: not calculated
};
export function cardRGB(value){ // 0 green .. 3 red
  const i=Math.min(2,Math.max(0,Math.floor(value))), t=value-i, [a,b]=LAYERS.snowcard.slice(i,i+2);
  return a.map((v,k)=>v+(b[k]-v)*t);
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
// GPX track, in the panorama and on the map: a blue that no layer uses, with a light edge
export const TRACK={colour:'#1464F0',width:3,edge:'rgba(255,255,255,.9)',edgeWidth:6};
export const SKYLINE_AT=.52;           // after a new calculation the highest skyline sits here (share of the screen)

const css=c=>`rgb(${c.map(Math.round).join(' ')})`;
export function applyTheme(root){
  LAYERS.slopes.forEach((c,i)=>root.style.setProperty('--c'+[30,35,40,45][i],css(c)));
  LAYERS.risk.forEach((c,i)=>root.style.setProperty('--r'+(i+1),css(c)));
  root.style.setProperty('--r0',css(LAYERS.below));
  root.style.setProperty('--stop',css(LAYERS.stop));
  root.style.setProperty('--card-scale',`linear-gradient(to right,${LAYERS.snowcard.map(css).join(',')})`);
}
