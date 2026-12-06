import type { AudioFeatures } from '../audio-features.js';
import { readHumanMesh, type HumanMesh } from './geometry.js';
import { createSkinRenderer, type SkinRenderer, type PresenceFrame } from './renderer.js';
type State = 'idle' | 'listening' | 'thinking';
const clamp = (n: number, a = -1, b = 1) => Math.max(a, Math.min(b, n));
const image = (url: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
const asset = '/presence/assets/';
let assets: Promise<{ mesh: HumanMesh; images: HTMLImageElement[] }> | undefined;

/** Restrained, critically damped motion on the original scan, separate from rendering. */
export function mountPresence(host: HTMLElement) {
  const abort = new AbortController(),
    options = { signal: abort.signal };
  const query = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  host.append(canvas);
  let renderer: SkinRenderer | null = null,
    loaded: { mesh: HumanMesh; images: HTMLImageElement[] } | undefined;
  let destroyed = false,
    lost = false,
    visible = true,
    enabled = true,
    reduced = query.matches;
  let width = 0,
    height = 0,
    dpr = 1,
    quality = 1,
    raf = 0,
    last = 0,
    time = 0,
    slow = 0;
  let targetX = 0,
    targetY = 0,
    yaw = -0.16,
    pitch = 0,
    velocityYaw = 0,
    velocityPitch = 0,
    jaw = 0;
  let state: State = 'idle',
    audio: AudioFeatures | undefined,
    audioAt = 0,
    nextBlink = 3.8,
    blinkAt = -1;
  let framing = 0, targetFraming = 0, fromFraming = 0, framingStarted = 0;
  const framingActive = () => Math.abs(framing-targetFraming)>0.0001;
  const ease = (t: number) => t*t*(3-2*t);
  const frame: PresenceFrame = {
    width: 0,
    height: 0,
    dpr: 1,
    scale: 1,
    distance: 5.3,
    x: 0,
    y: 0,
    time: 0,
    yaw: -0.16,
    pitch: 0,
    roll: 0,
    jaw: 0,
    round: 0,
    blink: 0,
    expression: 0,
  };
  function draw(dt: number) {
    if (!renderer || !width || !height || lost || destroyed) return;
    const moving = enabled && !reduced;
    if (moving) {
      const goalYaw =
        -0.10 + targetX * 0.045 + (state === 'thinking' ? 0.018 : 0) + Math.sin(time * 0.19) * 0.009;
      const goalPitch = -targetY * 0.04 + Math.sin(time * 0.31) * 0.009;
      velocityYaw += (goalYaw - yaw) * 15 * dt - velocityYaw * 7.8 * dt;
      velocityPitch += (goalPitch - pitch) * 15 * dt - velocityPitch * 7.8 * dt;
      yaw += velocityYaw * dt;
      pitch += velocityPitch * dt;
      if (time > nextBlink) {
        blinkAt = time;
        nextBlink = time + 4.1 + (Math.sin(time * 4.3) + 1) * 1.1;
      }
    }
    const blinkAge = (time - blinkAt) / 0.28;
    const blink =
      moving && blinkAge >= 0 && blinkAge < 1 ? (blinkAge < 0.36 ? Math.sin(blinkAge / 0.36 * Math.PI / 2) : Math.pow(Math.cos((blinkAge - 0.36) / 0.64 * Math.PI / 2), 1.55)) : 0;
    const fresh = state === 'listening' && performance.now() - audioAt < 240;
    const targetJaw =
      moving && fresh
        ? clamp((audio?.voicing || 0) * 0.12 + (audio?.level || 0) * 0.06, 0, 0.18)
        : 0;
    jaw += (targetJaw - jaw) * (1 - Math.exp(-dt * 16));
    if (framingActive()) {
      const elapsed = reduced ? 1 : Math.min(1,(performance.now()-framingStarted)/900);
      framing = fromFraming+(targetFraming-fromFraming)*ease(elapsed);
      if(elapsed>=1) framing=targetFraming;
    }
    const mobile = width < 900;
    const mix=(a:number,b:number)=>a+(b-a)*framing;
    const portraitWidth=width*.42;
    const wide=clamp((width-1600)/640,0,1);
    const landingBound=Math.min(height*.47,portraitWidth*(.62-.18*wide),505);
    const desktopLiveScale=Math.min(height*.52,portraitWidth*.64,630);
    const landingScale=Math.min(height*(mobile ? .34 : .36),width*(mobile ? .49 : .27),mobile?Infinity:Math.min(420,landingBound*.91));
    const liveScale=mobile?landingScale*5.3/4.45:desktopLiveScale;
    // A real camera dolly, bounded by the portrait panel rather than by
    // monitor size. This prevents the face from growing outside its column.
    const distance=mix(5.3,5.3*landingScale/liveScale);
    const focal=landingScale*5.3;
    // Frame the enlarged face near the top of the left panel, without the
    // excessive empty space that a viewport-height anchor leaves on tall screens.
    const liveY=liveScale*1.12+78;
    Object.assign(frame, {
      width,
      height,
      dpr,
      scale: focal/distance,
      distance,
      x: mobile?width*mix(.53,.50):mix(width*.70,portraitWidth*.5),
      y: mobile?height*mix(.60,.35):mix(height*.50,liveY),
      time: reduced ? 1.2 : time,
      yaw: reduced ? -0.16 : yaw,
      pitch: reduced ? 0 : pitch,
      roll: moving ? Math.sin(time * 0.23) * 0.006 : 0,
      jaw,
      round: fresh ? clamp((audio?.low || 0) - (audio?.high || 0), 0, 1) : 0,
      blink,
      expression: moving ? (state === 'thinking' ? 0.16 : 0.035) + Math.sin(time * 0.46) * 0.025 : 0,
    });
    renderer.draw(frame);
    host.dataset.motion = moving ? 'active' : 'static';
    host.dataset.state = state;
    host.dataset.jaw = jaw.toFixed(3);
    host.dataset.blink = blink.toFixed(3);
    host.dataset.yaw = frame.yaw.toFixed(3);
    host.dataset.camera = framing.toFixed(3);
    host.dataset.cameraX = frame.x.toFixed(2);
    host.dataset.cameraY = frame.y.toFixed(2);
    host.dataset.cameraScale = frame.scale.toFixed(2);
  }
  function resize() {
    const b = host.getBoundingClientRect();
    width = b.width;
    height = b.height;
    dpr = Math.min(devicePixelRatio || 1, width < 760 ? 1.35 : 1.75) * quality;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    draw(0.016);
    reconcile();
  }
  function loop(now: number) {
    raf = 0;
    if (document.hidden || !visible || destroyed || lost) return;
    const elapsed = (now - last) / 1000 || 0.016,
      dt = Math.min(elapsed, 0.035);
    last = now;
    if(enabled&&!reduced) time += dt;
    draw(dt);
    slow = elapsed > 0.03 ? slow + 1 : Math.max(0, slow - 1);
    if (slow > 55 && quality > 0.65) {
      quality *= 0.82;
      slow = 0;
      resize();
      return;
    }
    if ((enabled && !reduced) || framingActive()) raf = requestAnimationFrame(loop);
  }
  function reconcile() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (!destroyed && !lost && visible && !document.hidden) {
      draw(0.016);
      last = performance.now();
      if ((enabled && !reduced) || framingActive()) raf = requestAnimationFrame(loop);
    }
  }
  function initialize() {
    if (!loaded || destroyed) return;
    renderer?.destroy();
    renderer = createSkinRenderer(canvas, loaded.mesh, loaded.images, (message) => {
      host.dataset.graphicsError = message;
    });
    host.dataset.renderer = renderer ? 'webgl2-skin' : 'poster';
    host.classList.toggle('presence-ready', !!renderer);
    resize();
  }
  canvas.addEventListener(
    'webglcontextlost',
    (event) => {
      event.preventDefault();
      lost = true;
      host.classList.remove('presence-ready');
      cancelAnimationFrame(raf);
      raf = 0;
    },
    options,
  );
  canvas.addEventListener(
    'webglcontextrestored',
    () => {
      lost = false;
      initialize();
    },
    options,
  );
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  const intersection = new IntersectionObserver(
    (entries) => {
      visible = entries[0].isIntersecting;
      reconcile();
    },
    { rootMargin: '80px' },
  );
  intersection.observe(host);
  window.addEventListener(
    'pointermove',
    (event) => {
      const b = host.getBoundingClientRect();
      targetX = clamp(((event.clientX - b.left) / b.width) * 2 - 1);
      targetY = clamp(((event.clientY - b.top) / b.height) * 2 - 1);
    },
    { ...options, passive: true },
  );
  window.addEventListener(
    'blur',
    () => {
      targetX = 0;
      targetY = 0;
    },
    options,
  );
  document.addEventListener('visibilitychange', reconcile, options);
  query.addEventListener(
    'change',
    () => {
      reduced = query.matches;
      reconcile();
    },
    options,
  );
  assets ??= Promise.all([
    fetch(asset + 'LeePerrySmith.glb').then((r) => {
      if (!r.ok) throw new Error('Mesh unavailable');
      return r.arrayBuffer();
    }),
    Promise.all(
      ['Map-COL.jpg', 'Infinite-Level_02_Tangent_SmoothUV.jpg', 'Map-SPEC.jpg'].map((name) =>
        image(asset + name),
      ),
    ),
  ])
    .then(([buffer, images]) => ({ mesh: readHumanMesh(buffer), images }))
    .catch((error) => {
      assets = undefined;
      throw error;
    });
  void assets
    .then((data) => {
      if (!destroyed) {
        loaded = data;
        initialize();
      }
    })
    .catch((error) => {
      host.dataset.renderer = 'poster';
      host.dataset.graphicsError = String(error);
    });
  return {
    setFraming(live: boolean) {
      fromFraming=framing;
      targetFraming=live?1:0;
      framingStarted=performance.now();
      if(reduced) framing=targetFraming;
      reconcile();
    },
    setState(next: State) {
      state = next;
      reconcile();
    },
    setAudioFeatures(next: AudioFeatures) {
      audio = next;
      audioAt = performance.now();
    },
    setMotion(next: boolean) {
      enabled = next;
      reconcile();
    },
    destroy() {
      destroyed = true;
      abort.abort();
      cancelAnimationFrame(raf);
      resizeObserver.disconnect();
      intersection.disconnect();
      renderer?.destroy();
      canvas.remove();
    },
  };
}
