import { execFileSync } from 'node:child_process';

const W=96,H=54,PIXELS=W*H;
export function frameFeatures(frames,width=W,height=H) {
  const size=width*height;
  if(!Number.isInteger(width)||!Number.isInteger(height)||width<2||height<2||!frames.length||frames.some(f=>f.length!==size)) throw Error('Invalid grayscale frames');
  let spatial=0,temporal=0;
  for(let n=0;n<frames.length;n++){
    const a=frames[n],b=frames[n-1];
    let edge=0,diff=0;
    for(let y=0;y<height;y++) for(let x=0;x<width;x++){
      const i=y*width+x;
      if(x+1<width) edge+=Math.abs(a[i]-a[i+1]);
      if(y+1<height) edge+=Math.abs(a[i]-a[i+width]);
      if(b) diff+=Math.abs(a[i]-b[i]);
    }
    spatial+=edge/(height*(width-1)+width*(height-1))/255;
    if(b) temporal+=diff/size/255;
  }
  return {spatial:spatial/frames.length,temporal:frames.length>1?temporal/(frames.length-1):null};
}

export function sampleComplexity(source,seconds){
  if(!Number.isFinite(seconds)||seconds<=0) throw Error('Invalid duration');
  const started=performance.now();
  const windows=[];
  for(const fraction of [.15,.5,.85]){
    // Adjacent decoded frames within each window; never compare distant cuts as motion.
    const raw=execFileSync('ffmpeg',['-v','error','-ss',String(seconds*fraction),'-i',source,'-map','0:v:0','-frames:v','4','-vf',`scale=${W}:${H}:flags=area,format=gray`,'-an','-threads','1','-f','rawvideo','pipe:1'],{maxBuffer:PIXELS*8});
    if(raw.length%PIXELS!==0) throw Error('Incomplete sample frame');
    const frames=[];
    for(let i=0;i<raw.length;i+=PIXELS) frames.push(raw.subarray(i,i+PIXELS));
    if(frames.length>1) windows.push(frameFeatures(frames));
  }
  if(!windows.length) throw Error('No adjacent frame samples');
  // Max over the sampled windows avoids averaging away a complex sampled region.
  return {spatial:Math.max(...windows.map(w=>w.spatial)),temporal:Math.max(...windows.map(w=>w.temporal)),windows:windows.length,analysisMs:performance.now()-started};
}

// An explicit experimental rule, not a validated perceptual model or P.910 SI/TI.
export function candidateFactor(features){
  if(!features||![features.spatial,features.temporal].every(x=>Number.isFinite(x)&&x>=0)) return 1;
  const complexity=Math.min(1,Math.max(features.spatial/.08,features.temporal/.035));
  return 1-.15*(1-complexity);
}
