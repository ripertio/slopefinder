// Small helpers shared by the page's modules: elements, numbers, status line, local storage, SVG templates.
export const $=id=>document.getElementById(id);
export const DE={N:'N',NE:'NO',E:'O',SE:'SO',S:'S',SW:'SW',W:'W',NW:'NW'};
export const fmt=(v,d=0)=>v.toLocaleString('de-DE',{maximumFractionDigits:d,minimumFractionDigits:d});
export function setStatus(t){ $('status').textContent=t; $('status').hidden=!t; }
export function el(tag,text,parent,cls){
  const e=document.createElement(tag); if(text) e.textContent=text; if(cls) e.className=cls; parent.append(e); return e;
}

// small local store for what the service worker must not cache blindly (bulletins, peak names)
export const load=k=>{ try{ return JSON.parse(localStorage.getItem(k)); }catch(e){ return null; } };
export const save=(k,v)=>{ try{ localStorage.setItem(k,JSON.stringify(v)); }catch(e){ console.warn('storage full',k,e); } };

// ---- SVG templates in icons/ui (aspect rose, elevation, compass) ----
const TPL={};
// load the templates once; the app only colours or moves parts of them (by id)
export const loadSymbols=()=>Promise.all(['aspect-rose','elevation','compass'].map(async n=>{
  const r=await fetch(`icons/ui/${n}.svg`); if(!r.ok) throw new Error(n+'.svg: '+r.status);
  TPL[n]=new DOMParser().parseFromString(await r.text(),'image/svg+xml').documentElement;
})).catch(e=>console.warn('symbols',e));
let uid=0;
export const hasSymbol=name=>name in TPL;
export function tpl(name,w,h){
  if(!TPL[name]){ // template missing (offline before first load): empty symbol, the text next to it still says it
    const e=document.createElementNS('http://www.w3.org/2000/svg','svg'); e.setAttribute('width',w); e.setAttribute('height',h);
    e.$=()=>document.createElementNS('http://www.w3.org/2000/svg','g'); return e;
  }
  const e=document.importNode(TPL[name],true); e.setAttribute('width',w); e.setAttribute('height',h); e.setAttribute('aria-hidden','true');
  // ids must be unique in the page (several roses at once): suffix them, and the url(#…) references
  const n=++uid;
  for(const x of e.querySelectorAll('[id]')) x.id+='-'+n;
  for(const x of e.querySelectorAll('[clip-path]')) x.setAttribute('clip-path',x.getAttribute('clip-path').replace(/#([\w-]+)/,'#$1-'+n));
  e.$=id=>e.querySelector(`#${id}-${n}`);
  return e;
}
