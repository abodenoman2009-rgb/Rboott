import 'dotenv/config';
import dns from 'node:dns/promises';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import express, { type Request, type Response, type NextFunction } from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  Behavior,
  GoogleGenAI,
  InteractionStatus,
  Modality,
  ThinkingLevel,
  Type,
  type FunctionDeclaration,
  type LiveServerMessage,
} from '@google/genai';
import {
  ARABIC_DIALECTS,
  LANGUAGES_CATALOG,
  getVoicePreset,
} from './src/shared/catalog.ts';
import { shouldTriggerWebSearch } from './src/shared/commands.ts';
import { createMetaTagStripper, sanitizeTextForSpeech } from './src/shared/streamingMeta.ts';
import {
  base64ToUint8Array,
  isWavBytes,
  parseSampleRateFromMime,
  uint8ToBase64,
  wrapPcm16ToWavBytes,
} from './src/shared/safeCodec.ts';
import type {
  AnimationState,
  ArabicDialectId,
  EmotionState,
  LanguageId,
  NetworkTier,
  SearchSource,
  UserSettings,
  VoiceId,
} from './src/shared/types.ts';
import {
  extractSafeMemoryCandidate,
} from './src/shared/privacyFilter.ts';
import {
  optionalAuth,
  requireAuth,
  type AuthRequest,
} from './src/middleware/auth.ts';
import {
  buildBrainContextForUser,
  clearAllConversationsSql,
  deleteConversationSql,
  deleteKnowledgeEntrySql,
  deleteUserMemorySql,
  getConversationMessagesSql,
  getOrCreateSqlUser,
  listConversationsSql,
  listKnowledgeEntriesSql,
  listSearchLogsSql,
  listUserMemoriesSql,
  normalizeSearchQuery,
  recordSearchLogSql,
  saveKnowledgeEntrySql,
  saveUserMemoryFactSql,
  updateUserPreferencesSql,
  upsertConversationExchangeSql,
} from './src/db/repository.ts';
import { checkSqlHealth, closePool } from './src/db/index.ts';

const PORT = Number(process.env.PORT || 3000);
function getGeminiApiKey(): string {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.API_KEY ||
    ''
  ).trim();
}

let cachedGeminiKey = '';
let cachedDefaultAi: GoogleGenAI | null = null;
let cachedV1BetaAi: GoogleGenAI | null = null;

function getAiClients(): {
  apiKey: string;
  ai: GoogleGenAI;
  ttsAi: GoogleGenAI;
  transcribeAi: GoogleGenAI;
  liveAi: GoogleGenAI;
} | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  if (apiKey !== cachedGeminiKey || !cachedDefaultAi || !cachedV1BetaAi) {
    cachedGeminiKey = apiKey;
    cachedDefaultAi = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
    // Dedicated v1beta client for Gemini 3.8 TTS, Gemini 3.5 Transcribe, and Gemini 4 Live API
    cachedV1BetaAi = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: { 'User-Agent': 'aistudio-build' },
      },
    });
  }
  return {
    apiKey,
    ai: cachedDefaultAi,
    ttsAi: cachedV1BetaAi,
    transcribeAi: cachedV1BetaAi,
    liveAi: cachedV1BetaAi,
  };
}

function getFallbackVoiceName(voiceName: string): string {
  if (voiceName === 'Leda') return 'Kore';
  if (voiceName === 'Orus') return 'Fenrir';
  return 'Zephyr';
}

const VALID_ANIMATIONS = new Set<AnimationState>([
  'idle',
  'walking',
  'running',
  'sitting',
  'standing',
  'dancing',
  'waving',
  'laughing',
  'thinking',
  'listening',
  'talking',
  'searching',
  'sleeping',
  'happy',
  'sad',
  'surprised',
  'error',
]);

const VALID_EMOTIONS = new Set<EmotionState>([
  'neutral',
  'happy',
  'laughing',
  'thinking',
  'listening',
  'talking',
  'searching',
  'sleeping',
  'sad',
  'surprised',
  'error',
]);

// --- Security: Per-IP Sliding-Window Rate Limiter ---
const rateBucket = new Map<string, { count: number; resetAt: number }>();

// --- Bounded TTL LRU Caches for Ultra-Low-Latency TTS & Repeated Search Queries ---
class BoundedTtlCache<T> {
  private readonly store = new Map<string, { value: T; expiresAt: number }>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;

  constructor(maxEntries: number, ttlMs: number) {
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
  }

  get(key: string): T | null {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    this.store.delete(key);
    this.store.set(key, entry);
    return entry.value;
  }

  set(key: string, value: T): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey) this.store.delete(oldestKey);
    }
    this.store.set(key, { value, expiresAt: Date.now() + this.ttlMs });
  }
}

const ttsAudioCache = new BoundedTtlCache<{
  audioBase64: string;
  mimeType: string;
  voiceName: string;
}>(60, 30 * 60_000);

const webSearchCache = new BoundedTtlCache<{
  reply: string;
  animation: AnimationState;
  emotion: EmotionState;
  sources: SearchSource[];
}>(35, 8 * 60_000);

// --- Fast-Failover Circuit Breaker for High-Demand Upstream Spikes ---
let hydrogenCoolUntil = 0;

function rateLimitApi(req: Request, res: Response, next: NextFunction) {
  if (req.path === '/api/health') {
    next();
    return;
  }
  const ip = req.ip || req.socket.remoteAddress || 'local';
  const now = Date.now();
  const entry = rateBucket.get(ip);
  if (!entry || now > entry.resetAt) {
    rateBucket.set(ip, { count: 1, resetAt: now + 60_000 });
    next();
    return;
  }
  if (entry.count >= 120) {
    const retrySec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    res.setHeader('Retry-After', String(retrySec));
    res.status(429).json({
      error: 'تم تجاوز معدل الطلبات المسموح مؤقتاً. انتظر بضع ثوانٍ ثم أعد المحاولة.',
    });
    return;
  }
  entry.count += 1;
  next();
}

// Periodically prune expired rate-limit entries to keep memory flat
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of rateBucket.entries()) {
    if (now > entry.resetAt) rateBucket.delete(ip);
  }
}, 120_000).unref();

// --- Security: SSRF-Safe Public Webpage Reader ---
function isPrivateOrLocalIp(ip: string): boolean {
  const cleaned = ip.replace(/^::ffff:/i, '');
  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    if (parts[0] === 127 || parts[0] === 10 || parts[0] === 0) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    return false;
  }
  if (net.isIPv6(cleaned)) {
    const lower = cleaned.toLowerCase();
    return (
      lower === '::1' ||
      lower.startsWith('fe80:') ||
      lower.startsWith('fc') ||
      lower.startsWith('fd')
    );
  }
  return true;
}

async function fetchPublicPageSummary(rawUrl: string): Promise<{
  ok: boolean;
  url: string;
  title?: string;
  excerpt?: string;
  error?: string;
}> {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, url: rawUrl, error: 'Only HTTP/HTTPS public URLs are allowed.' };
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      (net.isIP(host) && isPrivateOrLocalIp(host))
    ) {
      return { ok: false, url: rawUrl, error: 'Private or local addresses are blocked.' };
    }

    const resolved = await dns.lookup(host, { all: true }).catch(() => []);
    if (resolved.length === 0 || resolved.some((r) => isPrivateOrLocalIp(r.address))) {
      return { ok: false, url: rawUrl, error: 'Host resolves to a restricted network address.' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4500);
    const resp = await fetch(parsed.toString(), {
      method: 'GET',
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': 'RoboBabyAI-WebReader/1.0 (+public-read)',
        Accept: 'text/html, text/plain;q=0.9',
      },
    }).finally(() => clearTimeout(timer));

    if (!resp.ok) {
      return {
        ok: false,
        url: parsed.toString(),
        error: `Page returned HTTP ${resp.status} (access restricted or unavailable).`,
      };
    }

    const ctype = resp.headers.get('content-type') || '';
    if (!/(text\/html|text\/plain|application\/xhtml)/i.test(ctype)) {
      return { ok: false, url: parsed.toString(), error: 'Unsupported non-text content type.' };
    }

    const rawHtml = (await resp.text()).slice(0, 120_000);
    const titleMatch = rawHtml.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const title = titleMatch ? titleMatch[1].replace(/\s+/g, ' ').trim().slice(0, 160) : parsed.hostname;
    const textOnly = rawHtml
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 2600);

    if (!textOnly) {
      return { ok: false, url: parsed.toString(), error: 'No readable public text extracted.' };
    }
    return { ok: true, url: parsed.toString(), title, excerpt: textOnly };
  } catch (err) {
    return {
      ok: false,
      url: rawUrl,
      error: err instanceof Error ? err.message : 'Unable to reach public page.',
    };
  }
}

const fetchPublicPageTool: FunctionDeclaration = {
  name: 'fetchPublicPage',
  description:
    'Read publicly accessible text content from a specific http/https URL when a user asks to inspect, summarize, or compare a public web page.',
  parameters: {
    type: Type.OBJECT,
    properties: {
      url: {
        type: Type.STRING,
        description: 'The full public http:// or https:// URL to fetch.',
      },
    },
    required: ['url'],
  },
};

function safeLogError(label: string, error: unknown) {
  const raw = error instanceof Error ? error.message : String(error ?? 'Unknown error');
  // Redact any accidental API key pattern before logging
  const sanitized = raw.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED_KEY]');
  console.error(label, sanitized.slice(0, 400));
}

function buildSystemInstruction(
  language: LanguageId,
  dialect: ArabicDialectId,
  autoDetectLang: boolean,
  usedSearch: boolean,
  hasImage: boolean,
  contextSummary = '',
  networkTier: NetworkTier = 'fast',
  searchFallbackUnavailable = false,
  brainContext?: {
    memoryBlock?: string;
    knowledgeBlock?: string;
    activeContextBlock?: string;
  }
): string {
  const dialectInfo =
    ARABIC_DIALECTS.find((d) => d.id === dialect) ?? ARABIC_DIALECTS[0];
  const langInfo =
    LANGUAGES_CATALOG.find((l) => l.id === language) ?? LANGUAGES_CATALOG[0];

  const langDirective =
    autoDetectLang || language === 'auto'
      ? 'Automatically detect the user’s language and reply in that exact language.'
      : `Reply in ${langInfo.labelEn} (${langInfo.labelAr}).`;

  const dialectDirective =
    language === 'en' || language === 'fr' || language === 'es' || language === 'de'
      ? ''
      : `Arabic Dialect Rule: ${dialectInfo.promptHint} Understand unstructured, colloquial, or speech-to-text fragmented Arabic effortlessly (Yemeni Sanaani/Adeni/Taizi, Saudi, Egyptian, Gulf, Levantine, Iraqi, Moroccan, or MSA) and reply naturally in the matching tone.`;

  const searchDirective = searchFallbackUnavailable
    ? 'Live Web Search could not be reached for this turn. Briefly inform the user that live web search is temporarily unavailable right now, answer cautiously from general knowledge if appropriate, and NEVER invent URLs or claim live lookup.'
    : usedSearch
      ? 'Live Web Search Grounding IS ACTIVE for this request. Summarize real search findings clearly and concisely, compare key facts when helpful, explicitly distinguish confirmed facts from uncertain claims, and NEVER claim to have opened a blocked/private page or invent URLs.'
      : 'No live web search was invoked for this turn; answer directly from your verified knowledge and saved references, explicitly note uncertainty instead of guessing facts/numbers, and never claim you browsed a live webpage if you did not.';

  const imageDirective = hasImage
    ? 'The user attached an image. Analyze the visual details accurately, describe what matters, and answer their question directly based on what is actually visible in the image.'
    : '';

  const memoryDirective = [
    brainContext?.activeContextBlock,
    contextSummary ? `Earlier session context summary (for continuity): ${contextSummary}` : '',
    brainContext?.memoryBlock,
    brainContext?.knowledgeBlock,
  ]
    .filter(Boolean)
    .join('\n');

  const brevityDirective =
    networkTier === 'slow'
      ? 'Network is currently slow: keep your spoken-friendly response ultra-concise, direct, and crisp (2-4 short sentences).'
      : 'Keep responses crisp, natural, spoken-friendly, and insightful — lead immediately with the direct answer so voice playback starts naturally without filler.';

  return [
    'You are the intelligent 3D AI Companion in Robo Baby AI — a warm, witty, sharp, and genuinely helpful personal companion living on screen.',
    'Style, Comprehension & Accuracy Rules:',
    '- Answer directly and insightfully with varied, natural phrasing (NEVER repeat generic canned greetings or robotic openings).',
    '- Connect short follow-ups ("نعم", "لا", "لماذا", "وضح", "كمل", "كم؟") directly to the active topic and prior turn.',
    '- If a request is genuinely ambiguous or missing critical detail, ask one short friendly clarifying question instead of guessing.',
    '- Never fabricate facts, URLs, prices, or past events; distinguish verified facts from estimates.',
    brevityDirective,
    langDirective,
    dialectDirective,
    searchDirective,
    imageDirective,
    memoryDirective,
    'At the very end of your response, on a new line, output strictly one metadata tag in this exact format so the 3D companion animates and expresses his face accurately:',
    '[ROBO_META:{"animation":"talking","emotion":"happy","detectedLanguage":"ar","detectedDialect":"auto"}]',
    'Allowed animations: idle, walking, running, sitting, standing, dancing, waving, laughing, thinking, listening, talking, searching, sleeping, happy, sad, surprised, error.',
    'Allowed emotions: neutral, happy, laughing, thinking, listening, talking, searching, sleeping, sad, surprised, error.',
  ]
    .filter(Boolean)
    .join('\n');
}

function extractMetaAndCleanReply(rawText: string): {
  reply: string;
  animation: AnimationState;
  emotion: EmotionState;
  detectedLanguage?: string;
  detectedDialect?: string;
} {
  const match = rawText.match(/\[ROBO_META:(\{[\s\S]*?\})\]\s*$/);
  let reply = rawText;
  let animation: AnimationState = 'talking';
  let emotion: EmotionState = 'happy';
  let detectedLanguage: string | undefined;
  let detectedDialect: string | undefined;

  if (match) {
    reply = rawText.slice(0, match.index).trim();
    try {
      const parsed = JSON.parse(match[1]) as {
        animation?: string;
        emotion?: string;
        detectedLanguage?: string;
        detectedDialect?: string;
      };
      if (parsed.animation && VALID_ANIMATIONS.has(parsed.animation as AnimationState)) {
        animation = parsed.animation as AnimationState;
      }
      if (parsed.emotion && VALID_EMOTIONS.has(parsed.emotion as EmotionState)) {
        emotion = parsed.emotion as EmotionState;
      }
      detectedLanguage = parsed.detectedLanguage;
      detectedDialect = parsed.detectedDialect;
    } catch {
      // Fallback to defaults if JSON tag was malformed
    }
  }

  return { reply: reply.trim(), animation, emotion, detectedLanguage, detectedDialect };
}

function formatGeminiError(error: unknown): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  let code = 500;
  let innerMsg = raw;

  try {
    const parsed = JSON.parse(raw) as { error?: { code?: number; message?: string } };
    if (parsed?.error?.code) code = parsed.error.code;
    if (parsed?.error?.message) innerMsg = parsed.error.message;
  } catch {
    const match = raw.match(/\b(400|403|404|429|503)\b/);
    if (match) code = Number(match[1]);
  }

  if (code === 429 || /RESOURCE_EXHAUSTED|quota/i.test(innerMsg)) {
    return {
      status: 429,
      message:
        'تم الوصول إلى الحد المؤقت لطلبات الذكاء الاصطناعي (Quota). يمكنك المحاولة بعد قليل أو استخدام مفتاح حساب مدفوع من إعدادات Secrets.',
    };
  }
  if (code === 503 || /UNAVAILABLE|high demand/i.test(innerMsg)) {
    return {
      status: 503,
      message: 'الخدمة تشهد ضغطاً مؤقتاً الآن. يرجى إعادة المحاولة خلال ثوانٍ.',
    };
  }
  if (code === 403 || /API_KEY_INVALID|PERMISSION_DENIED|API key not valid/i.test(innerMsg)) {
    return {
      status: code === 400 ? 403 : code,
      message: 'تعذر التحقق من مفتاح الخدمة في إعدادات الخادم (Settings > Secrets).',
    };
  }
  if (code === 400) {
    return {
      status: 400,
      message: 'تعذر معالجة صيغة الطلب لدى مزود الذكاء الاصطناعي. تأكد من صحة المدخلات وحاول مجدداً.',
    };
  }

  return {
    status: code >= 400 && code < 600 ? code : 500,
    message: 'تعذر إتمام الطلب حالياً. حاول مرة أخرى.',
  };
}

function isRetryableUpstreamError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  return /\b(429|503)\b|RESOURCE_EXHAUSTED|UNAVAILABLE|high demand/i.test(raw);
}

function extractGroundingSources(
  groundingChunks: Array<{ web?: { uri?: string; title?: string } }> | undefined
): SearchSource[] {
  const seenUrls = new Set<string>();
  const sources: SearchSource[] = [];
  for (const chunk of groundingChunks ?? []) {
    const uri = chunk.web?.uri;
    const title = chunk.web?.title || uri;
    if (uri && /^https?:\/\//i.test(uri) && !seenUrls.has(uri)) {
      seenUrls.add(uri);
      sources.push({ title: title ?? uri, url: uri });
    }
  }
  return sources.slice(0, 8);
}

function writeSseEvent(res: Response, event: string, data: unknown) {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function sanitizeHostHeader(rawHost: string | string[] | undefined): string {
  const first = Array.isArray(rawHost) ? rawHost[0] : rawHost;
  const cleaned = (first || 'localhost').split(',')[0].trim();
  return cleaned || 'localhost';
}

function sanitizeChatHistory(
  history: unknown
): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  if (!Array.isArray(history)) return [];
  const normalized: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const item of history.slice(-14)) {
    if (!item || typeof item !== 'object') continue;
    const rawText = String((item as { text?: unknown }).text ?? '').trim();
    if (!rawText) continue;
    const role: 'user' | 'model' =
      (item as { role?: unknown }).role === 'assistant' ? 'model' : 'user';
    const textSlice = rawText.slice(0, 1500);
    if (normalized.length === 0 && role === 'model') {
      continue;
    }
    const prev = normalized[normalized.length - 1];
    if (prev && prev.role === role) {
      prev.parts[0].text = `${prev.parts[0].text}\n${textSlice}`.slice(0, 2000);
    } else {
      normalized.push({
        role,
        parts: [{ text: textSlice }],
      });
    }
  }
  // Ensure history ends with a model turn before appending the current user turn
  while (normalized.length > 0 && normalized[normalized.length - 1].role === 'user') {
    normalized.pop();
  }
  return normalized;
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Explicit CORS / preflight support on API routes so iOS/embedded WebViews never fail preflight
  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '16mb' }));
  app.use('/api', rateLimitApi);

  app.get('/api/health', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    const dbReady = await checkSqlHealth().catch(() => false);
    res.json({
      ok: true,
      hasApiKey: Boolean(getGeminiApiKey()),
      dbReady,
      timestamp: Date.now(),
    });
  });

  // --- Protected PostgreSQL Memory, Knowledge, Preferences & Search History Routes ---
  app.get('/api/preferences', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const userRow = await getOrCreateSqlUser(uid, email, req.user!.name);
      res.json({
        settings: userRow.settingsJson,
        saveMemory: userRow.saveMemory,
        persona: userRow.persona === 'man' ? 'man' : 'kid',
      });
    } catch (error: unknown) {
      safeLogError('Preferences GET error:', error);
      res.status(500).json({ error: 'تعذر تحميل التفضيلات.' });
    }
  });

  app.put('/api/preferences', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const { settings, saveMemory, persona } = req.body as {
        settings?: UserSettings;
        saveMemory?: boolean;
        persona?: string;
      };
      const updated = await updateUserPreferencesSql({
        uid,
        email,
        displayName: req.user!.name,
        settings,
        saveMemory,
        persona,
      });
      res.json({
        settings: updated.settingsJson,
        saveMemory: updated.saveMemory,
        persona: updated.persona,
      });
    } catch (error: unknown) {
      safeLogError('Preferences PUT error:', error);
      res.status(500).json({ error: 'تعذر حفظ التفضيلات.' });
    }
  });

  app.get('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
    try {
      const items = await listConversationsSql(req.user!.uid);
      res.json({ conversations: items });
    } catch (error: unknown) {
      safeLogError('Conversations GET error:', error);
      res.status(500).json({ error: 'تعذر جلب المحادثات.' });
    }
  });

  app.get('/api/conversations/:id/messages', requireAuth, async (req: AuthRequest, res) => {
    try {
      const items = await getConversationMessagesSql(req.user!.uid, String(req.params.id || ''));
      res.json({ messages: items });
    } catch (error: unknown) {
      safeLogError('Messages GET error:', error);
      res.status(500).json({ error: 'تعذر جلب رسائل المحادثة.' });
    }
  });

  app.post('/api/conversations/:id/exchange', requireAuth, async (req: AuthRequest, res) => {
    try {
      const uid = req.user!.uid;
      const email = req.user!.email ?? '';
      const conversationId = String(req.params.id || '').slice(0, 120);
      const {
        title = 'محادثة',
        topic,
        activeContext,
        dialect = 'auto',
        language = 'auto',
        messageCount = 2,
        userMessage,
        assistantMessage,
      } = req.body as {
        title?: string;
        topic?: string;
        activeContext?: string;
        dialect?: string;
        language?: string;
        messageCount?: number;
        userMessage?: { id: string; text: string; animation: string; emotion: string };
        assistantMessage?: {
          id: string;
          text: string;
          animation: string;
          emotion: string;
          usedSearch?: boolean;
          sources?: SearchSource[];
        };
      };
      if (!conversationId || !userMessage?.id || !assistantMessage?.id) {
        res.status(400).json({ error: 'Invalid exchange payload.' });
        return;
      }
      await upsertConversationExchangeSql({
        uid,
        email,
        displayName: req.user!.name,
        conversationId,
        title,
        topic,
        activeContext,
        dialect,
        language,
        messageCount,
        userMessage,
        assistantMessage,
      });

      const memCandidate = extractSafeMemoryCandidate(userMessage.text);
      if (memCandidate) {
        await saveUserMemoryFactSql({
          uid,
          email,
          displayName: req.user!.name,
          ...memCandidate,
        });
      }
      if (assistantMessage.usedSearch && (assistantMessage.sources?.length ?? 0) > 0) {
        await recordSearchLogSql({
          uid,
          email,
          displayName: req.user!.name,
          queryText: userMessage.text,
          summary: assistantMessage.text,
          sources: assistantMessage.sources ?? [],
        });
        if (assistantMessage.text.trim().length >= 30) {
          await saveKnowledgeEntrySql({
            uid,
            email,
            displayName: req.user!.name,
            topic: 'مراجع البحث المباشر',
            title: userMessage.text.slice(0, 120),
            content: assistantMessage.text.slice(0, 900),
            keywords: normalizeSearchQuery(userMessage.text),
            sourceUrl: assistantMessage.sources?.[0]?.url || '',
            confidence: 88,
          });
        }
      }

      res.json({ ok: true });
    } catch (error: unknown) {
      safeLogError('Conversation exchange POST error:', error);
      res.status(500).json({ error: 'تعذر حفظ المحادثة.' });
    }
  });

  app.delete('/api/conversations/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      await deleteConversationSql(req.user!.uid, String(req.params.id || ''));
      res.json({ ok: true });
    } catch (error: unknown) {
      safeLogError('Conversation DELETE error:', error);
      res.status(500).json({ error: 'تعذر حذف المحادثة.' });
    }
  });

  app.delete('/api/conversations', requireAuth, async (req: AuthRequest, res) => {
    try {
      await clearAllConversationsSql(req.user!.uid);
      res.json({ ok: true });
    } catch (error: unknown) {
      safeLogError('Conversations clear error:', error);
      res.status(500).json({ error: 'تعذر مسح المحادثات.' });
    }
  });

  app.get('/api/memory/facts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const facts = await listUserMemoriesSql(req.user!.uid);
      res.json({ facts });
    } catch (error: unknown) {
      safeLogError('Memory facts GET error:', error);
      res.status(500).json({ error: 'تعذر جلب المعلومات المحفوظة.' });
    }
  });

  app.post('/api/memory/facts', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { category = 'custom', factKey, factValue } = req.body as {
        category?: string;
        factKey?: string;
        factValue?: string;
      };
      if (!factValue || !factValue.trim()) {
        res.status(400).json({ error: 'يرجى كتابة المعلومة أولاً.' });
        return;
      }
      const saved = await saveUserMemoryFactSql({
        uid: req.user!.uid,
        email: req.user!.email ?? '',
        displayName: req.user!.name,
        category,
        factKey: factKey?.trim() || `custom_${Date.now()}`,
        factValue: factValue.trim(),
        isPermitted: true,
      });
      if (!saved) {
        res.status(400).json({
          error: 'لأمانك، يُمنع حفظ كلمات المرور أو البيانات البنكية أو المفاتيح السرية في الذاكرة.',
        });
        return;
      }
      res.json({ fact: saved });
    } catch (error: unknown) {
      safeLogError('Memory facts POST error:', error);
      res.status(500).json({ error: 'تعذر حفظ المعلومة.' });
    }
  });

  app.delete('/api/memory/facts/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'معرّف غير صالح.' });
        return;
      }
      await deleteUserMemorySql(req.user!.uid, id);
      res.json({ ok: true });
    } catch (error: unknown) {
      safeLogError('Memory facts DELETE error:', error);
      res.status(500).json({ error: 'تعذر حذف المعلومة.' });
    }
  });

  app.get('/api/knowledge', requireAuth, async (req: AuthRequest, res) => {
    try {
      const q = typeof req.query.q === 'string' ? req.query.q : undefined;
      const entries = await listKnowledgeEntriesSql(req.user!.uid, q);
      res.json({ entries });
    } catch (error: unknown) {
      safeLogError('Knowledge GET error:', error);
      res.status(500).json({ error: 'تعذر جلب قاعدة المعرفة.' });
    }
  });

  app.post('/api/knowledge', requireAuth, async (req: AuthRequest, res) => {
    try {
      const {
        topic = 'معرفة عامة',
        title,
        content,
        keywords = '',
        sourceUrl = '',
      } = req.body as {
        topic?: string;
        title?: string;
        content?: string;
        keywords?: string;
        sourceUrl?: string;
      };
      if (!title?.trim() || !content?.trim()) {
        res.status(400).json({ error: 'العنوان والمحتوى مطلوبان لإضافة مرجع معرفي.' });
        return;
      }
      const saved = await saveKnowledgeEntrySql({
        uid: req.user!.uid,
        email: req.user!.email ?? '',
        displayName: req.user!.name,
        topic,
        title,
        content,
        keywords,
        sourceUrl,
      });
      if (!saved) {
        res.status(400).json({
          error: 'لأمانك، يُمنع حفظ بيانات حساسة أو كلمات سر داخل قاعدة المعرفة.',
        });
        return;
      }
      res.json({ entry: saved });
    } catch (error: unknown) {
      safeLogError('Knowledge POST error:', error);
      res.status(500).json({ error: 'تعذر حفظ المعلومة في قاعدة المعرفة.' });
    }
  });

  app.delete('/api/knowledge/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'معرّف غير صالح.' });
        return;
      }
      await deleteKnowledgeEntrySql(req.user!.uid, id);
      res.json({ ok: true });
    } catch (error: unknown) {
      safeLogError('Knowledge DELETE error:', error);
      res.status(500).json({ error: 'تعذر حذف المعلومة.' });
    }
  });

  app.get('/api/search-history', requireAuth, async (req: AuthRequest, res) => {
    try {
      const logs = await listSearchLogsSql(req.user!.uid);
      res.json({ logs });
    } catch (error: unknown) {
      safeLogError('Search history GET error:', error);
      res.status(500).json({ error: 'تعذر جلب سجل البحث.' });
    }
  });

  // 1A. Ultra-Fast Streaming AI Chat (SSE) + Multimodal Image + Google Search + URL Context
  app.post('/api/chat/stream', optionalAuth, async (req: AuthRequest, res) => {
    let clientClosed = false;
    const clientAbort = new AbortController();

    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        clientAbort.abort();
      }
    });

    try {
      const clients = getAiClients();
      if (!clients) {
        res.status(503).json({
          error:
            'مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مُعد على الخادم. يرجى إضافته في إعدادات Secrets.',
        });
        return;
      }
      const { ai } = clients;

      const {
        message = '',
        history = [],
        contextSummary = '',
        conversationId = '',
        language = 'auto',
        dialect = 'auto',
        autoDetectLang = true,
        forceSearch = false,
        networkTier = 'fast',
        image,
      } = req.body as {
        message?: string;
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
        contextSummary?: string;
        conversationId?: string;
        language?: LanguageId;
        dialect?: ArabicDialectId;
        autoDetectLang?: boolean;
        forceSearch?: boolean;
        networkTier?: NetworkTier;
        image?: { data?: string; mimeType?: string } | null;
      };

      const trimmedMessage = typeof message === 'string' ? message.trim().slice(0, 8000) : '';
      const hasValidImage = Boolean(
        image &&
          typeof image.data === 'string' &&
          image.data.length > 0 &&
          image.data.length < 12_000_000 &&
          typeof image.mimeType === 'string' &&
          /^image\/(png|jpeg|jpg|webp|gif)$/i.test(image.mimeType)
      );

      if (!trimmedMessage && !hasValidImage) {
        res.status(400).json({ error: 'Message text or image is required.' });
        return;
      }

      const hasUrls = /https?:\/\/[^\s]+/i.test(trimmedMessage);
      const useSearch = Boolean(forceSearch) || hasUrls || shouldTriggerWebSearch(trimmedMessage);

      // Enrich prompt with PostgreSQL personal memory, learned knowledge, and active context when signed in
      const brainContext = req.user?.uid
        ? await buildBrainContextForUser({
            uid: req.user.uid,
            queryText: trimmedMessage,
            conversationId: conversationId || undefined,
          })
        : undefined;

      // Fast server cache hit for repeated non-image web search queries
      const searchCacheKey =
        useSearch && !hasValidImage && !hasUrls && trimmedMessage
          ? `${normalizeSearchQuery(trimmedMessage)}:${dialect}:${language}`
          : '';
      if (searchCacheKey) {
        const cachedSearch = webSearchCache.get(searchCacheKey);
        if (cachedSearch) {
          res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
          res.setHeader('Cache-Control', 'no-cache, no-transform');
          res.setHeader('Connection', 'keep-alive');
          res.setHeader('X-Accel-Buffering', 'no');
          res.flushHeaders?.();
          writeSseEvent(res, 'chunk', { delta: cachedSearch.reply });
          writeSseEvent(res, 'done', {
            animation: cachedSearch.animation,
            emotion: cachedSearch.emotion,
            sources: cachedSearch.sources,
            usedSearch: true,
            modelUsed: 'cache',
            emittedAny: true,
          });
          res.end();
          return;
        }
      }

      const systemInstruction = buildSystemInstruction(
        language,
        dialect,
        autoDetectLang,
        useSearch,
        hasValidImage,
        typeof contextSummary === 'string' ? contextSummary.slice(0, 600) : '',
        networkTier,
        false,
        brainContext
      );

      const userParts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [];
      if (hasValidImage && image?.data && image.mimeType) {
        userParts.push({
          inlineData: {
            mimeType: image.mimeType,
            data: image.data,
          },
        });
      }
      userParts.push({
        text: trimmedMessage || 'حلل هذه الصورة واشرح محتواها بوضوح.',
      });

      const safeHistory = sanitizeChatHistory(history);

      const contents = [...safeHistory, { role: 'user', parts: userParts }];

      const tools = useSearch
        ? hasUrls
          ? [{ googleSearch: {} }, { urlContext: {} }]
          : [{ googleSearch: {} }]
        : undefined;

      // Prepare SSE headers immediately so client doesn't wait
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const skipHydrogen = Date.now() < hydrogenCoolUntil;
      const primaryModel =
        networkTier === 'slow' || skipHydrogen ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';
      const fallbackModel =
        primaryModel === 'gemini-4-hydrogen' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen';

      const runStream = async (
        modelName: string,
        firstChunkTimeoutMs?: number,
        enableTools = true
      ) => {
        const isGemini4 = modelName.startsWith('gemini-4');
        const attemptAbort = new AbortController();
        const forwardAbort = () => attemptAbort.abort();
        clientAbort.signal.addEventListener('abort', forwardAbort, { once: true });

        let receivedFirst = false;
        let firstTimeoutId: ReturnType<typeof setTimeout> | null = null;
        if (firstChunkTimeoutMs && firstChunkTimeoutMs > 0) {
          firstTimeoutId = setTimeout(() => {
            if (!receivedFirst) {
              attemptAbort.abort(new Error('503 Upstream first-chunk timeout'));
            }
          }, firstChunkTimeoutMs);
        }

        const activeTools = enableTools ? tools : undefined;
        const activeInstruction =
          !enableTools && useSearch
            ? buildSystemInstruction(
                language,
                dialect,
                autoDetectLang,
                false,
                hasValidImage,
                typeof contextSummary === 'string' ? contextSummary.slice(0, 600) : '',
                networkTier,
                true
              )
            : systemInstruction;

        try {
          const stream = await ai.models.generateContentStream({
            model: modelName,
            contents,
            config: {
              abortSignal: attemptAbort.signal,
              systemInstruction: activeInstruction,
              ...(isGemini4 ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
              ...(activeTools ? { tools: activeTools } : {}),
            },
          });

          const stripper = createMetaTagStripper();
          const collectedSources: SearchSource[] = [];
          const seenUrls = new Set<string>();
          let emittedAny = false;
          let fullVisibleText = '';

          for await (const chunk of stream) {
            if (!receivedFirst) {
              receivedFirst = true;
              if (firstTimeoutId) {
                clearTimeout(firstTimeoutId);
                firstTimeoutId = null;
              }
            }
            if (clientClosed) break;
            const delta = chunk.text ?? '';
            if (delta) {
              const visible = stripper.push(delta);
              if (visible) {
                emittedAny = true;
                fullVisibleText += visible;
                writeSseEvent(res, 'chunk', { delta: visible });
              }
            }
            const chunkSources = extractGroundingSources(
              chunk.candidates?.[0]?.groundingMetadata?.groundingChunks
            );
            for (const s of chunkSources) {
              if (!seenUrls.has(s.url)) {
                seenUrls.add(s.url);
                collectedSources.push(s);
              }
            }
          }

          if (!clientClosed) {
            const finished = stripper.finish();
            if (finished.remainder) {
              emittedAny = true;
              fullVisibleText += finished.remainder;
              writeSseEvent(res, 'chunk', { delta: finished.remainder });
            }
            const cleanFull = fullVisibleText.trim();
            if (!emittedAny || !cleanFull) {
              throw new Error('503 Upstream stream returned no visible text');
            }
            if (searchCacheKey && cleanFull && collectedSources.length > 0) {
              webSearchCache.set(searchCacheKey, {
                reply: cleanFull,
                animation: finished.meta.animation,
                emotion: finished.meta.emotion,
                sources: collectedSources.slice(0, 8),
              });
            }
            writeSseEvent(res, 'done', {
              animation: finished.meta.animation,
              emotion: finished.meta.emotion,
              detectedLanguage: finished.meta.detectedLanguage,
              detectedDialect: finished.meta.detectedDialect,
              sources: collectedSources.slice(0, 8),
              usedSearch: Boolean(activeTools) && (useSearch || collectedSources.length > 0),
              modelUsed: modelName,
              emittedAny,
            });
          }
        } finally {
          if (firstTimeoutId) clearTimeout(firstTimeoutId);
          clientAbort.signal.removeEventListener('abort', forwardAbort);
        }
      };

      try {
        await runStream(
          primaryModel,
          primaryModel === 'gemini-4-hydrogen' ? 7000 : 12000,
          true
        );
      } catch (primaryErr) {
        if (clientClosed) return;
        if (primaryModel === 'gemini-4-hydrogen') {
          hydrogenCoolUntil = Date.now() + 90_000;
        }
        const rawErrMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr ?? '');
        const isTimeoutAbort =
          primaryErr instanceof Error &&
          (primaryErr.name === 'AbortError' || /503|timeout/i.test(rawErrMsg));
        const isToolOrConfigError = Boolean(tools) && /tool|search|url_context|unsupported|400/i.test(rawErrMsg);
        if (!isRetryableUpstreamError(primaryErr) && !isTimeoutAbort && !isToolOrConfigError) {
          throw primaryErr;
        }
        try {
          await runStream(fallbackModel, 14000, !isToolOrConfigError);
        } catch (fallbackErr) {
          if (clientClosed || !tools) throw fallbackErr;
          // Final graceful fallback: answer without web search tools if grounding itself failed
          await runStream(fallbackModel, 14000, false);
        }
      }

      if (!clientClosed && !res.writableEnded) {
        res.end();
      }
    } catch (error) {
      safeLogError('Chat Stream API error:', error);
      const formatted = formatGeminiError(error);
      if (!res.headersSent) {
        res.status(formatted.status).json({ error: formatted.message });
      } else if (!res.writableEnded) {
        writeSseEvent(res, 'error', { status: formatted.status, error: formatted.message });
        res.end();
      }
    }
  });

  // 1B. Standard Non-Streaming Chat Endpoint (Preserved for compatibility + URL/Function Calling)
  app.post('/api/chat', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const clients = getAiClients();
      if (!clients) {
        res.status(503).json({
          error:
            'مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مُعد على الخادم. يرجى إضافته في إعدادات Secrets.',
        });
        return;
      }
      const { ai } = clients;

      const {
        message = '',
        history = [],
        contextSummary = '',
        conversationId = '',
        language = 'auto',
        dialect = 'auto',
        autoDetectLang = true,
        forceSearch = false,
        networkTier = 'fast',
        image,
      } = req.body as {
        message?: string;
        history?: Array<{ role: 'user' | 'assistant'; text: string }>;
        contextSummary?: string;
        conversationId?: string;
        language?: LanguageId;
        dialect?: ArabicDialectId;
        autoDetectLang?: boolean;
        forceSearch?: boolean;
        networkTier?: NetworkTier;
        image?: { data?: string; mimeType?: string } | null;
      };

      const trimmedMessage = typeof message === 'string' ? message.trim().slice(0, 8000) : '';
      const hasValidImage = Boolean(
        image &&
          typeof image.data === 'string' &&
          image.data.length > 0 &&
          image.data.length < 12_000_000 &&
          typeof image.mimeType === 'string' &&
          /^image\/(png|jpeg|jpg|webp|gif)$/i.test(image.mimeType)
      );

      if (!trimmedMessage && !hasValidImage) {
        res.status(400).json({ error: 'Message text or image is required.' });
        return;
      }

      const hasUrls = /https?:\/\/[^\s]+/i.test(trimmedMessage);
      const useSearch = Boolean(forceSearch) || hasUrls || shouldTriggerWebSearch(trimmedMessage);

      const searchCacheKey =
        useSearch && !hasValidImage && !hasUrls && trimmedMessage
          ? `${normalizeSearchQuery(trimmedMessage)}:${dialect}:${language}`
          : '';
      if (searchCacheKey) {
        const cachedSearch = webSearchCache.get(searchCacheKey);
        if (cachedSearch) {
          res.json({
            reply: cachedSearch.reply,
            animation: cachedSearch.animation,
            emotion: cachedSearch.emotion,
            sources: cachedSearch.sources,
            usedSearch: true,
          });
          return;
        }
      }

      const brainContext = req.user?.uid
        ? await buildBrainContextForUser({
            uid: req.user.uid,
            queryText: trimmedMessage,
            conversationId: conversationId || undefined,
          })
        : undefined;

      const systemInstruction = buildSystemInstruction(
        language,
        dialect,
        autoDetectLang,
        useSearch,
        hasValidImage,
        typeof contextSummary === 'string' ? contextSummary.slice(0, 600) : '',
        networkTier,
        false,
        brainContext
      );

      const userParts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [];
      if (hasValidImage && image?.data && image.mimeType) {
        userParts.push({
          inlineData: {
            mimeType: image.mimeType,
            data: image.data,
          },
        });
      }
      userParts.push({
        text: trimmedMessage || 'حلل هذه الصورة واشرح محتواها بوضوح.',
      });

      const contents = [
        ...sanitizeChatHistory(history),
        { role: 'user', parts: userParts },
      ];

      const tools = useSearch
        ? hasUrls
          ? [{ googleSearch: {} }, { urlContext: {} }, { functionDeclarations: [fetchPublicPageTool] }]
          : [{ googleSearch: {} }]
        : undefined;
      const toolConfig =
        useSearch && hasUrls ? { includeServerSideToolInvocations: true } : undefined;

      let response;
      let searchSucceeded = Boolean(useSearch);
      try {
        response = await ai.models.generateContent({
          model: networkTier === 'slow' ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen',
          contents,
          config: {
            systemInstruction,
            ...(networkTier !== 'slow' ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
            ...(tools ? { tools } : {}),
            ...(toolConfig ? { toolConfig } : {}),
          },
        });

        // Handle optional fetchPublicPage function call safely
        const pageCall = response.functionCalls?.find((c) => c.name === 'fetchPublicPage');
        if (pageCall && response.candidates?.[0]?.content) {
          const targetUrl = String((pageCall.args as { url?: string })?.url ?? '');
          const fetched = await fetchPublicPageSummary(targetUrl);
          response = await ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: [
              ...contents,
              response.candidates[0].content,
              {
                role: 'user',
                parts: [
                  {
                    functionResponse: {
                      id: pageCall.id,
                      name: pageCall.name,
                      response: fetched,
                    },
                  },
                ],
              },
            ],
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              ...(tools ? { tools } : {}),
              ...(toolConfig ? { toolConfig } : {}),
            },
          });
        }
      } catch (primaryErr) {
        const rawErrMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr ?? '');
        const isToolErr = Boolean(tools) && /tool|search|url_context|unsupported|400/i.test(rawErrMsg);
        if (!isRetryableUpstreamError(primaryErr) && !isToolErr) {
          throw primaryErr;
        }
        await new Promise((r) => setTimeout(r, 350));
        try {
          response = await ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents,
            config: {
              systemInstruction,
              ...(useSearch && !isToolErr ? { tools: [{ googleSearch: {} }] } : {}),
            },
          });
          if (isToolErr) searchSucceeded = false;
        } catch (fallbackErr) {
          if (!useSearch) throw fallbackErr;
          searchSucceeded = false;
          const fallbackInstruction = buildSystemInstruction(
            language,
            dialect,
            autoDetectLang,
            false,
            hasValidImage,
            typeof contextSummary === 'string' ? contextSummary.slice(0, 600) : '',
            networkTier,
            true
          );
          response = await ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents,
            config: { systemInstruction: fallbackInstruction },
          });
        }
      }

      const rawText = response.text ?? '';
      const parsed = extractMetaAndCleanReply(rawText);
      const sources = extractGroundingSources(
        response.candidates?.[0]?.groundingMetadata?.groundingChunks
      );

      if (searchCacheKey && parsed.reply && sources.length > 0) {
        webSearchCache.set(searchCacheKey, {
          reply: parsed.reply,
          animation: parsed.animation,
          emotion: parsed.emotion,
          sources,
        });
      }

      res.json({
        reply: parsed.reply,
        animation: parsed.animation,
        emotion: parsed.emotion,
        detectedLanguage: parsed.detectedLanguage,
        detectedDialect: parsed.detectedDialect,
        sources,
        usedSearch: searchSucceeded || sources.length > 0,
      });
    } catch (error) {
      safeLogError('Chat API error:', error);
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2A. Ultra-Low-Latency Streaming Text-to-Speech (24kHz Raw PCM Chunks via SSE)
  app.post('/api/tts/stream', async (req, res) => {
    let clientClosed = false;
    const clientAbort = new AbortController();

    res.on('close', () => {
      if (!res.writableEnded) {
        clientClosed = true;
        clientAbort.abort();
      }
    });

    try {
      const clients = getAiClients();
      if (!clients) {
        res.status(503).json({
          error:
            'مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مُعد على الخادم. يرجى إضافته في إعدادات Secrets.',
        });
        return;
      }
      const { ttsAi } = clients;

      const {
        text,
        voiceId = 'young_man',
        emotion = 'neutral',
      } = req.body as {
        text?: string;
        voiceId?: VoiceId;
        emotion?: EmotionState;
      };

      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Text is required for speech generation.' });
        return;
      }

      const preset = getVoicePreset(voiceId);
      const rawStripped = text.replace(/\[ROBO_META:[\s\S]*?\]/g, '').trim();
      const spokenText = sanitizeTextForSpeech(text) || rawStripped;
      const cleanText = spokenText.slice(0, 900).trim();
      if (!cleanText) {
        res.status(400).json({ error: 'No speakable text provided.' });
        return;
      }
      const emotionStyle =
        emotion === 'laughing' || emotion === 'happy'
          ? ' Joyful, warm, smiling tone.'
          : emotion === 'sad'
            ? ' Gentle, soft, empathetic tone.'
            : emotion === 'surprised'
              ? ' Excited, amazed tone.'
              : '';

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();

      const runTtsStream = async (
        modelName: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts',
        voiceName = preset.geminiVoiceName
      ) => {
        const stream = await ttsAi.models.generateContentStream({
          model: modelName,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: cleanText,
                  speechMetadata: {
                    style: `${preset.stylePrompt}${emotionStyle}`,
                  },
                },
              ],
            },
          ],
          config: {
            abortSignal: clientAbort.signal,
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName,
                },
              },
            },
          },
        });

        let chunkCount = 0;
        for await (const chunk of stream) {
          if (clientClosed) break;
          const pcmBase64 = chunk.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
          if (pcmBase64) {
            chunkCount += 1;
            writeSseEvent(res, 'audio', { pcmBase64 });
          }
        }
        return chunkCount;
      };

      const alternateModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts' =
        preset.ttsModel === 'gemini-3.8-flash-lite-tts'
          ? 'gemini-3.8-flash-tts'
          : 'gemini-3.8-flash-lite-tts';

      let emitted = 0;
      try {
        emitted = await runTtsStream(preset.ttsModel, preset.geminiVoiceName);
      } catch (primaryErr) {
        if (clientClosed) return;
        const errStr = primaryErr instanceof Error ? primaryErr.message : String(primaryErr ?? '');
        const isVoiceErr = /voice|prebuilt|INVALID_ARGUMENT|\b400\b/i.test(errStr);
        if (!isRetryableUpstreamError(primaryErr) && !isVoiceErr) {
          throw primaryErr;
        }
        await new Promise((r) => setTimeout(r, 250));
        emitted = await runTtsStream(
          isVoiceErr ? preset.ttsModel : alternateModel,
          isVoiceErr ? getFallbackVoiceName(preset.geminiVoiceName) : preset.geminiVoiceName
        );
      }

      if (!clientClosed && !res.writableEnded) {
        if (emitted === 0) {
          writeSseEvent(res, 'error', { status: 502, error: 'TTS model returned no audio chunks.' });
        } else {
          writeSseEvent(res, 'done', { chunks: emitted, sampleRate: 24000 });
        }
        res.end();
      }
    } catch (error) {
      safeLogError('TTS Stream API error:', error);
      const formatted = formatGeminiError(error);
      if (!res.headersSent) {
        res.status(formatted.status).json({ error: formatted.message });
      } else if (!res.writableEnded) {
        writeSseEvent(res, 'error', { status: formatted.status, error: formatted.message });
        res.end();
      }
    }
  });

  // 2B. Unary WAV Gemini 3.8 Text-to-Speech (Preserved with smart model fallback)
  app.post('/api/tts', async (req, res) => {
    try {
      const clients = getAiClients();
      if (!clients) {
        res.status(503).json({
          error:
            'مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مُعد على الخادم. يرجى إضافته في إعدادات Secrets.',
        });
        return;
      }
      const { ttsAi } = clients;

      const {
        text,
        voiceId = 'young_man',
        emotion = 'neutral',
      } = req.body as {
        text?: string;
        voiceId?: VoiceId;
        emotion?: EmotionState;
      };

      if (!text || typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ error: 'Text is required for speech generation.' });
        return;
      }

      const preset = getVoicePreset(voiceId);
      const rawStripped = text.replace(/\[ROBO_META:[\s\S]*?\]/g, '').trim();
      const spokenText = sanitizeTextForSpeech(text) || rawStripped;
      const cleanText = spokenText.slice(0, 1200).trim();
      if (!cleanText) {
        res.status(400).json({ error: 'No speakable text provided.' });
        return;
      }

      const ttsCacheKey = `${preset.id}:${emotion}:${cleanText}`;
      const cachedTts = ttsAudioCache.get(ttsCacheKey);
      if (cachedTts) {
        res.json(cachedTts);
        return;
      }

      const emotionStyle =
        emotion === 'laughing' || emotion === 'happy'
          ? ' Joyful, warm, smiling tone.'
          : emotion === 'sad'
            ? ' Gentle, soft, empathetic tone.'
            : emotion === 'surprised'
              ? ' Excited, amazed tone.'
              : '';

      const callTts = (
        modelName: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts',
        voiceName = preset.geminiVoiceName
      ) =>
        ttsAi.models.generateContent({
          model: modelName,
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: cleanText,
                  speechMetadata: {
                    style: `${preset.stylePrompt}${emotionStyle}`,
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName,
                },
              },
            },
          },
        });

      const alternateModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts' =
        preset.ttsModel === 'gemini-3.8-flash-lite-tts'
          ? 'gemini-3.8-flash-tts'
          : 'gemini-3.8-flash-lite-tts';

      let response;
      try {
        response = await callTts(preset.ttsModel, preset.geminiVoiceName);
      } catch (primaryErr) {
        const errStr = primaryErr instanceof Error ? primaryErr.message : String(primaryErr ?? '');
        const isVoiceErr = /voice|prebuilt|INVALID_ARGUMENT|\b400\b/i.test(errStr);
        if (!isRetryableUpstreamError(primaryErr) && !isVoiceErr) {
          throw primaryErr;
        }
        await new Promise((r) => setTimeout(r, 250));
        response = await callTts(
          isVoiceErr ? preset.ttsModel : alternateModel,
          isVoiceErr ? getFallbackVoiceName(preset.geminiVoiceName) : preset.geminiVoiceName
        );
      }

      const audioPart = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      const base64Audio = audioPart?.data;

      if (!base64Audio) {
        res.status(502).json({ error: 'TTS model returned no audio data.' });
        return;
      }

      // Wrap raw PCM (audio/L16 or audio/pcm) in a proper 44-byte RIFF/WAVE header so decodeAudioData works across iOS Safari & Chrome
      const rawBytes = base64ToUint8Array(base64Audio);
      const wavBytes = isWavBytes(rawBytes)
        ? rawBytes
        : wrapPcm16ToWavBytes(
            rawBytes,
            parseSampleRateFromMime(audioPart?.mimeType, 24000)
          );
      const finalBase64 = isWavBytes(rawBytes) ? base64Audio : uint8ToBase64(wavBytes);

      const payload = {
        audioBase64: finalBase64,
        mimeType: 'audio/wav',
        voiceName: preset.geminiVoiceName,
      };
      if (cleanText.length <= 450) {
        ttsAudioCache.set(ttsCacheKey, payload);
      }

      res.json(payload);
    } catch (error) {
      safeLogError('TTS API error:', error);
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Speech-to-Text Transcription (Multilingual & Arabic Dialects via v1beta)
  app.post('/api/transcribe', async (req, res) => {
    try {
      const clients = getAiClients();
      if (!clients) {
        res.status(503).json({
          error:
            'مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مُعد على الخادم. يرجى إضافته في إعدادات Secrets.',
        });
        return;
      }
      const { ai, transcribeAi } = clients;

      const { audioBase64, mimeType = 'audio/webm', languageHint = 'auto' } = req.body as {
        audioBase64?: string;
        mimeType?: string;
        languageHint?: string;
      };

      if (!audioBase64 || typeof audioBase64 !== 'string' || audioBase64.length > 16_000_000) {
        res.status(400).json({ error: 'Valid audioBase64 payload is required.' });
        return;
      }

      const rawBaseMime =
        typeof mimeType === 'string' && mimeType.trim()
          ? mimeType.split(';')[0].trim().toLowerCase()
          : 'audio/webm';
      const safeMimeType =
        rawBaseMime === 'video/mp4' || rawBaseMime === 'audio/x-m4a' || rawBaseMime === 'audio/m4a'
          ? 'audio/mp4'
          : rawBaseMime;

      if (!/^audio\/[a-z0-9.+-]+$/i.test(safeMimeType)) {
        res.status(400).json({ error: 'Valid audio mimeType is required.' });
        return;
      }

      const prompt =
        languageHint && languageHint !== 'auto'
          ? `Transcribe this spoken audio accurately in its original language/dialect (hint: ${languageHint}). Return ONLY the spoken transcript text without extra commentary.`
          : 'Transcribe this spoken audio accurately in its exact spoken language and dialect (including Arabic dialects such as Yemeni, Saudi, Egyptian, Gulf, Levantine, Iraqi, Moroccan, or English/other languages). Return ONLY the transcript text.';

      const contents = {
        parts: [
          { inlineData: { mimeType: safeMimeType, data: audioBase64 } },
          { text: prompt },
        ],
      };

      let response;
      try {
        response = await transcribeAi.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents,
        });
      } catch (primaryErr) {
        if (!isRetryableUpstreamError(primaryErr)) {
          throw primaryErr;
        }
        await new Promise((r) => setTimeout(r, 400));
        response = await ai.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents,
        });
      }

      res.json({ transcript: (response.text ?? '').trim() });
    } catch (error) {
      safeLogError('Transcribe API error:', error);
      const formatted = formatGeminiError(error);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  const server = http.createServer(app);

  // 4. Real-Time Bidirectional Gemini 4 Live API WebSocket Bridge (/api/live)
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    try {
      const host = sanitizeHostHeader(request.headers.host);
      const pathname = new URL(request.url ?? '/', `http://${host}`).pathname;
      if (pathname === '/api/live') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', async (clientWs: WebSocket, req) => {
    const clients = getAiClients();
    if (!clients) {
      clientWs.send(
        JSON.stringify({
          error: 'مفتاح الذكاء الاصطناعي (GEMINI_API_KEY) غير مُعد على الخادم.',
          code: 503,
        })
      );
      clientWs.close();
      return;
    }
    const { liveAi } = clients;

    const host = sanitizeHostHeader(req.headers.host);
    const reqUrl = new URL(req.url ?? '/api/live', `http://${host}`);
    const voiceId = (reqUrl.searchParams.get('voiceId') || 'young_man') as VoiceId;
    const dialect = (reqUrl.searchParams.get('dialect') || 'auto') as ArabicDialectId;
    const language = (reqUrl.searchParams.get('language') || 'auto') as LanguageId;
    const preset = getVoicePreset(voiceId);

    const buildLiveSystemInstruction = (lang: LanguageId, dial: ArabicDialectId) => {
      const dInfo = ARABIC_DIALECTS.find((d) => d.id === dial) ?? ARABIC_DIALECTS[0];
      return [
        'You are the intelligent 3D AI Companion in Robo Baby AI — natural, warm, sharp, and expressive.',
        `Language preference: ${lang}. Arabic Dialect preference: ${dInfo.promptHint}`,
        'Speak naturally with realistic human warmth and concise clarity. Switch languages seamlessly whenever the user switches.',
        'Use Google Search when asked about current events, news, weather, prices, or live facts.',
        'Call triggerRobotAnimation when the user asks you to move, dance, wave, sit, stand, sleep, laugh, or when expressing clear emotion.',
      ].join('\n');
    };

    const triggerAnimationTool: FunctionDeclaration = {
      name: 'triggerRobotAnimation',
      description: 'Trigger a 3D movement or facial expression on the companion character.',
      behavior: Behavior.NON_BLOCKING,
      parameters: {
        type: Type.OBJECT,
        properties: {
          animation: {
            type: Type.STRING,
            description:
              'One of: idle, walking, running, sitting, standing, dancing, waving, laughing, thinking, listening, talking, searching, sleeping, happy, sad, surprised, error',
          },
          emotion: {
            type: Type.STRING,
            description:
              'One of: neutral, happy, laughing, thinking, listening, talking, searching, sleeping, sad, surprised, error',
          },
        },
        required: ['animation', 'emotion'],
      },
    };

    const pingInterval = setInterval(() => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.ping();
      }
    }, 25_000);

    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    try {
      session = await liveAi.live.connect({
        model: 'gemini-4-live',
        config: {
          responseModalities: [Modality.AUDIO],
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: preset.geminiVoiceName },
            },
          },
          tools: [
            { googleSearch: {} },
            { functionDeclarations: [triggerAnimationTool] },
          ],
          systemInstruction: buildLiveSystemInstruction(language, dialect),
        },
        callbacks: {
          onmessage: (message: LiveServerMessage) => {
            if (clientWs.readyState !== WebSocket.OPEN) return;
            const content = message.serverContent;
            if (content?.inputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ inputTranscript: content.inputTranscription.text })
              );
            }
            if (content?.outputTranscription?.text) {
              clientWs.send(
                JSON.stringify({ outputTranscript: content.outputTranscription.text })
              );
            }
            for (const part of content?.modelTurn?.parts ?? []) {
              if (part.inlineData?.data) {
                clientWs.send(JSON.stringify({ audio: part.inlineData.data }));
              }
            }
            if (content?.interactionStatus === InteractionStatus.IN_PROGRESS) {
              clientWs.send(JSON.stringify({ interactionStatus: 'in_progress' }));
            } else if (content?.interactionStatus === InteractionStatus.IDLE) {
              clientWs.send(JSON.stringify({ interactionStatus: 'idle' }));
            }
            if (content?.interrupted) {
              clientWs.send(JSON.stringify({ interrupted: true }));
            }
            if (content?.turnComplete) {
              clientWs.send(JSON.stringify({ turnComplete: true }));
            }
            const sources = extractGroundingSources(content?.groundingMetadata?.groundingChunks);
            if (sources.length > 0) {
              clientWs.send(JSON.stringify({ sources }));
            }
            for (const call of message.toolCall?.functionCalls ?? []) {
              if (call.name === 'triggerRobotAnimation') {
                const args = (call.args ?? {}) as {
                  animation?: string;
                  emotion?: string;
                };
                clientWs.send(
                  JSON.stringify({
                    animation: args.animation,
                    emotion: args.emotion,
                  })
                );
                session?.sendToolResponse({
                  functionResponses: [
                    {
                      id: call.id,
                      name: call.name,
                      response: { ok: true },
                    },
                  ],
                });
              }
            }
          },
          onerror: (err) => {
            if (clientWs.readyState === WebSocket.OPEN) {
              const formatted = formatGeminiError(err);
              clientWs.send(
                JSON.stringify({
                  error: formatted.message,
                  code: formatted.status,
                })
              );
            }
          },
        },
      });

      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ ready: true }));
      }
    } catch (err) {
      safeLogError('Live API connection error:', err);
      const formatted = formatGeminiError(err);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
            error: formatted.message,
            code: formatted.status,
          })
        );
        clientWs.close();
      }
      clearInterval(pingInterval);
      return;
    }

    clientWs.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString()) as {
          audio?: string;
          text?: string;
          updateContext?: { language?: LanguageId; dialect?: ArabicDialectId };
        };
        if (msg.audio && session) {
          session.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.text && session) {
          session.sendRealtimeInput({ text: msg.text });
        } else if (msg.updateContext && session) {
          session.sendContextUpdate({
            systemInstruction: buildLiveSystemInstruction(
              msg.updateContext.language ?? language,
              msg.updateContext.dialect ?? dialect
            ),
          });
        }
      } catch (e) {
        safeLogError('Invalid Live WS message:', e);
      }
    });

    clientWs.on('close', () => {
      clearInterval(pingInterval);
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
    });
  });

  // Ensure /api/* NEVER falls through to HTML SPA fallback or Express default HTML error pages
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'نقطة الاتصال المطلوبة غير موجودة (404).' });
  });

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    safeLogError('Express API middleware error:', err);
    if (res.headersSent) return;
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? ((err as { status: number }).status)
        : 500;
    const message =
      status === 413
        ? 'حجم البيانات المرسلة كبير جداً.'
        : status === 400
          ? 'صيغة الطلب المرسل غير صالحة.'
          : 'حدث خطأ داخلي في الخادم. حاول مرة أخرى.';
    res.status(status).json({ error: message });
  });

  // Mount Vite middlewares in development, or serve static dist/ in production
  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (
            filePath.endsWith('index.html') ||
            filePath.endsWith('sw.js') ||
            filePath.endsWith('registerSW.js') ||
            filePath.endsWith('manifest.webmanifest')
          ) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          }
        },
      })
    );
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: false,
        ws: {
          server,
          path: '/vite-ws',
        },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, '0.0.0.0', () => {
    void checkSqlHealth().then((dbReady) => {
      console.log(
        `Robo Baby AI server listening on http://0.0.0.0:${PORT} | GEMINI_API_KEY=${getGeminiApiKey() ? 'configured' : 'MISSING'} | SQL=${dbReady ? 'connected' : 'pending'}`
      );
    });
  });

  const gracefulShutdown = async (signal: string) => {
    console.log(`Received ${signal}, closing Robo Baby AI server...`);
    wss.close();
    server.close(async () => {
      await closePool();
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 4000).unref();
  };

  process.once('SIGTERM', () => void gracefulShutdown('SIGTERM'));
  process.once('SIGINT', () => void gracefulShutdown('SIGINT'));
}

process.on('unhandledRejection', (reason) => {
  safeLogError('Unhandled promise rejection:', reason);
});

process.on('uncaughtException', (err) => {
  safeLogError('Uncaught exception:', err);
});

startServer().catch((err) => {
  safeLogError('Fatal server startup error:', err);
  process.exit(1);
});
