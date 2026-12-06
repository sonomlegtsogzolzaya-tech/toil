export interface ParticleGeometry {
  longitude: Float32Array;
  latitude: Float32Array;
  grain: Float32Array;
  ribbon: Uint8Array;
  count: number;
}

export interface ParticleFrame {
  width: number;
  height: number;
  dpr: number;
  time: number;
  speechTime: number;
  level: number;
  low: number;
  mid: number;
  high: number;
  onset: number;
  voicing: number;
  yaw: number;
  pitch: number;
  roll: number;
  size: number;
  centerX?: number;
  centerY: number;
}

export interface ParticleRenderer {
  upload(geometry: ParticleGeometry): void;
  draw(frame: ParticleFrame): void;
  destroy(): void;
}

const VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 aParticle;
uniform mat3 uRotation;
uniform vec4 uViewport;
uniform vec4 uClock;
uniform vec4 uBands;
uniform vec2 uPlacement;
uniform float uMaxPointSize;
out vec3 vColor;
out float vAlpha;
flat out float vKind;

vec3 surface(float longitude, float latitude) {
  float t=uClock.x;
  float speech=uClock.y;
  float energy=uClock.z;
  float voicing=uClock.w;
  float belt=cos(latitude);
  float lon=longitude + sin(latitude*5.0+t*0.11)*0.028*belt;
  float lat=latitude + sin(longitude*3.0-t*0.085)*0.018*belt;
  float fold=sin(lon*5.0+lat*2.3+t*0.17+sin(lat*3.0-t*0.08)*0.43);
  float ripple=sin(lat*12.0-lon*3.0-t*0.24);
  float seam=cos(lon*2.0-lat*5.0+t*0.095);
  float silk=sin(lon*9.0+sin(lat*7.0+t*0.12)*0.6-t*0.15);
  float bass=sin(lat*2.2+speech*0.9)*uBands.x*0.13;
  float voice=sin(lon*6.0-lat*4.0+speech*1.7)*uBands.y*0.055;
  float air=sin(lon*19.0+lat*15.0-speech*2.6)*uBands.z*0.023;
  float attack=sin(lat*10.0-lon*2.0-speech*3.1)*uBands.w*0.045;
  float radius=1.0+fold*0.080+ripple*0.024+seam*0.021+silk*0.009;
  radius+=energy*(bass+voice+air+attack+uBands.x*0.065+voicing*0.012);
  radius*=1.0+sin(t*0.36)*0.004;
  float ring=cos(lat);
  return vec3(cos(lon)*ring,sin(lat)*1.025,sin(lon)*ring)*radius;
}

void main() {
  float longitude=aParticle.x;
  float latitude=aParticle.y;
  float grain=aParticle.z;
  float kind=aParticle.w;
  float filament=kind<1.5 ? kind : 0.0;
  vec3 point;
  vec3 normal;
  if(kind>1.5 && kind<2.5) {
    float orbit=longitude+uClock.x*(0.015+grain*0.012);
    float drift=latitude+sin(uClock.x*0.12+longitude*2.0)*0.017;
    float radius=1.24+fract(grain*17.3)*0.58+sin(uClock.x*0.14+longitude*3.0)*0.018;
    point=vec3(cos(orbit)*cos(drift),sin(drift),sin(orbit)*cos(drift))*radius;
    normal=normalize(point);
  } else {
    point=surface(longitude,latitude);
    vec3 tangentLon=surface(longitude+0.003,latitude)-point;
    vec3 tangentLat=surface(longitude,min(latitude+0.003,1.5706))-point;
    vec3 rawNormal=cross(tangentLat,tangentLon);
    normal=length(rawNormal)>0.000001 ? normalize(rawNormal) : normalize(point);
    if(dot(normal,point)<0.0) normal=-normal;
    point*=kind>2.5 ? 1.023 : 1.0+(grain-0.5)*0.012+filament*0.003;
  }
  vec3 rotated=uRotation*point;
  normal=normalize(uRotation*normal);
  float perspective=3.8/(3.8-rotated.z*0.68);
  vec2 pixel=uPlacement+rotated.xy*uViewport.w*perspective;
  gl_Position=vec4(pixel.x/uViewport.x*2.0-1.0,1.0-pixel.y/uViewport.y*2.0,-rotated.z*0.36,1.0);

  vec3 light=normalize(vec3(-0.55,-0.72,0.85));
  vec3 view=normalize(vec3(-rotated.xy*0.10,5.58-rotated.z));
  float facing=dot(normal,view);
  float front=smoothstep(-0.2,0.72,facing);
  float diffuse=max(dot(normal,light),0.0);
  float fill=max(dot(normal,normalize(vec3(0.7,0.1,0.5))),0.0);
  float rim=pow(1.0-abs(clamp(facing,-1.0,1.0)),2.1);
  float specular=pow(max(dot(normal,normalize(light+view)),0.0),34.0);
  float contour=0.70+pow(abs(sin(latitude*13.0+sin(longitude*3.0)*1.2)),1.5)*0.30;
  vec3 silver=vec3(0.78,0.81,0.82);
  vec3 champagne=vec3(1.0,0.945,0.84);
  vec3 material=mix(silver,champagne,0.30+grain*0.18+filament*0.07);
  float illumination=0.52+diffuse*0.56+fill*0.18+rim*0.27;
  vColor=clamp(material*illumination+vec3(specular*0.34),0.0,1.0);
  vAlpha=(0.12+front*0.80+rim*0.14)*(0.78+grain*0.22)*mix(contour,1.14,filament);
  vAlpha*=1.0+uClock.z*(uBands.z*0.12+uBands.w*0.08);
  gl_PointSize=clamp((1.16+front*0.92+grain*0.25+filament*0.16)*perspective*uViewport.z,1.0,uMaxPointSize);
  float spark=clamp(uClock.z*(uBands.w*0.8+uBands.z*0.24),0.0,1.0);
  if(kind>1.5 && kind<2.5) {
    float depthFade=0.54+clamp((rotated.z+2.0)*0.25,0.0,1.0)*0.46;
    float shimmer=0.90+sin(uClock.x*(0.30+grain*0.20)+grain*37.0)*0.10;
    vColor=mix(vec3(0.82,0.85,0.85),vec3(1.0,0.96,0.87),grain*0.40);
    vAlpha=(0.25+grain*0.19+spark*0.15)*depthFade*shimmer;
    gl_PointSize=clamp((0.65+grain*0.75+spark*0.24)*perspective*uViewport.z,1.0,uMaxPointSize);
  } else if(kind>2.5) {
    vColor=vec3(0.94,0.91,0.84);
    vAlpha=rim*(0.15+spark*0.055)*(0.82+grain*0.18);
    gl_PointSize=clamp((13.0+grain*10.0)*perspective*uViewport.z,1.0,uMaxPointSize);
  }
  vKind=kind;
}`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec3 vColor;
in float vAlpha;
flat in float vKind;
out vec4 fragment;
void main() {
  float radius=length(gl_PointCoord-vec2(0.5));
  float coverage=vKind>2.5 ? exp(-radius*radius*20.0) : 1.0-smoothstep(0.12,0.5,radius);
  float alpha=clamp(vAlpha*coverage,0.0,0.94);
  if(alpha<(vKind>2.5 ? 0.001 : 0.012)) discard;
  fragment=vec4(vColor,alpha);
}`;

type Resources = {
  program: WebGLProgram;
  buffer: WebGLBuffer;
  array: WebGLVertexArrayObject;
  rotation: WebGLUniformLocation | null;
  viewport: WebGLUniformLocation | null;
  clock: WebGLUniformLocation | null;
  bands: WebGLUniformLocation | null;
  placement: WebGLUniformLocation | null;
  maxPointSize: WebGLUniformLocation | null;
};

const finite = (value: number, fallback = 0) => (Number.isFinite(value) ? value : fallback);
const unit = (value: number) => Math.max(0, Math.min(1, finite(value)));

/** Native, locally rendered 3D point geometry. No animation loop or remote resources. */
export function tryCreateParticleRenderer(canvas: HTMLCanvasElement): ParticleRenderer | undefined {
  let context: WebGL2RenderingContext | null;
  try {
    context = canvas.getContext('webgl2', {
      alpha: true,
      antialias: true,
      depth: true,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
      powerPreference: 'default',
    });
  } catch {
    return;
  }
  if (!context) return;
  const gl = context;
  // Test and unsupported-browser canvases can return a non-WebGL context object.
  const methods = [
    'createShader',
    'shaderSource',
    'compileShader',
    'getShaderParameter',
    'deleteShader',
    'createProgram',
    'attachShader',
    'linkProgram',
    'getProgramParameter',
    'deleteProgram',
    'createBuffer',
    'bindBuffer',
    'bufferData',
    'deleteBuffer',
    'createVertexArray',
    'bindVertexArray',
    'deleteVertexArray',
    'enableVertexAttribArray',
    'vertexAttribPointer',
    'getUniformLocation',
    'useProgram',
    'uniformMatrix3fv',
    'uniform4f',
    'uniform2f',
    'uniform1f',
    'viewport',
    'clearColor',
    'clearDepth',
    'clear',
    'enable',
    'blendFunc',
    'depthFunc',
    'depthMask',
    'drawArrays',
    'getParameter',
    'isContextLost',
  ] as const;
  if (
    !methods.every((name) => typeof gl[name] === 'function') ||
    typeof gl.VERTEX_SHADER !== 'number'
  )
    return;
  let destroyed = false;
  let lost = false;
  let resources: Resources | undefined;
  let particles = new Float32Array(0);
  let count = 0;
  let dustCount = 0;
  let haloCount = 0;
  let lastFrame: ParticleFrame | undefined;
  let maxPointSize = 64;
  const rotation = new Float32Array(9);

  function compile(type: number, source: string): WebGLShader | undefined {
    const shader = gl.createShader(type);
    if (!shader) return;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return;
    }
    return shader;
  }
  function release() {
    if (!resources) return;
    if (!gl.isContextLost()) {
      gl.deleteVertexArray(resources.array);
      gl.deleteBuffer(resources.buffer);
      gl.deleteProgram(resources.program);
    }
    resources = undefined;
  }
  function initialize(): boolean {
    const vertex = compile(gl.VERTEX_SHADER, VERTEX);
    if (!vertex) return false;
    const fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    if (!fragment) {
      gl.deleteShader(vertex);
      return false;
    }
    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vertex);
      gl.deleteShader(fragment);
      return false;
    }
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return false;
    }
    const buffer = gl.createBuffer(),
      array = gl.createVertexArray();
    if (!buffer || !array) {
      if (buffer) gl.deleteBuffer(buffer);
      if (array) gl.deleteVertexArray(array);
      gl.deleteProgram(program);
      return false;
    }
    const uniform = (name: string) => gl.getUniformLocation(program, name);
    resources = {
      program,
      buffer,
      array,
      rotation: uniform('uRotation'),
      viewport: uniform('uViewport'),
      clock: uniform('uClock'),
      bands: uniform('uBands'),
      placement: uniform('uPlacement'),
      maxPointSize: uniform('uMaxPointSize'),
    };
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, particles, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    const range = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE) as Float32Array | null;
    maxPointSize = Math.max(1, finite(range?.[1] ?? 64, 64));
    canvas.dataset.webglStatus = 'ready';
    return true;
  }
  try {
    if (!initialize()) {
      release();
      return;
    }
  } catch {
    release();
    return;
  }

  function draw(frame: ParticleFrame): void {
    if (destroyed) return;
    lastFrame = { ...frame };
    if (lost || gl.isContextLost() || !resources) return;
    const width = Math.max(1, finite(frame.width, 1)),
      height = Math.max(1, finite(frame.height, 1));
    const dpr = Math.max(0.5, Math.min(3, finite(frame.dpr, 1)));
    const yaw = finite(frame.yaw),
      pitch = finite(frame.pitch),
      roll = finite(frame.roll);
    const cy = Math.cos(yaw),
      sy = Math.sin(yaw),
      cx = Math.cos(pitch),
      sx = Math.sin(pitch),
      cz = Math.cos(roll),
      sz = Math.sin(roll);
    rotation.set([
      cy * cz - sy * sx * sz,
      cy * sz + sy * sx * cz,
      -sy * cx,
      -cx * sz,
      cx * cz,
      sx,
      sy * cz + cy * sx * sz,
      sy * sz - cy * sx * cz,
      cy * cx,
    ]);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(resources.program);
    gl.bindVertexArray(resources.array);
    gl.uniformMatrix3fv(resources.rotation, false, rotation);
    gl.uniform4f(resources.viewport, width, height, dpr, Math.max(0, finite(frame.size)));
    gl.uniform4f(
      resources.clock,
      finite(frame.time),
      finite(frame.speechTime),
      unit(frame.level),
      unit(frame.voicing),
    );
    gl.uniform4f(
      resources.bands,
      unit(frame.low),
      unit(frame.mid),
      unit(frame.high),
      unit(frame.onset),
    );
    gl.uniform2f(
      resources.placement,
      finite(frame.centerX ?? width * 0.5, width * 0.5),
      finite(frame.centerY, height * 0.5),
    );
    gl.uniform1f(resources.maxPointSize, maxPointSize);
    // A faint, genuinely three-dimensional limb mist sits behind the sculpture.
    // Its large Gaussian splats never write depth or cover body/dust geometry.
    gl.depthMask(false);
    if (haloCount) gl.drawArrays(gl.POINTS, count + dustCount, haloCount);
    gl.depthMask(true);
    gl.drawArrays(gl.POINTS, 0, count + dustCount);
    gl.bindVertexArray(null);
    gl.useProgram(null);
  }
  const contextLost = (event: Event) => {
    event.preventDefault();
    lost = true;
    resources = undefined;
    canvas.dataset.webglStatus = 'lost';
  };
  const contextRestored = () => {
    if (destroyed) return;
    lost = false;
    try {
      if (initialize()) {
        if (lastFrame) draw(lastFrame);
        return;
      }
    } catch {
      release();
    }
    lost = true;
    canvas.dataset.webglStatus = 'failed';
    canvas.dispatchEvent(new Event('toil-renderer-unavailable'));
  };
  canvas.addEventListener('webglcontextlost', contextLost);
  canvas.addEventListener('webglcontextrestored', contextRestored);
  return {
    upload(geometry) {
      if (destroyed) return;
      count = Math.max(
        0,
        Math.min(
          120000,
          Math.floor(finite(geometry.count)),
          geometry.longitude.length,
          geometry.latitude.length,
          geometry.grain.length,
          geometry.ribbon.length,
        ),
      );
      dustCount = count ? Math.min(2600, Math.max(1200, Math.round(count * 0.07))) : 0;
      haloCount = count ? Math.min(900, Math.max(380, Math.round(count * 0.025))) : 0;
      particles = new Float32Array((count + dustCount + haloCount) * 4);
      for (let i = 0; i < count; i++) {
        particles[i * 4] = finite(geometry.longitude[i]);
        particles[i * 4 + 1] = Math.max(
          -Math.PI / 2,
          Math.min(Math.PI / 2, finite(geometry.latitude[i])),
        );
        particles[i * 4 + 2] = unit(geometry.grain[i]);
        particles[i * 4 + 3] = geometry.ribbon[i] ? 1 : 0;
      }
      let seed = 98317;
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const goldenAngle = Math.PI * (3 - Math.sqrt(5));
      for (let i = 0; i < dustCount + haloCount; i++) {
        const halo = i >= dustCount;
        const index = halo ? i - dustCount : i;
        const total = halo ? haloCount : dustCount;
        const offset = (count + i) * 4;
        particles[offset] = (index * goldenAngle) % (Math.PI * 2);
        particles[offset + 1] = Math.asin(1 - (2 * (index + 0.5)) / total);
        particles[offset + 2] = random();
        particles[offset + 3] = halo ? 3 : 2;
      }
      canvas.dataset.dustPoints = String(dustCount);
      canvas.dataset.haloPoints = String(haloCount);
      if (!lost && resources && !gl.isContextLost()) {
        gl.bindBuffer(gl.ARRAY_BUFFER, resources.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, particles, gl.STATIC_DRAW);
        gl.bindBuffer(gl.ARRAY_BUFFER, null);
      }
    },
    draw,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      canvas.removeEventListener('webglcontextlost', contextLost);
      canvas.removeEventListener('webglcontextrestored', contextRestored);
      release();
      particles = new Float32Array(0);
      lastFrame = undefined;
      count = 0;
      dustCount = 0;
      haloCount = 0;
    },
  };
}
