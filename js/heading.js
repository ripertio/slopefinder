// Compass heading of the phone from the orientation sensors. The angle calculation is pure; only listen() touches the page.
// Azimuths in degrees clockwise from north.
const RAD=Math.PI/180;
export const wrap360=a=>((a%360)+360)%360;
export const angleDiff=(a,b)=>wrap360(a-b+180)-180; // a-b the short way round, -180..180

// Azimuth of the back camera for the angles of a DeviceOrientationEvent (W3C: turns by alpha, beta, gamma around z, x', y'').
// Looking steeply down the camera has no direction: then the upper edge of the screen counts. screen: screen.orientation.angle
export function cameraAzimuth(alpha,beta,gamma,screen){
  const [sa,ca,sb,cb,sg,cg]=[alpha,beta,gamma].flatMap(v=>[Math.sin(v*RAD),Math.cos(v*RAD)]);
  let east=-(ca*sg+sa*sb*cg), north=-(sa*sg-ca*sb*cg); // -z axis of the phone
  if(Math.hypot(east,north)<.3){
    const x=Math.sin(screen*RAD), y=Math.cos(screen*RAD), down=cb*cg>0?1:-1; // steeply up: the lower edge
    east=down*(x*(ca*cg-sa*sb*sg)-y*cb*sa); north=down*(x*(sa*cg+ca*sb*sg)+y*ca*cb);
  }
  return wrap360(Math.atan2(east,north)/RAD);
}

// how far above the horizon the back camera points, -90..90
export const cameraElevation=(beta,gamma)=>Math.asin(-Math.cos(beta*RAD)*Math.cos(gamma*RAD))/RAD;

// Magnetic declination (east positive), to be added to a magnetic heading. Fit to the World Magnetic Model 2025 for the Alps
// (5-17° E, 43.5-49.5° N, until 2030): at most 0.13° off. Outside the value at the edge of this area is used, only a rough guide.
export function declination(lat,lon,time=Date.now()){
  const x=Math.max(5,Math.min(17,lon))-10, y=Math.max(43.5,Math.min(49.5,lat))-47, years=(time-Date.UTC(2027,0,1))/31557600000;
  return 3.937+.2121*x+.0566*y+.1141*years+.0095*x*y;
}

// -> function (event, screen angle, time in ms) that returns the smoothed direction {az (magnetic), el}, or null without a compass
export function tracker(){
  let north=null, value=null, tilt=0, last=0; // north: what to add to the angles of an iPhone, whose alpha starts anywhere
  return (e,screen,now)=>{
    if(!Number.isFinite(e.alpha)||!Number.isFinite(e.beta)||!Number.isFinite(e.gamma)) return null;
    const camera=cameraAzimuth(e.alpha,e.beta,e.gamma,screen), dt=(now-last)/1000;
    let raw=camera;
    if(Number.isFinite(e.webkitCompassHeading)){
      if(e.webkitCompassAccuracy<0) return null; // not calibrated
      // The iPhone's compass is the azimuth of its upper edge, which means nothing when upright. So it only sets north while
      // the phone is tilted by less than 60°; upright the last such value holds and the angles do the rest.
      const good=Math.cos(e.beta*RAD)>.5, now_=angleDiff(e.webkitCompassHeading,good?wrap360(-e.alpha):camera);
      if(north===null||!north.good&&good) north={turn:now_,good};
      else if(good) north.turn+=angleDiff(now_,north.turn)*Math.min(1,dt/1); // 1 s
      raw=camera+north.turn;
    }else if(!e.absolute) return null; // angles without north
    // trembling is smoothed, a real turn is followed fast
    const el=cameraElevation(e.beta,e.gamma), step=d=>d*(1-Math.exp(-dt/(.3-.2*Math.min(1,Math.abs(d)/20))));
    if(value===null||!(dt<1)){ value=wrap360(raw); tilt=el; }
    else{ value=wrap360(value+step(angleDiff(raw,value))); tilt+=step(el-tilt); }
    last=now;
    return {az:value,el:tilt};
  };
}

// Listens to the sensors: onHeading({az (magnetic), el}), onFail(message). Has to be called directly from a tap, else an iPhone
// does not ask for permission. -> stop()
const EVENTS=['deviceorientationabsolute','deviceorientation'], NO_COMPASS=3000; // ms without a heading
export function listen({onHeading,onFail}){
  let timer=null, stopped=false;
  const follow=tracker();
  const on=e=>{
    const heading=follow(e,screen.orientation?.angle??window.orientation??0,e.timeStamp);
    if(heading===null) return;
    clearTimeout(timer); onHeading(heading);
  };
  const stop=()=>{ stopped=true; clearTimeout(timer); for(const type of EVENTS) removeEventListener(type,on); };
  const fail=text=>{ if(!stopped){ stop(); onFail(text); } };
  (async()=>{
    if(!isSecureContext) return fail('Mitdrehen geht nur über eine sichere Verbindung (HTTPS).');
    const Sensor=window.DeviceOrientationEvent;
    if(Sensor?.requestPermission&&await Sensor.requestPermission().catch(()=>'denied')!=='granted')
      return fail('Bewegungssensoren nicht freigegeben. Zum erneuten Fragen Seite schließen und neu öffnen.');
    if(stopped) return;
    for(const type of EVENTS) addEventListener(type,on);
    timer=setTimeout(fail,NO_COMPASS,'Kein Kompass gefunden, bitte von Hand drehen.');
  })();
  return stop;
}
