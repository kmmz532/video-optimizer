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
void main(){
 vec3 c=texture(image,uv).rgb;
 vec3 a=texture(image,uv+vec2(stepUV.x,0.)).rgb;
 vec3 b=texture(image,uv-vec2(stepUV.x,0.)).rgb;
 vec3 d=texture(image,uv+vec2(0.,stepUV.y)).rgb;
 vec3 f=texture(image,uv-vec2(0.,stepUV.y)).rgb;
 vec3 sum=c;float weight=1.;
 vec3 neighbors[4]=vec3[4](a,b,d,f);
 for(int i=0;i<4;i++){vec3 n=neighbors[i];float w=1.-smoothstep(.03,.16,length(n-c));sum+=n*w;weight+=w;}
 vec3 rgb=mix(c,sum/weight,strength.x)+(c-(a+b+d+f)*.25)*strength.y;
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
    gl.uniform1i(u('image'),0);
    gl.uniform4f(u('strength'),e.denoise==='strong'?.85:e.denoise==='light'?.45:0,e.sharpen==='strong'?.55:e.sharpen==='light'?.25:0,e.color==='bright'?.04:0,e.color==='color'?1.06:e.color==='bright'?1.02:1);
    gl.uniform1f(u('saturation'),e.color==='color'?1.08:1);
    const step=u('stepUV'),stage=new OffscreenCanvas(1,1),ctx=stage.getContext('2d',{alpha:false});
    if(!ctx)throw Error('Canvas unavailable');
    let ready=false;
    gl.viewport(0,0,width,height);
    return {dispose,process(sample){
      const w=sample.displayWidth,h=sample.displayHeight;
      if(gl.isContextLost()||w>max||h>max)throw Error('GPU処理を続行できない。WASM方式を試してほしい。');
      const changed=stage.width!==w||stage.height!==h;
      if(changed){stage.width=w;stage.height=h;}
      sample.draw(ctx,0,0,w,h);
      if(changed||!ready){gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,stage);ready=true;}
      else gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,gl.RGBA,gl.UNSIGNED_BYTE,stage);
      gl.uniform2f(step,1/w,1/h);gl.drawArrays(gl.TRIANGLES,0,3);
      return canvas;
    }};
  }catch(error){dispose();throw error;}
}
