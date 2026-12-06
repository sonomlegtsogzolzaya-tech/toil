export const SKIN_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 aPosition;
layout(location=1) in vec3 aNormal;
layout(location=2) in vec2 aUV;
layout(location=3) in float aMaterial;
uniform vec4 uViewport;
uniform vec2 uCenter;
uniform float uDistance;
uniform vec4 uPose;
uniform vec4 uFace;
out vec3 vWorld;
out vec3 vNormal;
out vec2 vUV;
out float vHeight;
out vec3 vLocal;
out vec3 vEyeNormal;
flat out float vMaterial;
float bell(float x,float c,float w){return exp(-pow((x-c)/w,2.0));}
vec2 lidCoordinates(vec3 p){
  float x=(abs(p.x)-(p.x<0.?.177:.149))/(p.x<0.?.076:.073);
  float seam=p.x<0.? .411-.012*x+.008*x*x : .407+.003*x+.009*x*x;
  return vec2(x,seam);
}
void main(){
  vec3 p=aPosition,n=aNormal;
  float t=uPose.x,head=smoothstep(-0.63,-0.15,p.y),chest=1.-head;
  float front=smoothstep(0.07,0.33,p.z);
  p.z+=sin(t*1.28)*0.008*chest;
  p.y+=sin(t*1.28-0.2)*0.0045*chest;
  p.y+=sin(t*0.31+0.4)*0.0025*p.x*chest;
  if(aMaterial<0.5){
  float mouth=bell(p.x,0.,0.20)*bell(p.y,0.085,0.115)*front;
  float lower=1.-smoothstep(0.065,0.105,p.y);
  float jaw=bell(p.x,0.,0.32)*(1.-smoothstep(0.08,0.18,p.y))*smoothstep(-0.38,-0.12,p.y)*front;
  p.y-=uFace.x*(jaw*0.048+mouth*lower*0.022);
  p.z+=uFace.x*(mouth*0.010-jaw*0.012);
  p.x*=1.-mouth*uFace.y*0.10;
  // Open the original sculpted upper and lower lids along their own
  // UV-marked margins. At full blink the untouched closed scan returns.
  vec2 lid=lidCoordinates(p);
  float arch=pow(max(0.,1.-lid.x*lid.x),.72);
  float eyelidMask=step(.31,p.z)*step(.36,aUV.x)*step(aUV.x,.64)*bell(p.y,lid.y,.080);
  float upperLid=step(.704,aUV.y)*bell(aUV.y,.711,.025);
  float lowerLid=step(aUV.y,.704)*bell(aUV.y,.697,.021);
  float opening=(1.-uFace.z)*arch*eyelidMask;
  p.y+=opening*(.035*upperLid-.009*lowerLid);
  float brow=bell(abs(p.x),0.18,0.115)*bell(p.y,0.54,0.055)*front;
  p.y+=brow*uFace.w*0.006;
  }
  float yaw=uPose.y*head,pitch=uPose.z*head,roll=uPose.w*head;
  mat3 ry=mat3(cos(yaw),0.,-sin(yaw),0.,1.,0.,sin(yaw),0.,cos(yaw));
  mat3 rx=mat3(1.,0.,0.,0.,cos(pitch),sin(pitch),0.,-sin(pitch),cos(pitch));
  mat3 rz=mat3(cos(roll),sin(roll),0.,-sin(roll),cos(roll),0.,0.,0.,1.);
  p.y+=0.42;p=rz*ry*rx*p;p.y-=0.42;n=rz*ry*rx*n;
  float perspective=uDistance/(uDistance-p.z);
  vec2 pixel=uCenter+vec2(p.x,-p.y)*uViewport.w*perspective;
  float viewDepth=uDistance-p.z;
  gl_Position=vec4((pixel.x/uViewport.x*2.-1.)*viewDepth,(1.-pixel.y/uViewport.y*2.)*viewDepth,((viewDepth-0.1)/12.0*2.-1.)*viewDepth,viewDepth);
  vWorld=p;vNormal=normalize(n);vUV=aUV;vHeight=aPosition.y;vLocal=aPosition;vEyeNormal=aNormal;vMaterial=aMaterial;
}`;

export const SKIN_FRAGMENT = `#version 300 es
precision highp float;
in vec3 vWorld;
in vec3 vNormal;
in vec2 vUV;
in float vHeight;
in vec3 vLocal;
in vec3 vEyeNormal;
flat in float vMaterial;
uniform vec4 uFace;
uniform vec2 uGaze;
uniform float uDistance;
uniform sampler2D uAlbedo;
uniform sampler2D uNormal;
uniform sampler2D uSpecular;
out vec4 color;
const float PI=3.14159265;
vec3 mappedNormal(){
  vec3 n=normalize(vNormal);
  vec3 q0=dFdx(vWorld),q1=dFdy(vWorld);
  vec2 st0=dFdx(vUV),st1=dFdy(vUV);
  vec3 tangent=normalize(q0*st1.y-q1*st0.y);
  vec3 bitangent=normalize(-q0*st1.x+q1*st0.x);
  vec3 detail=texture(uNormal,vUV).xyz*2.-1.;
  detail.xy*=0.42;
  return normalize(mat3(tangent,bitangent,n)*normalize(detail));
}
vec3 lightBRDF(vec3 n,vec3 v,vec3 l,vec3 albedo,vec3 radiance,float rough){
  float nv=max(dot(n,v),0.001),nl=max(dot(n,l),0.0);
  vec3 h=normalize(v+l);float nh=max(dot(n,h),0.0),vh=max(dot(v,h),0.0);
  float a=rough*rough,a2=a*a,d=nh*nh*(a2-1.)+1.;
  float distribution=a2/(PI*d*d+0.00001);
  float k=pow(rough+1.,2.)/8.;
  float visibility=(nv/(nv*(1.-k)+k))*(nl/(nl*(1.-k)+k));
  vec3 fresnel=vec3(0.022)+(1.-0.022)*pow(1.-vh,5.);
  vec3 spec=distribution*visibility*fresnel/max(4.*nv*nl,0.001);
  float wrap=max(0.,(dot(n,l)+0.22)/1.22);
  vec3 diffuse=albedo/PI*(nl*0.83+wrap*0.17);
  float transmission=pow(max(dot(v,-l+n*0.28),0.),5.)*0.018;
  return (diffuse+spec*nl+albedo*vec3(1.,0.27,0.15)*transmission)*radiance;
}
vec3 film(vec3 x){return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14),0.,1.);}
void main(){
  float eyeX=(abs(vLocal.x)-(vLocal.x<0.?.177:.149))/(vLocal.x<0.?.076:.073);
  float arch=pow(max(0.,1.-eyeX*eyeX),.72);
  float lidCenter=vLocal.x<0.? .411-.012*eyeX+.008*eyeX*eyeX : .407+.003*eyeX+.009*eyeX*eyeX;
  float upper=lidCenter+.035*arch*(1.-uFace.z);
  float lower=lidCenter-.009*arch*(1.-uFace.z);
  bool opening=abs(eyeX)<1.&&vLocal.y<upper&&vLocal.y>lower;
  bool eyeball=vMaterial>0.5&&vMaterial<1.5;
  if(eyeball&&(!opening||vEyeNormal.z<=0.))discard;
  vec3 albedo=pow(texture(uAlbedo,vUV).rgb,vec3(2.2));
  vec3 n=vMaterial<0.5?mappedNormal():normalize(vNormal),v=normalize(vec3(0.,0.10,uDistance)-vWorld);
  if(eyeball){
    vec2 iris=vEyeNormal.xy-(uGaze+vec2(-sign(vLocal.x)*0.025,.035));
    float radius=length(iris),angle=atan(iris.y,iris.x);
    float fiber=sin(angle*147.+sin(angle*31.)*2.+radius*25.)*.5+.5;
    float limbus=smoothstep(0.37,0.45,radius);
    albedo=vec3(0.29,0.27,0.25)*(0.80+0.20*max(vEyeNormal.z,0.));
    vec3 irisColor=mix(vec3(0.034,0.023,0.014)+fiber*vec3(0.032,0.022,0.012),vec3(0.012,0.009,0.006),smoothstep(0.33,0.43,radius));
    albedo=mix(irisColor,albedo,limbus);
    albedo=mix(vec3(0.0025),albedo,smoothstep(0.14,0.18,radius));
    float lidShade=smoothstep(0.,0.009,min(upper-vLocal.y,vLocal.y-lower));
    albedo*=mix(0.66,1.,lidShade);
    n=normalize(vNormal);
  }
  float rough=clamp(0.64-texture(uSpecular,vUV).r*0.08,0.54,0.66);
  if(eyeball)rough=0.32;
  vec3 result=albedo*vec3(0.065,0.068,0.075);
  result+=lightBRDF(n,v,normalize(vec3(-1.8,2.1,2.7)),albedo,vec3(2.05,1.95,1.85),rough);
  result+=lightBRDF(n,v,normalize(vec3(1.8,0.4,1.3)),albedo,vec3(0.29,0.33,0.39),rough);
  result+=lightBRDF(n,v,normalize(vec3(1.1,1.2,-1.3)),albedo,vec3(0.62,0.60,0.55),rough);
  if(eyeball){
    // Restrained softbox reflection on the corneal surface, not on the painted iris.
    float reflection=1.-smoothstep(0.018,0.044,length(vEyeNormal.xy-vec2(-0.095,0.11)));
    result+=vec3(0.085,0.081,0.075)*reflection;
  }
  result=pow(film(result*1.04),vec3(1./2.2));
  // Keep the real shoulders visible and dissolve the finite scan's lower
  // edge into the dark scene instead of inventing a plastic lower torso.
  float bustFade=vMaterial<.5?1.-smoothstep(.66,.91,-vHeight):1.;
  color=vec4(result,bustFade);
}`;
