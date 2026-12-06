import type { AudioFeatures } from './audio-features.js';
import { tryCreateParticleRenderer } from './particle-webgl.js';

export type ParticleField = {
  setLevel(level: number): void;
  setAudioFeatures(features: AudioFeatures): void;
  setActive(active: boolean): void;
  resetView(): void;
  setAutoRotate(enabled: boolean): void;
  setFreeMode(enabled: boolean): void;
  destroy(): void;
};

type Cloud = {
  x: Float32Array;
  y: Float32Array;
  z: Float32Array;
  longitude: Float32Array;
  latitude: Float32Array;
  grain: Float32Array;
  ribbon: Uint8Array;
  count: number;
};

const TAU = Math.PI * 2;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

/** Repeatable grain keeps the reduced-motion sculpture identical on every repaint. */
function randomSequence(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function createCloud(count: number): Cloud {
  const cloud: Cloud = {
    x: new Float32Array(count),
    y: new Float32Array(count),
    z: new Float32Array(count),
    longitude: new Float32Array(count),
    latitude: new Float32Array(count),
    grain: new Float32Array(count),
    ribbon: new Uint8Array(count),
    count,
  };
  const random = randomSequence(74129);
  const surfaceCount = Math.floor(count * 0.76);
  const ribbons = 24;
  const ribbonCount = count - surfaceCount;

  for (let i = 0; i < count; i++) {
    let latitude: number;
    let longitude: number;
    if (i < surfaceCount) {
      // Equal-area Fibonacci sampling avoids the bright pole clusters of a latitude grid.
      latitude = Math.asin(1 - (2 * (i + 0.5)) / surfaceCount);
      longitude = (i * GOLDEN_ANGLE) % TAU;
    } else {
      // The fine, interleaved contour filaments reveal folds across the granular surface.
      const index = i - surfaceCount;
      const band = index % ribbons;
      const progress = Math.floor(index / ribbons) / Math.ceil(ribbonCount / ribbons);
      longitude = progress * TAU + band * 0.067;
      const bandLatitude = -1.25 + (band / (ribbons - 1)) * 2.5;
      latitude =
        bandLatitude +
        Math.sin(longitude * 3 + band * 0.28) * 0.062 +
        Math.sin(longitude * 7 - band * 0.16) * 0.025;
      latitude = clamp(latitude, -1.48, 1.48);
      cloud.ribbon[i] = 1;
    }
    const equator = Math.cos(latitude);
    cloud.x[i] = Math.cos(longitude) * equator;
    cloud.y[i] = Math.sin(latitude);
    cloud.z[i] = Math.sin(longitude) * equator;
    cloud.longitude[i] = longitude;
    cloud.latitude[i] = latitude;
    cloud.grain[i] = random();
  }
  return cloud;
}

/**
 * A white, three-dimensional granular sculpture, painted without images, glow or gradients.
 * Active describes listening intensity; an inactive field retains its quiet ambient motion.
 * Visibility, reduced-motion, and destruction independently stop the animation loop.
 */
export function mountParticleField(host: HTMLElement): ParticleField {
  let canvas = document.createElement('canvas');
  function decorateCanvas() {
    canvas.dataset.particleField = 'organic-sphere';
    canvas.setAttribute('aria-hidden', 'true');
    canvas.setAttribute('role', 'presentation');
    Object.assign(canvas.style, {
      position: 'absolute',
      inset: '0',
      width: '100%',
      height: '100%',
      display: 'block',
      pointerEvents: 'none',
    });
  }
  decorateCanvas();
  const previousPosition = host.style.position;
  const previousCursor = host.style.cursor;
  const previousTouchAction = host.style.touchAction;
  const previousTabIndex = host.getAttribute('tabindex');
  const previousRole = host.getAttribute('role');
  const previousLabel = host.getAttribute('aria-label');
  host.tabIndex = 0;
  host.setAttribute('role', 'group');
  host.setAttribute(
    'aria-label',
    'Гурван хэмжээст ярианы бөмбөлөг. Чирж эсвэл сумтай товчоор эргүүлнэ. Home — анхны байрлал. Space — эргэлтийг түр зогсооно.',
  );
  host.style.cursor = 'grab';
  host.style.touchAction = 'pan-y';
  const adjustedPosition = getComputedStyle(host).position === 'static';
  function restoreHost() {
    if (adjustedPosition && host.style.position === 'relative')
      host.style.position = previousPosition;
    host.style.cursor = previousCursor;
    host.style.touchAction = previousTouchAction;
    for (const [name, value] of [
      ['tabindex', previousTabIndex],
      ['role', previousRole],
      ['aria-label', previousLabel],
    ]) {
      if (value === null) host.removeAttribute(name!);
      else host.setAttribute(name!, value!);
    }
  }
  if (adjustedPosition) host.style.position = 'relative';
  host.append(canvas);

  let gpu = tryCreateParticleRenderer(canvas);
  let context = gpu ? null : canvas.getContext('2d', { alpha: true, willReadFrequently: true });
  // A failed GPU shader can leave the original canvas bound to WebGL. A fresh
  // surface lets older devices retain a functional, interactive CPU renderer.
  if (!gpu && !context) {
    canvas.remove();
    canvas = document.createElement('canvas');
    decorateCanvas();
    host.append(canvas);
    context = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
  }
  if (!gpu && !context) {
    canvas.remove();
    restoreHost();
    return {
      setLevel() {},
      setAudioFeatures() {},
      setActive() {},
      resetView() {},
      setAutoRotate() {},
      setFreeMode() {},
      destroy() {},
    };
  }
  let ctx = context!;
  canvas.dataset.renderer = gpu ? 'webgl2' : 'canvas2d';
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = motion.matches;
  let destroyed = false;
  let active = false;
  let inView = true;
  let hasSize = false;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let cloud = createCloud(0);
  let request = 0;
  let clock = 0;
  let previousFrame = 0;
  let previousPaint = 0;
  let targetLevel = 0;
  let level = 0;
  let lastAudioAt = 0;
  let audioClock = 0;
  const target = { low: 0, mid: 0, high: 0, onset: 0, voicing: 0 };
  const audio = { low: 0, mid: 0, high: 0, onset: 0, voicing: 0 };
  const velocity = { level: 0, low: 0, mid: 0, high: 0, onset: 0, voicing: 0 };
  let targetX = 0;
  let targetY = 0;
  let pointerX = 0;
  let pointerY = 0;
  let slowFrames = 0;
  let quality = 1;
  let staticFrameKey = '';
  let rendererAvailable = true;
  let viewYaw = 0.46;
  let viewPitch = -0.2;
  let spinYaw = 0;
  let spinPitch = 0;
  let autoRotate = true;
  let dragging = false;
  let pointerId = -1;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let lastPointerAt = 0;
  let lastInteraction = -5000;
  let freeMode = false;
  let freeX = 0.5,
    freeY = 0.45,
    freeTargetX = 0.5,
    freeTargetY = 0.45;
  let dragMoves = false;

  function canPaint(): boolean {
    return !destroyed && rendererAvailable && hasSize && inView && !document.hidden;
  }

  function updateMetadata(): void {
    canvas.dataset.motion = reducedMotion ? 'static' : active ? 'listening' : 'ambient';
    canvas.dataset.points = String(cloud.count);
    canvas.dataset.rotationYaw = viewYaw.toFixed(4);
    canvas.dataset.rotationPitch = viewPitch.toFixed(4);
    canvas.dataset.dragging = String(dragging);
    canvas.dataset.autoRotate = String(autoRotate);
    canvas.dataset.freeMode = String(freeMode);
    canvas.dataset.positionX = (width * freeX).toFixed(1);
    canvas.dataset.positionY = (height * freeY).toFixed(1);
  }

  function draw(): void {
    if (!canPaint()) return;
    const frameKey = `${canvas.width}:${canvas.height}:${width}:${height}:${cloud.count}:${viewYaw}:${viewPitch}:${freeX}:${freeY}:${freeMode}`;
    // Observers may fire repeatedly while fonts/layout settle. A static sculpture only
    // needs repainting when its actual geometry changes, never merely when notified.
    if (reducedMotion && frameKey === staticFrameKey) return;
    const began = performance.now();
    const time = reducedMotion ? 0.84 : clock;
    const energy = reducedMotion ? 0 : level;
    const bass = energy ? audio.low : 0;
    const voice = energy ? audio.mid : 0;
    const air = energy ? audio.high : 0;
    const attack = energy ? audio.onset : 0;
    const speechTime = reducedMotion ? 0 : audioClock;
    const yaw = viewYaw + (reducedMotion ? 0 : pointerX * 0.035);
    const pitch =
      viewPitch + (reducedMotion ? 0 : Math.sin(time * 0.13) * 0.025 + pointerY * 0.025);
    const roll = -0.12 + Math.sin(time * 0.095) * 0.035;
    const sinY = Math.sin(yaw),
      cosY = Math.cos(yaw);
    const sinX = Math.sin(pitch),
      cosX = Math.cos(pitch);
    const sinZ = Math.sin(roll),
      cosZ = Math.cos(roll);
    const size = freeMode ? Math.min(width, height, 600) * 0.3 : Math.min(width, height) * 0.365;
    const centerX = width * (freeMode ? freeX : 0.5);
    const centerY = height * (freeMode ? freeY : 0.45);
    const pulse = 1 + Math.sin(time * 0.61) * 0.009 + bass * 0.095 + energy * 0.035;
    const grainSize = width < 520 ? 0.9 : 1;

    updateMetadata();
    if (gpu) {
      gpu.draw({
        width,
        height,
        dpr,
        time,
        speechTime,
        level: energy,
        low: bass,
        mid: voice,
        high: air,
        onset: attack,
        voicing: audio.voicing,
        yaw,
        pitch,
        roll,
        size,
        centerY,
        centerX,
      });
    } else {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      ctx.fillStyle = '#eeeae2';

      for (let i = 0; i < cloud.count; i++) {
        const longitude = cloud.longitude[i];
        const latitude = cloud.latitude[i];
        const grain = cloud.grain[i];
        const filament = cloud.ribbon[i];

        // Broad folds, a counter-moving fine ripple, and a soft seam make a living surface.
        const fold = Math.sin(
          longitude * 5 +
            latitude * 2.3 +
            time * 0.19 +
            voice * Math.sin(latitude * 3 + speechTime) * 0.9,
        );
        const ripple = Math.sin(
          latitude * 12 - longitude * 3 - time * 0.27 - speechTime * air * 0.5,
        );
        const seam = Math.cos(longitude * 2 - latitude * 5 + time * 0.11);
        // Real low/mid/high energy shapes different parts of the surface. Plosive
        // onsets send a soft wave across it; no random or simulated speech signal.
        const speechWave = Math.sin(latitude * 5.5 + longitude * 2 - speechTime * 3.2);
        const breath = Math.cos(longitude * 3 + speechTime * 1.7) * Math.cos(latitude * 2.2);
        const radius =
          (1 +
            fold * (0.086 + voice * 0.11) +
            ripple * (0.037 + air * 0.042) +
            seam * 0.025 +
            speechWave * attack * 0.09 +
            breath * bass * 0.065 +
            (grain - 0.5) * 0.022 +
            (filament ? 0.006 : 0)) *
          pulse;
        const x = cloud.x[i] * radius;
        const y = cloud.y[i] * radius * (1.025 - voice * 0.035);
        const z = cloud.z[i] * radius;

        const turnedX = x * cosY + z * sinY;
        const turnedZ = z * cosY - x * sinY;
        const tiltedY = y * cosX - turnedZ * sinX;
        const depth = y * sinX + turnedZ * cosX;
        const screenX = turnedX * cosZ - tiltedY * sinZ;
        const screenY = turnedX * sinZ + tiltedY * cosZ;
        const perspective = 3.8 / (3.8 - depth * 0.68);
        const front = clamp((depth + 1.12) / 2.24, 0, 1);
        const contour =
          0.45 +
          Math.pow(Math.abs(Math.sin(latitude * 13 + Math.sin(longitude * 3) * 1.2)), 1.5) * 0.55;
        const alpha = Math.min(
          0.94,
          (0.085 + front * front * 0.69) *
            1.38 *
            (0.57 + grain * 0.43) *
            (filament ? 1.33 : contour) *
            (1 + energy * 0.18 + air * 0.12),
        );
        const pointSize =
          (0.42 + front * 0.56 + (filament ? 0.06 : 0)) * grainSize * perspective * 1.025;
        const px = centerX + screenX * size * perspective;
        const py = centerY + screenY * size * perspective;
        ctx.globalAlpha = alpha;
        ctx.fillRect(px, py, pointSize, pointSize);
      }
      ctx.globalAlpha = 1;
    }
    staticFrameKey = reducedMotion ? frameKey : '';

    // Reduce work, rather than animation speed, on devices that cannot sustain the field.
    if (!reducedMotion && performance.now() - began > 23) slowFrames++;
    else slowFrames = Math.max(0, slowFrames - 1);
    if (slowFrames > 22 && quality > 0.62) {
      quality *= 0.83;
      slowFrames = 0;
      cloud = createCloud(
        Math.round((gpu ? (width < 520 ? 18000 : 36000) : width < 520 ? 6600 : 11800) * quality),
      );
      gpu?.upload(cloud);
      updateMetadata();
    }
  }

  function stopLoop(): void {
    if (request) cancelAnimationFrame(request);
    request = 0;
    previousFrame = 0;
    previousPaint = 0;
  }

  function frame(now: number): void {
    request = 0;
    if (!canPaint() || reducedMotion) return;
    const delta = previousFrame ? clamp((now - previousFrame) / 1000, 0, 0.065) : 0;
    previousFrame = now;
    clock += delta;
    if (freeMode) {
      const follow = 1 - Math.exp(-delta * 20);
      freeX += (freeTargetX - freeX) * follow;
      freeY += (freeTargetY - freeY) * follow;
    }
    if (!dragging) {
      if (!reducedMotion) {
        viewYaw += spinYaw * delta;
        viewPitch = clamp(viewPitch + spinPitch * delta, -1.4, 1.4);
        const friction = Math.exp(-delta * 4.2);
        spinYaw *= friction;
        spinPitch *= friction;
        if (autoRotate && now - lastInteraction > 1800) viewYaw += delta * (0.075 + level * 0.045);
      }
    }
    if (now - lastAudioAt > 240 || !active) {
      targetLevel = 0;
      for (const key of Object.keys(target) as (keyof typeof target)[]) target[key] = 0;
    }
    const smoothing = 1 - Math.exp(-delta * 4);
    pointerX += (targetX - pointerX) * smoothing;
    pointerY += (targetY - pointerY) * smoothing;
    // Closed-form critically damped springs remain smooth at changing frame rates.
    const spring = (value: number, goal: number, speed: number, key: keyof typeof velocity) => {
      const offset = value - goal;
      const impulse = velocity[key] + speed * offset;
      const decay = Math.exp(-speed * delta);
      velocity[key] = (velocity[key] - speed * impulse * delta) * decay;
      return goal + (offset + impulse * delta) * decay;
    };
    level = spring(level, targetLevel, 22, 'level');
    for (const key of Object.keys(audio) as (keyof typeof audio)[])
      audio[key] = spring(audio[key], target[key], key === 'onset' ? 25 : 15, key);
    audioClock += delta * (0.25 + level * 1.5 + audio.voicing * 0.4);
    canvas.dataset.audioLevel = level.toFixed(3);
    // Cap painting at 60 fps; adaptive point count leaves room for audio capture.
    if (!previousPaint || now - previousPaint >= 1000 / 60 - 1) {
      previousPaint = now;
      draw();
    }
    if (canPaint() && !reducedMotion) request = requestAnimationFrame(frame);
  }

  function reconcile(): void {
    if (!canPaint()) {
      stopLoop();
      return;
    }
    updateMetadata();
    if (reducedMotion) {
      stopLoop();
      draw();
    } else if (!request) {
      draw();
      request = requestAnimationFrame(frame);
    }
  }

  function resize(): void {
    if (destroyed) return;
    const bounds = host.getBoundingClientRect();
    const nextWidth = Math.max(0, bounds.width);
    const nextHeight = Math.max(0, bounds.height);
    hasSize = nextWidth > 1 && nextHeight > 1;
    if (!hasSize) {
      reconcile();
      return;
    }
    const nextDpr = Math.min(window.devicePixelRatio || 1, 2);
    const count = Math.round(
      (gpu ? (nextWidth < 520 ? 18000 : 36000) : nextWidth < 520 ? 6600 : 11800) * quality,
    );
    const changed =
      width !== nextWidth || height !== nextHeight || nextDpr !== dpr || cloud.count !== count;
    width = nextWidth;
    height = nextHeight;
    dpr = nextDpr;
    if (changed) {
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      if (cloud.count !== count) {
        cloud = createCloud(count);
        gpu?.upload(cloud);
      }
      updateMetadata();
      draw();
    }
    reconcile();
  }

  function pointerMove(event: PointerEvent): void {
    if (dragging && event.pointerId === pointerId) {
      const now = performance.now();
      if (dragMoves) {
        freeTargetX = clamp(
          freeTargetX + (event.clientX - lastPointerX) / Math.max(width, 1),
          0.03,
          0.97,
        );
        freeTargetY = clamp(
          freeTargetY + (event.clientY - lastPointerY) / Math.max(height, 1),
          0.05,
          0.95,
        );
        lastPointerX = event.clientX;
        lastPointerY = event.clientY;
        lastPointerAt = now;
        lastInteraction = now;
        if (reducedMotion) {
          freeX = freeTargetX;
          freeY = freeTargetY;
          staticFrameKey = '';
          draw();
        }
        return;
      }
      const elapsed = clamp((now - lastPointerAt) / 1000, 0.008, 0.08);
      const scale = TAU / Math.max(width, 240);
      const dx = (event.clientX - lastPointerX) * scale;
      const dy = (event.clientY - lastPointerY) * scale;
      viewYaw += dx;
      viewPitch = clamp(viewPitch + dy, -1.4, 1.4);
      spinYaw = reducedMotion ? 0 : clamp(dx / elapsed, -4, 4);
      spinPitch = reducedMotion ? 0 : clamp(dy / elapsed, -3, 3);
      lastPointerX = event.clientX;
      lastPointerY = event.clientY;
      lastPointerAt = now;
      lastInteraction = now;
      staticFrameKey = '';
      if (reducedMotion) draw();
      return;
    }
    if (reducedMotion || event.pointerType === 'touch') return;
    const bounds = host.getBoundingClientRect();
    if (!bounds.width || !bounds.height) return;
    targetX = clamp(((event.clientX - bounds.left) / bounds.width - 0.5) * 2, -1, 1);
    targetY = clamp(((event.clientY - bounds.top) / bounds.height - 0.5) * 2, -1, 1);
  }

  function pointerLeave(): void {
    targetX = 0;
    targetY = 0;
  }
  function pointerDown(event: PointerEvent): void {
    if (event.button !== 0 || dragging) return;
    dragging = true;
    dragMoves = freeMode && !event.altKey;
    pointerId = event.pointerId;
    spinYaw = 0;
    spinPitch = 0;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    lastPointerAt = performance.now();
    lastInteraction = lastPointerAt;
    host.setPointerCapture(pointerId);
    host.focus({ preventScroll: true });
    host.style.cursor = 'grabbing';
    updateMetadata();
  }
  function pointerUp(event: PointerEvent): void {
    if (!dragging || event.pointerId !== pointerId) return;
    dragging = false;
    if (performance.now() - lastPointerAt > 120 || event.type !== 'pointerup') {
      spinYaw = 0;
      spinPitch = 0;
    }
    if (host.hasPointerCapture(pointerId)) host.releasePointerCapture(pointerId);
    pointerId = -1;
    lastInteraction = performance.now();
    host.style.cursor = freeMode ? 'move' : 'grab';
    updateMetadata();
  }
  function resetView(): void {
    if (destroyed) return;
    viewYaw = 0.46;
    viewPitch = -0.2;
    freeX = freeTargetX = 0.5;
    freeY = freeTargetY = 0.45;
    spinYaw = 0;
    spinPitch = 0;
    pointerX = 0;
    pointerY = 0;
    targetX = 0;
    targetY = 0;
    lastInteraction = performance.now();
    staticFrameKey = '';
    updateMetadata();
    draw();
  }
  function setAutoRotate(enabled: boolean): void {
    if (destroyed) return;
    autoRotate = enabled;
    updateMetadata();
  }
  function setFreeMode(enabled: boolean): void {
    if (destroyed) return;
    freeMode = enabled;
    spinYaw = 0;
    spinPitch = 0;
    host.style.cursor = enabled ? 'move' : 'grab';
    host.setAttribute(
      'aria-label',
      enabled
        ? 'Чөлөөт бөмбөлөг. Чирж зөөнө. Alt дарж чирэхэд эргэнэ. Escape — буцах.'
        : 'Гурван хэмжээст ярианы бөмбөлөг. Чирж эсвэл сумтай товчоор эргүүлнэ. Home — анхны байрлал.',
    );
    staticFrameKey = '';
    resize();
  }
  function keyDown(event: KeyboardEvent): void {
    const moves: Record<string, [number, number]> = {
      ArrowLeft: [-0.14, 0],
      ArrowRight: [0.14, 0],
      ArrowUp: [0, -0.14],
      ArrowDown: [0, 0.14],
    };
    if (event.key === 'Home') {
      event.preventDefault();
      resetView();
      return;
    }
    if (event.key === ' ') {
      event.preventDefault();
      setAutoRotate(!autoRotate);
      return;
    }
    const move = moves[event.key];
    if (!move) return;
    event.preventDefault();
    viewYaw += move[0];
    viewPitch = clamp(viewPitch + move[1], -1.4, 1.4);
    spinYaw = 0;
    spinPitch = 0;
    lastInteraction = performance.now();
    staticFrameKey = '';
    updateMetadata();
    draw();
  }
  function motionChange(): void {
    reducedMotion = motion.matches;
    staticFrameKey = '';
    pointerX = 0;
    pointerY = 0;
    level = 0;
    for (const key of Object.keys(velocity) as (keyof typeof velocity)[]) velocity[key] = 0;
    for (const key of Object.keys(audio) as (keyof typeof audio)[]) audio[key] = 0;
    updateMetadata();
    reconcile();
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(host);
  const intersectionObserver =
    typeof IntersectionObserver === 'undefined'
      ? undefined
      : new IntersectionObserver(
          (entries) => {
            inView = entries.some((entry) => entry.isIntersecting);
            reconcile();
          },
          { rootMargin: '40px' },
        );
  intersectionObserver?.observe(host);
  document.addEventListener('visibilitychange', reconcile);
  window.addEventListener('resize', resize, { passive: true });
  motion.addEventListener('change', motionChange);
  host.addEventListener('pointermove', pointerMove, { passive: true });
  host.addEventListener('pointerleave', pointerLeave, { passive: true });
  host.addEventListener('pointerdown', pointerDown);
  host.addEventListener('pointerup', pointerUp);
  host.addEventListener('pointercancel', pointerUp);
  host.addEventListener('lostpointercapture', pointerUp);
  host.addEventListener('keydown', keyDown);
  const gpuSurface = gpu ? canvas : undefined;
  function fallbackRenderer() {
    if (destroyed || !gpu) return;
    gpu.destroy();
    gpu = undefined;
    canvas.remove();
    canvas = document.createElement('canvas');
    decorateCanvas();
    host.append(canvas);
    const fallback = canvas.getContext('2d', { alpha: true, willReadFrequently: true });
    if (!fallback) {
      rendererAvailable = false;
      canvas.dataset.renderer = 'unavailable';
      hasSize = false;
      stopLoop();
      return;
    }
    ctx = fallback;
    canvas.dataset.renderer = 'canvas2d';
    cloud = createCloud(0);
    staticFrameKey = '';
    resize();
  }
  gpuSurface?.addEventListener('toil-renderer-unavailable', fallbackRenderer);
  resize();

  return {
    resetView,
    setAutoRotate,
    setFreeMode,
    setLevel(value: number): void {
      if (destroyed) return;
      targetLevel = Number.isFinite(value) ? clamp(value, 0, 1) : 0;
      lastAudioAt = performance.now();
    },
    setAudioFeatures(features: AudioFeatures): void {
      if (destroyed) return;
      targetLevel = Number.isFinite(features.level) ? clamp(features.level, 0, 1) : 0;
      for (const key of Object.keys(target) as (keyof typeof target)[])
        target[key] = Number.isFinite(features[key]) ? clamp(features[key], 0, 1) : 0;
      lastAudioAt = performance.now();
    },
    setActive(value: boolean): void {
      if (destroyed) return;
      active = value;
      if (!active) targetLevel = 0;
      updateMetadata();
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      stopLoop();
      resizeObserver.disconnect();
      intersectionObserver?.disconnect();
      document.removeEventListener('visibilitychange', reconcile);
      window.removeEventListener('resize', resize);
      motion.removeEventListener('change', motionChange);
      host.removeEventListener('pointermove', pointerMove);
      host.removeEventListener('pointerleave', pointerLeave);
      host.removeEventListener('pointerdown', pointerDown);
      host.removeEventListener('pointerup', pointerUp);
      host.removeEventListener('pointercancel', pointerUp);
      host.removeEventListener('lostpointercapture', pointerUp);
      host.removeEventListener('keydown', keyDown);
      if (dragging && host.hasPointerCapture(pointerId)) host.releasePointerCapture(pointerId);
      gpuSurface?.removeEventListener('toil-renderer-unavailable', fallbackRenderer);
      gpu?.destroy();
      canvas.remove();
      cloud = createCloud(0);
      restoreHost();
    },
  };
}
