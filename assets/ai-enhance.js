import {dimensions} from './settings.js';
import {createEnhancer} from './gpu-enhance.js';

const base='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/';
const model='https://huggingface.co/CoderViking/realesr-general-x4v3-onnx/resolve/c6a971706797c7502945a2b4c4274fce4900d4ab/realesr-general-x4v3.onnx';
const digest='1940a93ee08283a0a7286183186357b1688fe9fa8ede74604b424586aaddf112';
export const TILE=128, HALO=36, SIDE=TILE+2*HALO, SCALE=4;

// 34 convolution layers: 36px halo covers the receptive field at tile joins.
// Replicate frame edges in the padded RGB/NCHW input. Keep tile shape constant.
export function packTile(rgba,width,height,x,y,target){
 const n=SIDE*SIDE;
 for(let j=0;j<SIDE;j++){
  const sy=Math.max(0,Math.min(height-1,y+j-HALO));
  for(let i=0;i<SIDE;i++){
   const sx=Math.max(0,Math.min(width-1,x+i-HALO)), k=(sy*width+sx)*4, p=j*SIDE+i;
   target[p]=rgba[k]/255;target[p+n]=rgba[k+1]/255;target[p+2*n]=rgba[k+2]/255;
  }
 }
}
export function unpackTile(rgb,target){
 const side=SIDE*SCALE,n=side*side;
 for(let y=0;y<side;y++)for(let x=0;x<side;x++){
  const i=y*side+x,p=i*4;
  target[p]=rgb[i]*255;target[p+1]=rgb[i+n]*255;target[p+2]=rgb[i+2*n]*255;target[p+3]=255;
 }
}
export async function loadAI(){
 const [ort,response]=await Promise.all([import(base+'ort.webgpu.bundle.min.mjs'),fetch(model,{cache:'no-store'})]);
 if(!response.ok)throw Error('Real-ESRGANのモデルを取得できない（HTTP '+response.status+'）。');
 const bytes=await response.arrayBuffer();
 const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
 if(hash!==digest)throw Error('Real-ESRGANのモデル検証に失敗した。');
 ort.env.wasm.wasmPaths=base;
 ort.env.wasm.numThreads=1;
 const providers=navigator.gpu?['webgpu','wasm']:['wasm'];
 let last;
 for(const provider of providers){
  let session,input,output;
  try{
   session=await ort.InferenceSession.create(bytes,{executionProviders:[provider],freeDimensionOverrides:{height:SIDE,width:SIDE}});
   input=new ort.Tensor('float32',new Float32Array(3*SIDE*SIDE),[1,3,SIDE,SIDE]);
   output=(await session.run({input})).output;
   checkOutput(output);
   return {ort,session,provider};
  }catch(error){
   last=error;
   if(session)await session.release().catch(()=>{});
  }finally{input?.dispose();output?.dispose();}
 }
 throw Error('Real-ESRGANを初期化できない: '+(last?.message||last));
}
function checkOutput(output){
 if(!output||output.type!=='float32'||output.dims.join(',')!==[1,3,SIDE*SCALE,SIDE*SCALE].join(','))throw Error('Real-ESRGANの出力形式が一致しない。');
}

export function createAIEnhancer(width,height,e,ai){
 const stage=new OffscreenCanvas(1,1),ctx=stage.getContext('2d',{alpha:false,willReadFrequently:true});
 const canvas=new OffscreenCanvas(width,height),out=canvas.getContext('2d',{alpha:false});
 const tile=new OffscreenCanvas(SIDE*SCALE,SIDE*SCALE),tc=tile.getContext('2d',{alpha:false});
 const buffer=new Float32Array(3*SIDE*SIDE), pixels=tc.createImageData(tile.width,tile.height);
 const filters={...e,engine:'auto',upscale:1,aa:Number(e.aa)?'off':(e.aa??'off')};
 const post=filters.aa!=='off'||filters.denoise!=='off'||filters.sharpen!=='off'||filters.color!=='off'
  ?createEnhancer(width,height,filters):null;
 out.imageSmoothingQuality='high';
 return {engine:'real-esrgan/'+ai.provider,dispose(){post?.dispose();stage.width=canvas.width=tile.width=1;},async process(sample){
  const d=dimensions(sample.displayWidth,sample.displayHeight,Number(e.aa)||1280);
  const w=d.width||sample.displayWidth,h=d.height||sample.displayHeight;
  if(stage.width!==w||stage.height!==h){stage.width=w;stage.height=h;ctx.imageSmoothingQuality='high';}
  sample.draw(ctx,0,0,w,h);
  const rgba=ctx.getImageData(0,0,w,h).data;
  for(let y=0;y<h;y+=TILE)for(let x=0;x<w;x+=TILE){
   packTile(rgba,w,h,x,y,buffer);
   const input=new ai.ort.Tensor('float32',buffer,[1,3,SIDE,SIDE]);
   let output;
   try{
    output=(await ai.session.run({input})).output;
    checkOutput(output);
    unpackTile(output.data,pixels.data);
    tc.putImageData(pixels,0,0);
    const right=Math.min(w,x+TILE),bottom=Math.min(h,y+TILE);
    const dx=Math.round(x*width/w),dy=Math.round(y*height/h);
    out.drawImage(tile,HALO*SCALE,HALO*SCALE,(right-x)*SCALE,(bottom-y)*SCALE,dx,dy,Math.round(right*width/w)-dx,Math.round(bottom*height/h)-dy);
   }finally{input.dispose();output?.dispose();}
  }
  return post?post.process({displayWidth:width,displayHeight:height,draw:(c,...args)=>c.drawImage(canvas,...args)}):canvas;
 }};
}
