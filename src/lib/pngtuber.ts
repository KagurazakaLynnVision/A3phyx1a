export const frameNames = ['闭嘴睁眼', '张嘴睁眼', '闭嘴闭眼', '张嘴闭眼'];
export const avatarPrompt = '根据我提供的原创角色参考图，生成四张独立的透明背景 PNG，尺寸均为 1024×1024。保持半身构图、头部位置、发型、衣着、色彩和光照完全一致，只有眼睛与嘴型变化。依次输出闭嘴睁眼、张嘴睁眼、闭嘴闭眼、张嘴闭眼。不要文字、边框或拼图，四周留 8% 透明空间。';

function overlay(title: string, script: string) {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>${title}</title>
<style>html,body,canvas{margin:0;width:100%;height:100%;display:block;overflow:hidden;background:transparent}canvas{object-fit:contain}</style>
<canvas width="800" height="800"></canvas><script>"use strict";
const canvas=document.querySelector('canvas'), ctx=canvas.getContext('2d');
${script}
</script></html>`;
}

export function pngtuberHtml(frames: string[], sensitivity = 65, bounce = 45, preview = false) {
  if (!frames[0] || frames.length > 4 || frames.some(src => src && !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(src))) {
    throw new Error('请先选择有效的 PNG、JPEG 或 WebP 底图');
  }
  const clamp = (n: number) => Math.min(100, Math.max(0, Math.round(n)));
  const config = JSON.stringify({ frames, sensitivity: clamp(sensitivity), bounce: clamp(bounce), preview });
  return overlay('PNGTuber', `const config=${config};\n` + String.raw`
const images=config.frames.map(src=>{
  if(!src) return null;
  const img=new Image();
  img.src=src;
  return img;
});
let analyser, samples, context, stream;
async function listen(){
  if(stream || !navigator.mediaDevices) return;
  try {
    context=new AudioContext();
    stream=await navigator.mediaDevices.getUserMedia({audio:true,video:false});
    analyser=context.createAnalyser();
    analyser.fftSize=1024;
    samples=new Float32Array(analyser.fftSize);
    context.createMediaStreamSource(stream).connect(analyser);
    await context.resume();
  } catch {
    console.warn('麦克风不可用，保留呼吸和眨眼动画。');
  }
}
if(!config.preview){
  listen();
  window.addEventListener('pointerdown',()=>context?.resume());
  window.addEventListener('pagehide',()=>{
    stream?.getTracks().forEach(track=>track.stop());
    context?.close();
  });
}
let threshold=0.12*Math.pow(0.025,config.sensitivity/100);
if(config.preview) window.addEventListener('message', event=>{
  const p=event.data;
  if(event.source!==window.parent || p?.type!=='avatar-settings') return;
  if(![p.sensitivity,p.bounce].every(n=>Number.isFinite(n) && n>=0 && n<=100)) return;
  threshold=0.12*Math.pow(0.025,p.sensitivity/100);
  config.bounce=p.bounce;
});
let openUntil=0, blinkAt=2000, lift=0;
function draw(now){
  let rms=0;
  if(analyser){
    analyser.getFloatTimeDomainData(samples);
    let power=0;
    for(const x of samples) power+=x*x;
    rms=Math.sqrt(power/samples.length);
  }
  // Simulate loud, normal and soft syllables so sensitivity also affects the demo.
  if(config.preview){
    const t=now%2650;
    rms=t<330 ? 0.14 : t>520 && t<880 ? 0.03 : t>1100 && t<1460 ? 0.009 : 0;
  }
  if(rms>threshold) openUntil=now+125;
  const talk=now<openUntil, blink=now>=blinkAt;
  if(now>blinkAt+135) blinkAt=now+2200+Math.random()*3900;
  const image=(blink && talk && images[3]) || (talk && images[1]) || (blink && images[2]) || images[0];
  ctx.clearRect(0,0,800,800);
  if(image.naturalWidth){
    const scale=740/Math.max(image.naturalWidth,image.naturalHeight);
    const w=image.naturalWidth*scale;
    const h=image.naturalHeight*scale*(1+0.009*Math.sin(now/610));
    const target=talk ? (22+12*Math.sin(now/64))*config.bounce/100 : 0;
    lift+=(target-lift)*0.28;
    ctx.drawImage(image,400-w/2,790-h-lift,w,h);
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);`);
}

export function gamepadHtml() {
  return overlay('Gamepad', String.raw`
canvas.height=420;
function draw(){
  const pad=Array.from(navigator.getGamepads?.() || []).find(Boolean);
  ctx.clearRect(0,0,800,420);
  const value=i=>pad?.buttons[i]?.value || 0;
  const axis=i=>pad?.axes[i] || 0;
  function shape(x,y,w,h,r,color){
    ctx.fillStyle=color;
    ctx.beginPath();ctx.roundRect(x-w/2,y-h/2,w,h,r);ctx.fill();
  }
  function button(i,x,y,label,w=50,h=50){
    shape(x,y,w,h,h/2,value(i)>0.15?'#67f0ca':'#384456');
    ctx.fillStyle=value(i)>0.15?'#132936':'white';
    ctx.font='bold 19px system-ui';ctx.textAlign='center';ctx.textBaseline='middle';
    ctx.fillText(label,x,y);
  }
  shape(400,233,746,342,110,'rgba(14,22,37,.9)');
  for(const side of [0,1]){
    const x=side?618:182;
    button(6+side,x,38,side?'RT':'LT',128,50);
    button(4+side,x,100,side?'RB':'LB',150,42);
    const sx=side?488:312, a=side*2;
    shape(sx,302,140,140,70,'#080f1c');
    button(10+side,sx+axis(a)*34,302+axis(a+1)*34,side?'R':'L',72,72);
  }
  button(8,353,170,'−',62,34);button(9,447,170,'+',62,34);
  button(16,400,101,'◆');
  ['A','B','X','Y'].forEach((s,i)=>button(i,[618,674,562,618][i],[301,245,245,189][i],s));
  ['↑','↓','←','→'].forEach((s,i)=>button(i+12,[182,182,126,238][i],[189,301,245,245][i],s));
  if(!pad){
    ctx.fillStyle='#b7c6d7';ctx.font='16px system-ui';
    ctx.fillText('连接手柄并按键激活',400,207);
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);`);
}
