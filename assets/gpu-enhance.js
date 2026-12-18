import {dimensions} from './settings.js';

export function createEnhancer(width,height,e){
 const canvas=new OffscreenCanvas(width,height);
 const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,stencil:false,preserveDrawingBuffer:true});
 if(!gl)throw Error('WebGL 2 unavailable');
 const dispose=()=>gl.getExtension('WEBGL_lose_context')?.loseContext();
 try{
  const max=gl.getParameter(gl.MAX_TEXTURE_SIZE),v=gl.getParameter(gl.MAX_VIEWPORT_DIMS);
  if(width>max||height>max||width>v[0]||height>v[1])throw Error('GPU size limit');
  const compile=(type,source)=>{
   const s=gl.createShader(type);
   gl.shaderSource(s,source);gl.compileShader(s);
   if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s));
   return s;
  };
  const vs=compile(gl.VERTEX_SHADER,`#version 300 es
out vec2 uv;
void main(){vec2 p=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2));uv=vec2(p.x,1.-p.y);gl_Position=vec4(p*2.-1.,0.,1.);}`);
  const fs=compile(gl.FRAGMENT_SHADER,`#version 300 es
precision highp float;
uniform sampler2D image;
uniform vec2 stepUV;
uniform vec4 strength;
uniform float saturation;
in vec2 uv;
out vec4 pixel;
uniform bool upscale;
uniform float aa;
vec3 cubic(vec2 pos){
vec2 t=pos/stepUV-.5,p=floor(t),f=fract(t);
vec2 a=-.5*f+f*f-.5*f*f*f,d=-.5*f*f+.5*f*f*f;
vec2 b=1.-2.5*f*f+1.5*f*f*f,c=.5*f+2.*f*f-1.5*f*f*f,m=b+c;
vec3 x=vec3(p.x-1.,p.x+c.x/m.x,p.x+2.)+.5,y=vec3(p.y-1.,p.y+c.y/m.y,p.y+2.)+.5;
vec3 wx=vec3(a.x,m.x,d.x),wy=vec3(a.y,m.y,d.y),rgb=vec3(0.);
for(int j=0;j<3;j++)for(int i=0;i<3;i++)rgb+=texture(image,vec2(x[i],y[j])*stepUV).rgb*wx[i]*wy[j];
// Limit cubic overshoot to the four texels surrounding the sample.
vec3 s00=texture(image,(p+.5)*stepUV).rgb;
vec3 s10=texture(image,(p+vec2(1.5,.5))*stepUV).rgb;
vec3 s01=texture(image,(p+vec2(.5,1.5))*stepUV).rgb;
vec3 s11=texture(image,(p+1.5)*stepUV).rgb;
return clamp(rgb,min(min(s00,s10),min(s01,s11)),max(max(s00,s10),max(s01,s11)));
}
// Detect small steps between locally flat regions without assuming a codec grid.
vec3 stepCorrection(vec3 center,vec3 nearSide,vec3 farSide,vec3 opposite){
float jump=length(nearSide-center);
float activity=max(length(farSide-nearSide),length(opposite-center));
float confidence=smoothstep(.012,.035,jump)*(1.-smoothstep(.09,.17,jump));
confidence*=1.-smoothstep(.006,.035,activity);
return (nearSide-center)*confidence*.25;
}
void main(){
vec3 c=upscale?cubic(uv):texture(image,uv).rgb;
vec3 a=texture(image,uv+vec2(stepUV.x,0.)).rgb;
vec3 b=texture(image,uv-vec2(stepUV.x,0.)).rgb;
vec3 d=texture(image,uv+vec2(0.,stepUV.y)).rgb;
vec3 f=texture(image,uv-vec2(0.,stepUV.y)).rgb;
vec3 rgb=c;
if(strength.x>0.){
vec3 sum=c;float weight=1.;
vec3 neighbors[4]=vec3[4](a,b,d,f);
for(int i=0;i<4;i++){vec3 n=neighbors[i];float w=1.-smoothstep(.03,.16,length(n-c));sum+=n*w;weight+=w;}
if(strength.x>.5){
// Wider bilateral support for strong denoising, with lower spatial weights.
for(int j=-1;j<=1;j+=2)for(int i=-1;i<=1;i+=2){
vec3 n=texture(image,uv+vec2(float(i),float(j))*stepUV).rgb;
float w=.5*(1.-smoothstep(.03,.16,length(n-c)));sum+=n*w;weight+=w;
}
}
rgb=mix(c,sum/weight,strength.x);
if(strength.x>.5){
vec2 dx=vec2(stepUV.x,0.),dy=vec2(0.,stepUV.y);
vec3 correction=stepCorrection(c,a,texture(image,uv+2.*dx).rgb,b)
+stepCorrection(c,b,texture(image,uv-2.*dx).rgb,a)
+stepCorrection(c,d,texture(image,uv+2.*dy).rgb,f)
+stepCorrection(c,f,texture(image,uv-2.*dy).rgb,d);
vec3 lo=min(c,min(min(a,b),min(d,f))),hi=max(c,max(max(a,b),max(d,f)));
rgb=clamp(rgb+correction*(1.-strength.x*.5),lo,hi);
}
}
// Avoid amplifying small residual noise or introducing new local extrema.
if(strength.y>0.){
vec3 detail=c-(a+b+d+f)*.25;
float gate=smoothstep(.008,.04,length(detail));
vec3 lo=min(c,min(min(a,b),min(d,f))),hi=max(c,max(max(a,b),max(d,f)));
rgb=clamp(rgb+clamp(detail,-.12,.12)*strength.y*gate,lo,hi);
}
if(aa>0.){
vec2 q=stepUV*aa;
vec3 tl=texture(image,uv-q).rgb,tr=texture(image,uv+vec2(q.x,-q.y)).rgb;
vec3 bl=texture(image,uv+vec2(-q.x,q.y)).rgb,br=texture(image,uv+q).rgb;
vec3 l=vec3(.2126,.7152,.0722);
vec2 g=vec2(dot(tr+br-tl-bl,l),dot(bl+br-tl-tr,l))+.25*vec2(dot(a-b,l),dot(d-f,l));
float edge=length(g);
vec2 t=vec2(-g.y,g.x)/max(edge,.001)*q,n=g/max(edge,.001)*stepUV;
float diagonal=2.*min(abs(g.x),abs(g.y))/max(abs(g.x)+abs(g.y),.001);
vec3 smoothEdge=(texture(image,uv-t).rgb+texture(image,uv+t).rgb+2.*texture(image,uv-.5*t).rgb+2.*texture(image,uv+.5*t).rgb)/6.;
smoothEdge=mix(smoothEdge,(texture(image,uv-.5*n).rgb+texture(image,uv+.5*n).rgb)*.5,.2);
rgb=mix(rgb,smoothEdge,smoothstep(.02,.13,edge)*sqrt(diagonal)*min(.96,aa*.44));
}
rgb=(rgb-.5)*strength.w+.5+strength.z;
rgb=mix(vec3(dot(rgb,vec3(.2126,.7152,.0722))),rgb,saturation);
pixel=vec4(clamp(rgb,0.,1.),1.);
}`);
  const p=gl.createProgram();
  gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);
  gl.deleteShader(vs);gl.deleteShader(fs);
  if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
  gl.useProgram(p);gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  for(const k of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,k,gl.LINEAR);
  for(const k of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,k,gl.CLAMP_TO_EDGE);
  const u=n=>gl.getUniformLocation(p,n);
  gl.uniform1i(u('image'),0);gl.uniform1i(u('upscale'),e.upscale===2||Number(e.aa)>0?1:0);gl.uniform1f(u('aa'),e.aa==='strong'?4.5:e.aa==='light'?2:0);
  gl.uniform4f(u('strength'),e.denoise==='strong'?.85:e.denoise==='light'?.45:0,e.sharpen==='strong'?.9:e.sharpen==='light'?.4:0,e.color==='bright'?.04:0,e.color==='color'?1.06:e.color==='bright'?1.02:1);
  gl.uniform1f(u('saturation'),e.color==='color'?1.08:1);
  const step=u('stepUV'),stage=new OffscreenCanvas(1,1),ctx=stage.getContext('2d',{alpha:false});
  if(!ctx)throw Error('Canvas unavailable');
  let ready=false;
  gl.viewport(0,0,width,height);
  return {dispose,process(sample){
   const sourceW=sample.displayWidth,sourceH=sample.displayHeight;
   const d=dimensions(sourceW,sourceH,Number(e.aa)||0);
   const w=d.width||sourceW,h=d.height||sourceH;
   if(gl.isContextLost()||w>max||h>max)throw Error('GPU処理を続行できない。WASM方式を試してほしい。');
   const changed=stage.width!==w||stage.height!==h;
   if(changed){stage.width=w;stage.height=h;ctx.imageSmoothingQuality='high';}
   sample.draw(ctx,0,0,w,h);
   if(changed||!ready){gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,stage);ready=true;}
   else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,stage);
   if(+e.aa)gl.uniform1f(u('aa'),d.width?1.5:0);
   gl.uniform2f(step,1/w,1/h);gl.drawArrays(gl.TRIANGLES,0,3);
   return canvas;
  }};
 }catch(error){dispose();throw error;}
}
