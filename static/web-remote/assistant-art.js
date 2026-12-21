let bArtNo=0;
export function pearl(){
 const id='silk'+(++bArtNo);
 const shape='M47 5C65 3 79 21 88 39C99 61 83 78 61 88C39 98 12 83 9 60C6 39 27 8 47 5ZM41 24C20 33 18 53 30 66C41 79 63 79 74 60C85 39 62 15 41 24Z';
 const stops=s=>s.map(([x,c,a=1])=>'<stop offset="'+x+'" stop-color="'+c+'" stop-opacity="'+a+'"/>').join('');
 const light=`<svg class="bSilk bDay" viewBox="0 0 100 100" aria-hidden="true">
 <defs>
 <linearGradient id="${id}base" gradientUnits="userSpaceOnUse" x1="19" y1="13" x2="72" y2="88">
 ${stops([[0,'#8095bf'],[.16,'#4d659c'],[.29,'#394e80'],[.45,'#6283bc'],[.66,'#b5c8e4'],[.78,'#8ea8d2'],[.92,'#5874aa'],[1,'#3a5388']])}
 </linearGradient>
 <radialGradient id="${id}crown" gradientUnits="userSpaceOnUse" cx="47" cy="55" r="57">
 ${stops([[.45,'#2e416c'],[.58,'#3d5687'],[.73,'#5b76ae'],[.9,'#8cabe0'],[1,'#b5c9e6']])}
 </radialGradient>
 <linearGradient id="${id}edge" gradientUnits="userSpaceOnUse" x1="58" y1="11" x2="79" y2="87">
 ${stops([[0,'#bdcce8',0],[.19,'#a8c0e5',.8],[.37,'#718fc8'],[.61,'#385287'],[.79,'#5b76ae'],[1,'#91acd8']])}
 </linearGradient>
 <linearGradient id="${id}face" x1="0" y1="0" x2=".92" y2=".4">
 ${stops([[0,'#6283bc'],[.22,'#96b2de'],[.41,'#bdcfeb'],[.6,'#99b5df'],[.86,'#6485bb'],[1,'#5b76ae']])}
 </linearGradient>
 <clipPath id="${id}mask"><path clip-rule="evenodd" d="${shape}"/></clipPath>
 </defs>
 <g clip-path="url(#${id}mask)">
 <path fill="url(#${id}base)" d="M0 0H100V100H0Z"/>
 <path fill="url(#${id}edge)" d="M44 3C65 4 84 28 74 60C64 79 41 79 30 66C44 90 91 91 97 48L93 0H44Z"/>
 <path fill="url(#${id}crown)" d="M0 0H47C68 0 86 32 74 60C81 37 60 17 41 24C28 26 14 39 8 57H0Z"/>
 <path fill="url(#${id}face)" d="M8 54C11 42 24 29 41 24C20 33 18 53 30 66C44 83 79 87 94 59L100 100H0Z"/>
 </g>
 </svg>`;
 const design=light+'<svg class="bSilk bNight" viewBox="0 0 100 100" aria-hidden="true"><defs><linearGradient id="'+id+'" x1=".18" y1="0" x2=".81" y2="1"><stop stop-color="var(--edge)"/><stop offset=".45" stop-color="var(--arc)"/><stop offset="1" stop-color="var(--rim)"/></linearGradient></defs><path fill="url(#'+id+')" fill-rule="evenodd" d="M47 5C65 3 79 21 88 39C99 61 83 78 61 88C39 98 12 83 9 60C6 39 27 8 47 5ZM41 24C20 33 18 53 30 66C41 79 63 79 74 60C85 39 62 15 41 24Z"/><path fill="var(--shadeEdge)" d="M47 5C29 8 10 37 9 55C14 35 32 23 48 22C66 20 81 39 74 60C85 35 74 2 47 5Z"/><path fill="var(--lightEdge)" d="M83 30C96 65 49 88 30 66C45 86 96 82 89 42Z"/></svg>';
 // All overlapping edges follow the same displacement field, including the cutout.
 const pose=(d,k)=>d.replace(/(-?[0-9.]+) (-?[0-9.]+)/g,(_,x,y)=>{
  const u=(+x-50)/46,v=(+y-50)/46;
  return [(+x+k*(3.4*(v*v-u*u)+1.7*v)).toFixed(2),(+y+k*(4.8*u*v+1.4*u)).toFixed(2)].join(' ')
 });
 const art=design.replace(/ d="(M[^"]+)"/g,(attr,path)=>path.includes('H100V100')?attr:attr+` style="--ra:path('${pose(path,1)}');--rb:path('${pose(path,-1)}')"`)
 return '<i class="vGem" aria-hidden="true">'+art+'</i>'
}

let session=null,state='idle';
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const clamp=x=>Math.max(0,Math.min(1,x));
const smooth=(a,b,dt,rise,fall)=>a+(b-a)*(1-Math.exp(-dt/(b>a?rise:fall)));
function disconnect(s){
 if(!s)return;
 cancelAnimationFrame(s.frame);clearTimeout(s.timeout);
 if(s.ctx)s.ctx.onstatechange=null;

 for(const t of s.stream?.getTracks()||[]){t.onended=t.onmute=t.onunmute=null;t.stop()}
 s.node?.disconnect();s.analyser?.disconnect();
 if(s.ctx&&s.ctx.state!=='closed')s.ctx.close().catch(()=>{})
}
export function stopMeter(){
 const s=session;session=null;state='idle';disconnect(s)
}
export function startMeter(active,portrait,wave,notify){
 stopMeter();
 const s=session={frame:0};
 state='request';
 const done=next=>{
  if(session!==s)return;
  session=null;state=next;disconnect(s);notify(state)
 };
 const connect=async()=>{
  const Context=window.AudioContext||window.webkitAudioContext;
  if(!Context||!navigator.mediaDevices?.getUserMedia)return done('unavailable');
  const ctx=s.ctx=new Context({latencyHint:'interactive'});
  const live=ctx.resume();
  live.catch(()=>done('unavailable'));
  const analyser=s.analyser=ctx.createAnalyser();
  analyser.fftSize=1024;analyser.smoothingTimeConstant=.38;
  analyser.minDecibels=-96;analyser.maxDecibels=-12;
  {
   const stream=await navigator.mediaDevices.getUserMedia({video:false,audio:{
    channelCount:{ideal:1},echoCancellation:true,noiseSuppression:true,autoGainControl:false
   }});
   if(session!==s){stream.getTracks().forEach(t=>t.stop());return}
   s.stream=stream;
   const track=stream.getAudioTracks()[0];
   if(!track||track.readyState==='ended')return done('lost');
   track.onended=()=>done('lost');
   track.onmute=()=>{if(s===session){state='muted';notify(state)}};
   track.onunmute=()=>{if(s===session){state='live';notify(state)}};
   const hp=ctx.createBiquadFilter();hp.type='highpass';hp.frequency.value=78;
   s.node=ctx.createMediaStreamSource(stream);
   s.node.connect(hp);hp.connect(analyser)
  }
  const check=()=>{if(session===s&&ctx.state!=='running')done('lost')};
  s.timeout=setTimeout(check,2400);
  await live;
  if(session!==s)return;
  clearTimeout(s.timeout);
  ctx.onstatechange=()=>{
   clearTimeout(s.timeout);
   if(ctx.state!=='running')s.timeout=setTimeout(check,1200)
  };
  ctx.onstatechange();
  state=s.stream.getAudioTracks()[0].muted?'muted':'live';notify(state)
  meter(s, active, portrait, wave)
 };
 connect().catch(error=>done(error.name==='NotAllowedError'?'denied':error.name==='NotReadableError'?'busy':'unavailable'))
}
// The inner and outer contours move in opposite directions at speech onsets.
// Use the original Bezier control points so the silhouette remains Ragent's.
function contour(svg){
 const face=svg.querySelector('clipPath path,path[fill-rule="evenodd"]');
 if(!face)return;
 // Use one displacement per shared point so highlights track the moving rim.
 const pts=new Map(),pair=/(-?[\d.]+) (-?[\d.]+)/g;
 const layers=[face,...svg.querySelectorAll('path[style]')].filter((path,i,a)=>a.indexOf(path)===i).map(path=>{
  const d=path.getAttribute('d'),parts=[],knots=[];
  let start=0;
  for(const m of d.matchAll(pair)){
   parts.push(d.slice(start,m.index));start=m.index+m[0].length;
   if(!pts.has(m[0])){
    const x=+m[1]-50,y=+m[2]-49,a=Math.atan2(y,x);
    const inside=path===face?Number(m.index>d.indexOf('Z')):clamp((43-Math.hypot(x,y))/15);
    pts.set(m[0],{x,y,c2:Math.cos(2*a),s2:Math.sin(2*a),c3:Math.cos(3*a),s3:Math.sin(3*a),inside})
   }
   knots.push(pts.get(m[0]))
  }
  parts.push(d.slice(start));path.style.animation='none';
  return {path,parts,knots}
 });
 return (level,bass,air,phase)=>{
  const p=Math.sin(phase),q=Math.cos(phase),u=Math.sin(phase*1.38),v=Math.cos(phase*1.38);
  for(const n of pts.values()){
   const ripple=(n.c2*p+n.s2*q)*(.021*level+.043*bass)+(n.c3*v+n.s3*u)*.052*air;
   const r=1+(.042-.117*n.inside)*level+ripple*(1-1.7*n.inside);
   n.pos=(50+n.x*r).toFixed(2)+' '+(49+n.y*r).toFixed(2)
  }
  for(const {path,parts,knots} of layers){
   let shape=parts[0];
   for(let i=0;i<knots.length;i++)shape+=knots[i].pos+parts[i+1];
   path.setAttribute('d',shape)
  }
 }
}
function meter(s, active, portrait, wave){
 const a=s.analyser,pcm=new Float32Array(a.fftSize),fft=new Float32Array(a.frequencyBinCount);
 const bin=a.fftSize/s.ctx.sampleRate;
 const limits=[85,215,390,650,950,1380,2000,3000,4600,7200].map(v=>Math.max(1,Math.round(v*bin)));
 const band=new Float32Array(limits.length-1),history=new Float32Array(10);
 const levels=new Float32Array(band.length);
 const tones=[8,5,7,2,4,1,0,3,1,5,3,6,8];
 let now=performance.now(),floor=-64,peak=-19,energy=0,body=0,phase=0,index=0;
 // The portrait may be in the header, outside the composer's stage.
 const orb=portrait.querySelector('.vGem'),day=orb.querySelector('.bDay'),sticks=[...wave.children];
 let draw,dark,painted=-1,lastPaint=0;
 function tick(time){
  if(s!==session)return;
  s.frame=requestAnimationFrame(tick);
  if(time-now<13)return;
  const dt=Math.min(.08,(time-now)/1000);now=time;
  a.getFloatTimeDomainData(pcm);a.getFloatFrequencyData(fft);
  let sum=0;
  for(const x of pcm)sum+=x*x;
  const db=10*Math.log10(1e-10+sum/pcm.length);
  // A low adaptive floor rejects steady room noise. Peaks decay slowly between words.
  floor=smooth(floor,Math.max(-72,Math.min(-44,db)),dt,db<floor+12?1.2:8,.32);
  peak=smooth(peak,Math.max(-24,db),dt,.06,3.6);
  const gate=Math.max(-64,floor+7);
  const z=clamp((db-gate)/Math.max(20,peak-gate+4));
  const target=state==='muted'?0:Math.pow(z,1.5);
  energy=smooth(energy,target,dt,.019,.086);
  body=smooth(body,energy,dt,.046,.205);
  phase+=dt*(.78+1.75*body);
  let strongest=-100;
  for(let j=0;j<band.length;j++){
   let max=-100;
   for(let k=limits[j];k<Math.max(limits[j]+1,limits[j+1]);k++)max=Math.max(max,fft[k]||-100);
   strongest=Math.max(strongest,max);band[j]=max
  }
  for(let j=0;j<band.length;j++){
   const strength=Math.pow(10,(band[j]-strongest)/29);
   levels[j]=smooth(levels[j],strength*energy,dt,.018,.074)
  }
  history[index]=energy;index=(index+1)%history.length;
  if(!active?.classList.contains('vLive'))return stopMeter();
  const night=getComputedStyle(day).display==='none';
  if(dark!==night){
   dark=night;
   const svg=night?orb.querySelector('.bNight'):day;
   draw=svg&&!reduced.matches?contour(svg):null;
   painted=-1
  }
  if(time-lastPaint<(reduced.matches?125:15)||painted===0&&energy<.003&&body<.003)return;
  lastPaint=time;painted=body<.003&&energy<.003?0:body;
  const low=(levels[0]+levels[1])*.5,air=(levels[5]+levels[6]+levels[7]+levels[8])*.25;
  if(orb){
   orb.style.setProperty('--power',body.toFixed(3));
   if(!reduced.matches){
    orb.style.setProperty('--pulse',(1+.12*body+.064*energy).toFixed(3));
    orb.style.setProperty('--turn',((Math.sin(phase)*body*9)+(air-low)*3).toFixed(2)+'deg');
    draw?.(body,low,air,phase)
   }
  }
  const mid=Math.max(1,(sticks.length-1)/2);
  sticks.forEach((stick,i)=>{
   const dist=Math.abs(i-mid)*6/mid,weight=1-.49*Math.pow(dist/6,1.4);
   const delay=history[(index+history.length-1-Math.round(dist*.85))%history.length];
   const value=weight*(.27*delay+.15*energy+.63*levels[tones[Math.round(i*6/mid)]]);
   stick.style.transform='scaleY('+(reduced.matches ? .17 : (3+27*value)/32).toFixed(3)+')';
   stick.style.opacity=(.37+.62*clamp(value*1.65)).toFixed(2)
  })
 }
 s.frame=requestAnimationFrame(tick)
}
