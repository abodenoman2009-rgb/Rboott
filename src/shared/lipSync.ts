export function dampValue(current: number, target: number, lambda: number, dt: number): number {
  const clampedDt = Math.min(Math.max(dt, 0), 0.1);
  return current + (target - current) * (1 - Math.exp(-lambda * clampedDt));
}

export function computeAudioEnergy(bins: Uint8Array): number {
  if (!bins || bins.length === 0) return 0;
  // Focus on speech vocal formants (roughly lower-mid frequency bins)
  const count = Math.min(bins.length, 32);
  let sum = 0;
  for (let i = 1; i < count; i++) {
    sum += bins[i];
  }
  const avg = sum / Math.max(1, count - 1);
  // Normalize 0..255 -> 0..1 with slight noise gate
  const normalized = Math.max(0, (avg - 14) / 110);
  return Math.min(1, normalized);
}

export function computeCadenceLipSync(elapsedSec: number, isSpeaking: boolean): number {
  if (!isSpeaking) return 0;
  const syllable = Math.abs(Math.sin(elapsedSec * 14.5)) * 0.65;
  const micro = Math.abs(Math.sin(elapsedSec * 23.0 + 1.1)) * 0.35;
  return Math.min(1, syllable + micro);
}
