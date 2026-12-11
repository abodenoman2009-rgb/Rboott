import test from 'node:test';
import assert from 'node:assert/strict';
import {
  base64ToUint8Array,
  downsampleFloat32,
  fetchJsonWithWarmupRetry,
  isHtmlPayload,
  isWavBytes,
  normalizeBase64,
  parseSampleRateFromMime,
  pcmFloat32ToBase64,
  safeParseJsonText,
  uint8ToBase64,
  wrapPcm16ToWavBytes,
} from './safeCodec';

test('normalizeBase64 handles URL-safe chars, whitespace, data URIs, and missing padding', () => {
  const bytes = new Uint8Array([72, 101, 108, 108, 111, 251, 255]); // triggers + and / in base64
  const std = uint8ToBase64(bytes);
  const urlSafeNoPad = std.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const withNoise = `data:audio/pcm;base64,\n  ${urlSafeNoPad.slice(0, 4)} ${urlSafeNoPad.slice(4)}\r\n`;

  const decoded = base64ToUint8Array(withNoise);
  assert.deepEqual(Array.from(decoded), Array.from(bytes));
  assert.equal(normalizeBase64('   '), '');
});

test('safeParseJsonText handles valid JSON, BOM, HTML error pages, and empty responses', () => {
  const valid = safeParseJsonText<{ reply: string }>('\uFEFF {"reply":"مرحباً"} ');
  assert.equal(valid.ok, true);
  if (valid.ok) assert.equal(valid.data.reply, 'مرحباً');

  const html = safeParseJsonText('<!doctype html><html><body>502 Bad Gateway</body></html>', 'text/html');
  assert.equal(html.ok, false);
  if (!html.ok) assert.equal(html.isHtml, true);
  assert.equal(isHtmlPayload('<title>Starting Server...</title>'), true);

  const empty = safeParseJsonText('   ');
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.isHtml, false);
});

test('wrapPcm16ToWavBytes prepends a valid 44-byte RIFF/WAVE header without double wrapping', () => {
  const rawPcm = new Uint8Array(400);
  const wav = wrapPcm16ToWavBytes(rawPcm, 24000);
  assert.equal(wav.byteLength, 444);
  assert.equal(isWavBytes(wav), true);
  assert.equal(parseSampleRateFromMime('audio/L16;codec=pcm;rate=24000'), 24000);

  // Already a WAV -> should not wrap again
  const wavAgain = wrapPcm16ToWavBytes(wav, 24000);
  assert.equal(wavAgain.byteLength, 444);
});

test('downsampleFloat32 converts 48kHz buffers cleanly to 16kHz and encodes to Base64', () => {
  const input = new Float32Array(480);
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((i / 480) * Math.PI * 2) * 0.5;
  }
  const down = downsampleFloat32(input, 48000, 16000);
  assert.equal(down.length, 160);
  const b64 = pcmFloat32ToBase64(down);
  const decodedBytes = base64ToUint8Array(b64);
  assert.equal(decodedBytes.byteLength, 320);
});

test('fetchJsonWithWarmupRetry retries HTML warmup responses and succeeds on subsequent JSON', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) {
      return new Response('<!doctype html><html><title>Starting Server...</title></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    return new Response(JSON.stringify({ ok: true, hasApiKey: true }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const result = await fetchJsonWithWarmupRetry<{ ok: boolean; hasApiKey: boolean }>(
      '/api/health',
      { maxRetries: 2, retryDelayMs: 10 }
    );
    assert.equal(calls, 2);
    assert.equal(result.ok, true);
    assert.equal(result.data?.hasApiKey, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchJsonWithWarmupRetry does not retry non-warmup missing GEMINI_API_KEY 503 JSON', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        error: 'مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مُعد على الخادم.',
      }),
      {
        status: 503,
        headers: { 'content-type': 'application/json' },
      }
    );
  }) as typeof fetch;

  try {
    const result = await fetchJsonWithWarmupRetry('/api/chat', {
      method: 'POST',
      maxRetries: 2,
      retryDelayMs: 10,
    });
    assert.equal(calls, 1);
    assert.equal(result.ok, false);
    assert.equal(result.status, 503);
    assert.equal(result.isHtmlError, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('fetchJsonWithWarmupRetry invokes onWarmupRetry and recovers after 502/503 HTML startup pages', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  let warmupSignals = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls <= 3) {
      return new Response('<!doctype html><html><body>503 Service Unavailable</body></html>', {
        status: 503,
        headers: { 'content-type': 'text/html' },
      });
    }
    return new Response(JSON.stringify({ reply: 'أهلاً بك!' }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const result = await fetchJsonWithWarmupRetry<{ reply: string }>('/api/chat', {
      method: 'POST',
      maxRetries: 4,
      retryDelayMs: 5,
      onWarmupRetry: () => {
        warmupSignals += 1;
      },
    });
    assert.equal(calls, 4);
    assert.equal(warmupSignals, 3);
    assert.equal(result.ok, true);
    assert.equal(result.data?.reply, 'أهلاً بك!');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

