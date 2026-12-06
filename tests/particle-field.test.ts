import test from 'node:test';
import assert from 'node:assert/strict';
import { mountParticleField, type ParticleField } from '../apps/demo/particle-field.js';
import type { AudioFeatures } from '../apps/demo/audio-features.js';

class Surface {
  listeners = new Map<string, Set<(...args: any[]) => void>>();
  addEventListener(name: string, listener: (...args: any[]) => void) {
    if (!this.listeners.has(name)) this.listeners.set(name, new Set());
    this.listeners.get(name)!.add(listener);
  }
  removeEventListener(name: string, listener: (...args: any[]) => void) {
    this.listeners.get(name)?.delete(listener);
  }
  emit(name: string, value: unknown = {}) {
    const event = value && typeof value === 'object' ? { type: name, ...value } : value;
    this.listeners.get(name)?.forEach((listener) => listener(event));
  }
  get listenerCount() {
    return [...this.listeners.values()].reduce((count, values) => count + values.size, 0);
  }
}
type Paint = { count: number; minX: number; maxX: number; minY: number; maxY: number; sum: number };
function harness(reducedMotion = false, contextAvailable = true) {
  let now = 100;
  let nextFrame = 0;
  const frames = new Map<number, FrameRequestCallback>();
  const paints: Paint[] = [];
  const context = {
    globalAlpha: 1,
    fillStyle: '',
    setTransform() {},
    clearRect() {
      paints.push({
        count: 0,
        minX: Infinity,
        maxX: -Infinity,
        minY: Infinity,
        maxY: -Infinity,
        sum: 0,
      });
    },
    fillRect(x: number, y: number, width: number, height: number) {
      const paint = paints.at(-1)!;
      paint.count++;
      paint.minX = Math.min(paint.minX, x);
      paint.maxX = Math.max(paint.maxX, x + width);
      paint.minY = Math.min(paint.minY, y);
      paint.maxY = Math.max(paint.maxY, y + height);
      paint.sum += x * 0.7 + y * 0.3 + this.globalAlpha;
    },
  };
  const canvas = {
    dataset: {} as Record<string, string>,
    style: {},
    width: 0,
    height: 0,
    attributes: {} as Record<string, string>,
    removed: false,
    setAttribute(name: string, value: string) {
      this.attributes[name] = value;
    },
    getContext(kind: string) {
      return kind === '2d' && contextAvailable ? context : null;
    },
    remove() {
      this.removed = true;
    },
  };
  const host = Object.assign(new Surface(), {
    style: { position: '', cursor: '', touchAction: '' },
    attributes: new Map<string, string>(),
    pointerCaptures: new Set<number>(),
    focusCalls: 0,
    width: 600,
    height: 500,
    append() {},
    getAttribute(name: string) {
      return this.attributes.get(name) ?? null;
    },
    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
    },
    removeAttribute(name: string) {
      this.attributes.delete(name);
    },
    focus() {
      this.focusCalls++;
    },
    setPointerCapture(id: number) {
      this.pointerCaptures.add(id);
    },
    hasPointerCapture(id: number) {
      return this.pointerCaptures.has(id);
    },
    releasePointerCapture(id: number) {
      this.pointerCaptures.delete(id);
      (this as unknown as Surface).emit('lostpointercapture', { pointerId: id });
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, width: this.width, height: this.height };
    },
  });
  Object.defineProperty(host, 'tabIndex', {
    get: () => Number(host.getAttribute('tabindex') ?? -1),
    set: (value: number) => host.setAttribute('tabindex', String(value)),
  });
  const motion = Object.assign(new Surface(), { matches: reducedMotion });
  const doc = Object.assign(new Surface(), { hidden: false, createElement: () => canvas });
  const win = Object.assign(new Surface(), { devicePixelRatio: 1.5, matchMedia: () => motion });
  class Observer {
    static instances: Observer[] = [];
    disconnected = false;
    constructor(public callback: (...args: any[]) => void) {
      Observer.instances.push(this);
    }
    observe() {}
    disconnect() {
      this.disconnected = true;
    }
  }
  const values: Record<string, unknown> = {
    document: doc,
    window: win,
    performance: { now: () => now },
    ResizeObserver: Observer,
    IntersectionObserver: Observer,
    getComputedStyle: () => ({ position: host.style.position || 'static' }),
    requestAnimationFrame: (callback: FrameRequestCallback) => {
      frames.set(++nextFrame, callback);
      return nextFrame;
    },
    cancelAnimationFrame: (id: number) => frames.delete(id),
  };
  const originals = new Map<string, PropertyDescriptor | undefined>();
  for (const [key, value] of Object.entries(values)) {
    originals.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }
  const fields: ParticleField[] = [];
  return {
    host,
    canvas,
    motion,
    doc,
    win,
    frames,
    paints,
    observers: Observer.instances,
    mount() {
      const field = mountParticleField(host as unknown as HTMLElement);
      fields.push(field);
      return field;
    },
    step(milliseconds = 1000 / 60) {
      now += milliseconds;
      const callbacks = [...frames.values()];
      frames.clear();
      callbacks.forEach((callback) => callback(now));
    },
    restore() {
      fields.forEach((field) => field.destroy());
      for (const [key, descriptor] of originals) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

test('reduced motion produces a stable sculpture without an animation loop or audio-triggered repaints', () => {
  const fixture = harness(true);
  try {
    const field = fixture.mount();
    assert.equal(fixture.frames.size, 0);
    assert.equal(fixture.canvas.dataset.motion, 'static');
    assert.equal(fixture.canvas.attributes['aria-hidden'], 'true');
    const initial = fixture.paints.length;
    field.setActive(true);
    field.setAudioFeatures({ level: 1, low: 1, mid: 1, high: 1, onset: 1, voicing: 1 });
    fixture.host.emit('pointermove', { clientX: 0, clientY: 0, pointerType: 'mouse' });
    fixture.observers[0].callback();
    fixture.observers[0].callback();
    assert.equal(fixture.paints.length, initial);
    assert.equal(fixture.frames.size, 0);
    fixture.host.width = 450;
    fixture.observers[0].callback();
    assert.equal(
      fixture.paints.length,
      initial + 1,
      'a genuine layout change still gets one static repaint',
    );
    fixture.motion.matches = false;
    fixture.motion.emit('change');
    assert.equal(fixture.frames.size, 1);
    fixture.motion.matches = true;
    fixture.motion.emit('change');
    assert.equal(fixture.frames.size, 0);
  } finally {
    fixture.restore();
  }
});

test('visibility and destruction stop work and release observers/listeners/canvas ownership', () => {
  const fixture = harness();
  try {
    const field = fixture.mount();
    assert.equal(fixture.host.style.position, 'relative');
    assert.equal(fixture.frames.size, 1);
    fixture.doc.hidden = true;
    fixture.doc.emit('visibilitychange');
    assert.equal(fixture.frames.size, 0);
    const hidden = fixture.paints.length;
    fixture.step();
    assert.equal(fixture.paints.length, hidden);
    fixture.doc.hidden = false;
    fixture.doc.emit('visibilitychange');
    assert.equal(fixture.frames.size, 1);
    fixture.observers[1].callback([{ isIntersecting: false }]);
    assert.equal(fixture.frames.size, 0);
    fixture.observers[1].callback([{ isIntersecting: true }]);
    assert.equal(fixture.frames.size, 1);
    field.destroy();
    field.destroy();
    assert.equal(fixture.frames.size, 0);
    assert.equal(fixture.canvas.removed, true);
    assert.equal(fixture.host.style.position, '');
    assert.ok(fixture.observers.every((observer) => observer.disconnected));
    assert.equal(
      fixture.host.listenerCount +
        fixture.doc.listenerCount +
        fixture.win.listenerCount +
        fixture.motion.listenerCount,
      0,
    );
    const stopped = fixture.paints.length;
    const metadata = JSON.stringify(fixture.canvas.dataset);
    field.setActive(true);
    field.setAudioFeatures({ level: 1, low: 1, mid: 1, high: 1, onset: 1, voicing: 1 });
    field.resetView();
    field.setAutoRotate(true);
    fixture.step();
    assert.equal(fixture.paints.length, stopped);
    assert.equal(JSON.stringify(fixture.canvas.dataset), metadata);
  } finally {
    fixture.restore();
  }
});

function drivenPaint(features: AudioFeatures): Paint {
  const fixture = harness();
  try {
    const field = fixture.mount();
    field.setActive(true);
    for (let frame = 0; frame < 45; frame++) {
      field.setAudioFeatures(features);
      fixture.step();
    }
    const paint = fixture.paints.at(-1)!;
    assert.ok(paint.count > 5000);
    assert.ok(Number.isFinite(paint.sum));
    return { ...paint };
  } finally {
    fixture.restore();
  }
}

test('low and high PCM features drive different geometry rather than a shared volume-only pulse', () => {
  const low = drivenPaint({ level: 0.8, low: 0.9, mid: 0, high: 0, onset: 0, voicing: 0.7 });
  const high = drivenPaint({ level: 0.8, low: 0, mid: 0, high: 0.9, onset: 0, voicing: 0.1 });
  assert.notEqual(low.sum, high.sum);
  assert.ok(
    low.maxX - low.minX > (high.maxX - high.minX) * 1.04,
    'low-band energy changes the silhouette as well as brightness',
  );
});

test('stale audio features decay while ambient motion remains available', () => {
  const fixture = harness();
  try {
    const field = fixture.mount();
    field.setActive(true);
    for (let frame = 0; frame < 25; frame++) {
      field.setAudioFeatures({ level: 0.8, low: 0.5, mid: 0.6, high: 0.1, onset: 0, voicing: 0.7 });
      fixture.step();
    }
    assert.ok(Number(fixture.canvas.dataset.audioLevel) > 0.6);
    for (let frame = 0; frame < 120; frame++) fixture.step();
    assert.ok(Number(fixture.canvas.dataset.audioLevel) < 0.001);
    field.setActive(false);
    assert.equal(fixture.canvas.dataset.motion, 'ambient');
    assert.equal(fixture.frames.size, 1);
  } finally {
    fixture.restore();
  }
});

const pointer = (pointerId: number, clientX: number, clientY: number) => ({
  pointerId,
  clientX,
  clientY,
  button: 0,
  pointerType: 'mouse',
});

test('dragging rotates in two axes and releases pointer capture into bounded inertia', () => {
  const fixture = harness();
  try {
    const field = fixture.mount();
    field.setAutoRotate(false);
    const yaw = Number(fixture.canvas.dataset.rotationYaw),
      pitch = Number(fixture.canvas.dataset.rotationPitch);
    fixture.host.emit('pointerdown', pointer(7, 100, 100));
    assert.equal(fixture.host.focusCalls, 1);
    assert.equal(fixture.host.hasPointerCapture(7), true);
    assert.equal(fixture.canvas.dataset.dragging, 'true');
    fixture.step();
    fixture.host.emit('pointermove', pointer(7, 190, 140));
    fixture.step();
    const draggedYaw = Number(fixture.canvas.dataset.rotationYaw),
      draggedPitch = Number(fixture.canvas.dataset.rotationPitch);
    assert.ok(draggedYaw > yaw + 0.5 && draggedPitch > pitch + 0.2);
    fixture.host.emit('pointerup', pointer(99, 190, 140));
    assert.equal(
      fixture.host.hasPointerCapture(7),
      true,
      'foreign pointer cannot release the drag',
    );
    fixture.host.emit('pointerup', pointer(7, 190, 140));
    assert.equal(fixture.host.hasPointerCapture(7), false);
    assert.equal(fixture.canvas.dataset.dragging, 'false');
    assert.equal(fixture.host.style.cursor, 'grab');
    fixture.step(50);
    const moving = Number(fixture.canvas.dataset.rotationYaw);
    assert.ok(moving > draggedYaw);
    for (let frame = 0; frame < 120; frame++) fixture.step();
    const resting = Number(fixture.canvas.dataset.rotationYaw);
    for (let frame = 0; frame < 60; frame++) fixture.step();
    assert.ok(
      Number(fixture.canvas.dataset.rotationYaw) - resting < 0.002,
      'release spin decays instead of rotating forever',
    );
  } finally {
    fixture.restore();
  }
});

test('pointer cancellation and lost capture stop drag inertia immediately', () => {
  const fixture = harness();
  try {
    const field = fixture.mount();
    field.setAutoRotate(false);
    for (const kind of ['pointercancel', 'lostpointercapture']) {
      fixture.host.emit('pointerdown', pointer(3, 100, 100));
      fixture.step();
      fixture.host.emit('pointermove', pointer(3, 170, 145));
      fixture.step();
      if (kind === 'lostpointercapture') fixture.host.releasePointerCapture(3);
      else fixture.host.emit(kind, pointer(3, 170, 145));
      const yaw = fixture.canvas.dataset.rotationYaw;
      assert.equal(fixture.canvas.dataset.dragging, 'false');
      assert.equal(fixture.host.hasPointerCapture(3), false);
      for (let frame = 0; frame < 20; frame++) fixture.step();
      assert.equal(fixture.canvas.dataset.rotationYaw, yaw);
    }
  } finally {
    fixture.restore();
  }
});

test('keyboard and manual drag remain usable under reduced motion without starting a loop', () => {
  const fixture = harness(true);
  try {
    fixture.mount();
    const original = fixture.paints.at(-1)!.sum;
    let prevented = 0;
    const key = (value: string) =>
      fixture.host.emit('keydown', { key: value, preventDefault: () => prevented++ });
    key('ArrowRight');
    assert.notEqual(fixture.paints.at(-1)!.sum, original);
    assert.equal(fixture.frames.size, 0);
    for (let move = 0; move < 30; move++) key('ArrowDown');
    assert.equal(Number(fixture.canvas.dataset.rotationPitch), 1.4);
    key('Home');
    assert.equal(Number(fixture.canvas.dataset.rotationYaw), 0.46);
    assert.equal(Number(fixture.canvas.dataset.rotationPitch), -0.2);
    assert.equal(fixture.paints.at(-1)!.sum, original);
    key(' ');
    assert.equal(fixture.canvas.dataset.autoRotate, 'false');
    assert.ok(prevented > 0);
    fixture.host.emit('pointerdown', pointer(8, 100, 100));
    fixture.host.emit('pointermove', pointer(8, 150, 125));
    fixture.host.emit('pointerup', pointer(8, 150, 125));
    const dragged = fixture.paints.at(-1)!.sum;
    assert.notEqual(dragged, original);
    const paints = fixture.paints.length;
    fixture.step(500);
    assert.equal(fixture.paints.length, paints);
    assert.equal(fixture.frames.size, 0);
  } finally {
    fixture.restore();
  }
});

test('destroying an active drag restores existing accessibility attributes and inline styles', () => {
  const fixture = harness();
  try {
    fixture.host.style.position = 'absolute';
    fixture.host.style.cursor = 'crosshair';
    fixture.host.style.touchAction = 'auto';
    fixture.host.setAttribute('tabindex', '-1');
    fixture.host.setAttribute('role', 'img');
    fixture.host.setAttribute('aria-label', 'Original illustration');
    const field = fixture.mount();
    assert.equal(fixture.host.getAttribute('tabindex'), '0');
    assert.equal(fixture.host.getAttribute('role'), 'group');
    fixture.host.emit('pointerdown', pointer(6, 50, 60));
    field.destroy();
    assert.equal(fixture.host.pointerCaptures.size, 0);
    assert.equal(fixture.host.getAttribute('tabindex'), '-1');
    assert.equal(fixture.host.getAttribute('role'), 'img');
    assert.equal(fixture.host.getAttribute('aria-label'), 'Original illustration');
    assert.deepEqual(fixture.host.style, {
      position: 'absolute',
      cursor: 'crosshair',
      touchAction: 'auto',
    });
    assert.equal(fixture.host.listenerCount, 0);
    assert.equal(fixture.frames.size, 0);
  } finally {
    fixture.restore();
  }
});

test('unavailable drawing contexts leave no interactive host attributes or styles behind', () => {
  const fixture = harness(false, false);
  try {
    const initial = { ...fixture.host.style };
    fixture.mount();
    assert.deepEqual(fixture.host.style, initial);
    assert.equal(fixture.host.getAttribute('tabindex'), null);
    assert.equal(fixture.host.getAttribute('role'), null);
    assert.equal(fixture.host.getAttribute('aria-label'), null);
    assert.equal(fixture.host.listenerCount, 0);
    assert.equal(fixture.frames.size, 0);
    assert.equal(fixture.canvas.removed, true);
  } finally {
    fixture.restore();
  }
});
