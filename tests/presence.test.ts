import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readHumanMesh, withEyes } from '../apps/demo/presence/geometry.js';

const bytes = readFileSync('apps/demo/presence/assets/LeePerrySmith.glb');
const asset = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
test('skin renderer receives the intact indexed scan, UVs and normalized anatomical proportions', () => {
  const mesh = readHumanMesh(asset);
  assert.equal(mesh.positions.length / 3, 9279);
  assert.equal(mesh.indices.length, 53052);
  assert.equal(mesh.uv.length / 2, 9279);
  assert.ok(mesh.positions.every(Number.isFinite));
  assert.ok(mesh.positions.every((value) => Math.abs(value) < 1.1));
  assert.ok(mesh.uv.every((value) => value >= 0 && value <= 1));
  assert.ok(mesh.indices.every((index) => index < mesh.positions.length / 3));
});
test('fitted eyeballs preserve the intact scanned face and shoulders', () => {
  const original = readHumanMesh(asset),
    full = withEyes(original);
  assert.deepEqual(full.positions.slice(0, original.positions.length), original.positions);
  assert.deepEqual(full.indices.slice(0, original.indices.length), original.indices);
  assert.equal(full.materials.length, full.positions.length / 3);
  assert.ok(full.indices.every((index) => index < full.positions.length / 3));
  assert.ok(full.positions.length / 3 < 65536);
  assert.deepEqual([...new Set(full.materials)].sort(), [0,1]);
  assert.ok(full.positions.every(Number.isFinite));
  assert.ok(full.normals.every(Number.isFinite));
  assert.ok(original.positions.some((value,i)=>i%3===1&&value<-.90), 'original bust retains the scanned shoulders');
  const eyePositions = [...full.materials].flatMap((material,i) => material===1 ? [full.positions[i*3]] : []);
  assert.ok(eyePositions.some(x=>x<-.1)&&eyePositions.some(x=>x>.1));
  assert.throws(() => readHumanMesh(new ArrayBuffer(32)), /Invalid human mesh/);
});
