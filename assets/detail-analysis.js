// Advisory low-detail test, not a reconstruction of the original source resolution.
import {dimensions} from './settings.js';

export function lowerResolution(width,height) {
  for(const limit of [3840,2560,1920,1280,854,640]){
    const d=dimensions(width,height,limit);
    if(d.width && d.height && d.width*d.height<=width*height*.75) return {limit,scale:Math.min(d.width/width,d.height/height)};
  }
  return null;
}
const luma=(rgba,i)=>(54*rgba[i]+183*rgba[i+1]+19*rgba[i+2])/256;
export function detailScore(original,reconstructed,width,height) {
  if(width<2||height<2||original.length!==width*height*4||reconstructed.length!==original.length) return null;
  let edge=0,error=0;
  for(let y=0;y<height;y++) for(let x=0;x<width;x++){
    const i=(y*width+x)*4,l=luma(original,i);
    error+=Math.abs(l-luma(reconstructed,i));
    if(x+1<width)edge+=Math.abs(l-luma(original,i+4));
    if(y+1<height)edge+=Math.abs(l-luma(original,i+width*4));
  }
  edge/=height*(width-1)+width*(height-1);
  error/=width*height;
  return {edge,error};
}
export function detailSuggestion(frames,candidate) {
  if(!candidate||frames.length<3)return null;
  const informative=frames.map(frame=>frame.filter(s=>s&&s.edge>=2));
  if(informative.some(frame=>frame.length===0))return null;
  const scores=informative.flat();
  if(scores.length<6||scores.some(s=>s.error>1.75||s.error/s.edge>.35))return null;
  return candidate.limit;
}
export function createDetailSampler(video) {
  const candidate=lowerResolution(video.videoWidth,video.videoHeight);
  if(!candidate)return null;
  const n=Math.min(160,video.videoWidth,video.videoHeight);
  const small=Math.max(2,Math.floor(n*candidate.scale));
  const canvas=()=>document.createElement('canvas');
  const source=canvas(), reduced=canvas(), restored=canvas();
  source.width=source.height=restored.width=restored.height=n;
  reduced.width=reduced.height=small;
  const a=source.getContext('2d',{willReadFrequently:true}), b=reduced.getContext('2d'), c=restored.getContext('2d',{willReadFrequently:true});
  if(!a||!b||!c)return null;
  b.imageSmoothingQuality=c.imageSmoothingQuality='high';
  const frames=[];
  return {
    sample(){
      const scores=[];
      for(const [x,y] of [[.2,.25],[.5,.5],[.8,.75]]){
        a.drawImage(video,Math.round((video.videoWidth-n)*x),Math.round((video.videoHeight-n)*y),n,n,0,0,n,n);
        b.drawImage(source,0,0,small,small);
        c.drawImage(reduced,0,0,n,n);
        scores.push(detailScore(a.getImageData(0,0,n,n).data,c.getImageData(0,0,n,n).data,n,n));
      }
      frames.push(scores);
    },
    suggestion:()=>detailSuggestion(frames,candidate),
  };
}
