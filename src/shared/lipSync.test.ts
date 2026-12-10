import test from 'node:test';
import assert from 'node:assert/strict';
import { computeAudioEnergy, computeCadenceLipSync, dampValue } from './lipSync';

test('dampValue smoothly converges without overshooting', () => {
  const next = dampValue(0, 1, 10, 0.016);
  assert.ok(next > 0 && next < 1);
  const settled = dampValue(0.99, 1, 20, 0.1);
  assert.ok(settled <= 1 && settled > 0.99);
});

test('computeAudioEnergy gates silence and normalizes speech peaks', () => {
  const silent = new Uint8Array(32).fill(5);
  assert.equal(computeAudioEnergy(silent), 0);

  const loud = new Uint8Array(32).fill(180);
  assert.equal(computeAudioEnergy(loud), 1);

  const medium = new Uint8Array(32).fill(70);
  const e = computeAudioEnergy(medium);
  assert.ok(e > 0.2 && e < 0.8);
});

test('computeCadenceLipSync returns 0 when silent and bounded value when speaking', () => {
  assert.equal(computeCadenceLipSync(1.2, false), 0);
  const val = computeCadenceLipSync(1.2, true);
  assert.ok(val >= 0 && val <= 1);
});
