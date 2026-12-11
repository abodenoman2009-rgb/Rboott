/**
 * Shared encoding, safe JSON parsing, PCM/WAV helpers, and audio resampling
 * designed to prevent WebKit/Safari "The string did not match the expected pattern."
 * errors across Base64 decoding, HTTP error payloads, and AudioContext sample rates.
 */

export function normalizeBase64(input: string): string {
  const cleaned = input
    .replace(/^data:[^;,]+;base64,/i, '')
    .replace(/[\r\n\s]+/g, '')
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  if (!cleaned) return '';
  const padLen = cleaned.length % 4;
  if (padLen === 0) return cleaned;
  if (padLen === 1) {
    throw new Error('بيانات الصوت المستلمة غير صالحة (Invalid Base64 length).');
  }
  return cleaned + '='.repeat(4 - padLen);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const normalized = normalizeBase64(base64);
  if (!normalized) return new Uint8Array(0);
  const binary = atob(normalized);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function uint8ToBase64(bytes: Uint8Array): string {
  if (bytes.length === 0) return '';
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export function pcm16Base64ToFloat32(base64: string): Float32Array {
  const bytes = base64ToUint8Array(base64);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  if (sampleCount === 0) return new Float32Array(0);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export function downsampleFloat32(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate = 16000
): Float32Array {
  if (!inputSampleRate || inputSampleRate === targetSampleRate || input.length === 0) {
    return input;
  }
  if (inputSampleRate < targetSampleRate) {
    // Linear upsample fallback if a browser uses < 16kHz
    const ratio = inputSampleRate / targetSampleRate;
    const outLen = Math.max(1, Math.round(input.length / ratio));
    const output = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i * ratio;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = input[Math.min(idx, input.length - 1)];
      const s1 = input[Math.min(idx + 1, input.length - 1)];
      output[i] = s0 + (s1 - s0) * frac;
    }
    return output;
  }

  const ratio = inputSampleRate / targetSampleRate;
  const outLen = Math.floor(input.length / ratio);
  const output = new Float32Array(outLen);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outLen) {
    const nextOffsetBuffer = Math.round((offsetResult + 1) * ratio);
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer && i < input.length; i++) {
      accum += input[i];
      count++;
    }
    output[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult++;
    offsetBuffer = nextOffsetBuffer;
  }
  return output;
}

export function pcmFloat32ToBase64(float32: Float32Array): string {
  const pcm16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  return uint8ToBase64(new Uint8Array(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength));
}

export function isWavBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  );
}

export function wrapPcm16ToWavBytes(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  numChannels = 1,
  bitsPerSample = 16
): Uint8Array {
  if (isWavBytes(pcmBytes)) return pcmBytes;
  const header = new ArrayBuffer(44);
  const view = new DataView(header);
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const dataSize = pcmBytes.byteLength;

  // RIFF chunk descriptor
  view.setUint32(0, 0x52494646, false); // "RIFF"
  view.setUint32(4, 36 + dataSize, true);
  view.setUint32(8, 0x57415645, false); // "WAVE"
  // fmt sub-chunk
  view.setUint32(12, 0x666d7420, false); // "fmt "
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // AudioFormat = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  // data sub-chunk
  view.setUint32(36, 0x64617461, false); // "data"
  view.setUint32(40, dataSize, true);

  const combined = new Uint8Array(44 + dataSize);
  combined.set(new Uint8Array(header), 0);
  combined.set(pcmBytes, 44);
  return combined;
}

export function parseSampleRateFromMime(mimeType?: string, fallback = 24000): number {
  if (!mimeType) return fallback;
  const match = mimeType.match(/rate=(\d+)/i);
  if (!match) return fallback;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000 ? parsed : fallback;
}

export function isHtmlPayload(rawText: string, contentType?: string | null): boolean {
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html') || ct.includes('application/xhtml+xml')) {
    return true;
  }
  const cleaned = rawText.replace(/^\uFEFF/, '').trimStart().toLowerCase();
  return (
    cleaned.startsWith('<!doctype') ||
    cleaned.startsWith('<html') ||
    cleaned.startsWith('<head') ||
    cleaned.startsWith('<body') ||
    cleaned.startsWith('<')
  );
}

export function safeParseJsonText<T>(
  rawText: string,
  contentType?: string | null
): { ok: true; data: T } | { ok: false; error: string; isHtml: boolean } {
  const cleaned = rawText.replace(/^\uFEFF/, '').trim();
  if (!cleaned) {
    return { ok: false, error: 'استجابة فارغة من الخادم.', isHtml: false };
  }
  if (isHtmlPayload(cleaned, contentType)) {
    return {
      ok: false,
      error: 'استجاب الخادم بصفحة ويب (HTML) غير متوقعة بدلاً من بيانات JSON.',
      isHtml: true,
    };
  }
  try {
    return { ok: true, data: JSON.parse(cleaned) as T };
  } catch {
    return {
      ok: false,
      error: 'تعذر قراءة صيغة البيانات المستلمة من الخادم.',
      isHtml: false,
    };
  }
}

export async function safeParseResponseJson<T>(
  res: Response
): Promise<{
  ok: boolean;
  status: number;
  data: T | null;
  errorMessage: string | null;
  isHtmlError?: boolean;
  isWarmupError?: boolean;
}> {
  let rawText = '';
  const contentType = res.headers?.get?.('content-type') || '';
  try {
    rawText = await res.text();
  } catch {
    return {
      ok: false,
      status: res.status,
      data: null,
      errorMessage: 'انقطع الاتصال أثناء قراءة استجابة الخادم.',
    };
  }

  const parsed = safeParseJsonText<T & { error?: string }>(rawText, contentType);
  if (!parsed.ok) {
    if (parsed.isHtml) {
      const isWarmup =
        /Starting Server|Please wait while your application starts|Application is starting|Service Unavailable|Bad Gateway|Gateway Timeout/i.test(
          rawText
        ) ||
        res.status === 502 ||
        res.status === 503 ||
        res.status === 504;
      return {
        ok: false,
        status: res.status,
        data: null,
        isHtmlError: true,
        isWarmupError: isWarmup,
        errorMessage: isWarmup
          ? 'الخادم ما زال قيد التشغيل والتجهيز. انتظر بضع ثوانٍ ثم اضغط إعادة المحاولة.'
          : `استجاب الخادم بصفحة HTML بدلاً من JSON (${res.status}). تأكد من تشغيل مسار /api على الخادم.`,
      };
    }
    return {
      ok: false,
      status: res.status,
      data: null,
      isHtmlError: false,
      isWarmupError: false,
      errorMessage:
        res.status >= 500
          ? `خطأ مؤقت في الخادم (${res.status}). حاول مرة أخرى.`
          : res.status === 404
            ? 'نقطة الاتصال المطلوبة غير متوفرة على الخادم (404).'
            : `${parsed.error} (${res.status})`,
    };
  }

  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      data: parsed.data,
      isHtmlError: false,
      isWarmupError: false,
      errorMessage:
        (typeof parsed.data?.error === 'string' && parsed.data.error.trim()) ||
        `تعذر إكمال الطلب (${res.status}).`,
    };
  }

  return {
    ok: true,
    status: res.status,
    data: parsed.data,
    errorMessage: null,
    isHtmlError: false,
    isWarmupError: false,
  };
}

export function isMissingApiKeyError(status: number, errorMessage: string | null): boolean {
  return status === 503 && Boolean(errorMessage && /GEMINI_API_KEY|Secrets/i.test(errorMessage));
}

export async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function fetchJsonWithWarmupRetry<T>(
  input: RequestInfo | URL,
  init: RequestInit & {
    timeoutMs?: number;
    maxRetries?: number;
    retryDelayMs?: number;
    onWarmupRetry?: () => void;
  } = {},
  parentSignal?: AbortSignal
): Promise<{
  ok: boolean;
  status: number;
  data: T | null;
  errorMessage: string | null;
  isHtmlError?: boolean;
  isWarmupError?: boolean;
}> {
  const {
    timeoutMs = 22_000,
    maxRetries = 2,
    retryDelayMs = 1100,
    onWarmupRetry,
    ...fetchInit
  } = init;
  let lastResult: {
    ok: boolean;
    status: number;
    data: T | null;
    errorMessage: string | null;
    isHtmlError?: boolean;
    isWarmupError?: boolean;
  } = {
    ok: false,
    status: 0,
    data: null,
    errorMessage: 'تعذر الاتصال بالخادم.',
    isHtmlError: false,
    isWarmupError: false,
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (parentSignal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const ctrl = new AbortController();
    const onParentAbort = () => ctrl.abort(parentSignal?.reason);
    parentSignal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = setTimeout(() => ctrl.abort(new Error('timeout')), timeoutMs);

    try {
      const res = await fetch(input, { ...fetchInit, signal: ctrl.signal });
      const parsed = await safeParseResponseJson<T>(res);
      lastResult = parsed;

      if (parsed.ok) {
        return parsed;
      }

      if (isMissingApiKeyError(parsed.status, parsed.errorMessage)) {
        return parsed;
      }

      const shouldRetry =
        attempt < maxRetries &&
        (Boolean(parsed.isHtmlError) ||
          parsed.status === 502 ||
          parsed.status === 503 ||
          parsed.status === 504);

      if (!shouldRetry) {
        return parsed;
      }
      if (parsed.isHtmlError || parsed.isWarmupError) {
        onWarmupRetry?.();
      }
    } catch (err) {
      if (parentSignal?.aborted) {
        throw err;
      }
      if (attempt >= maxRetries) {
        throw err;
      }
    } finally {
      clearTimeout(timer);
      parentSignal?.removeEventListener('abort', onParentAbort);
    }

    const delayMs = Math.min(2500, retryDelayMs * (attempt + 1));
    await sleepWithAbort(delayMs, parentSignal);
  }

  return lastResult;
}

