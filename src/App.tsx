import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  CheckCircle2,
  ExternalLink,
  ImagePlus,
  Keyboard,
  MessageSquare,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sparkles,
  Square,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import {
  ANIMATION_CATALOG,
  ARABIC_DIALECTS,
  getVoicePreset,
} from './shared/catalog';
import {
  parseDialectSwitchCommand,
  parseMovementCommand,
  shouldTriggerWebSearch,
} from './shared/commands';
import { buildAdaptiveContextPayload } from './shared/contextMemory';
import {
  fetchJsonWithWarmupRetry,
  isMissingApiKeyError,
  safeParseJsonText,
  safeParseResponseJson,
} from './shared/safeCodec';
import { extractSpeakablePhrase } from './shared/streamingMeta';
import type {
  AnimationState,
  ChatMessage,
  CompanionPersona,
  ConversationSummary,
  EmotionState,
  KnowledgeEntryItem,
  RobotStateMode,
  SearchLogItem,
  SearchSource,
  UserMemoryFact,
  UserSettings,
  VoiceId,
} from './shared/types';
import {
  auth,
  getAuthHeaders,
  logOut,
  signInWithGoogle,
  type User,
} from './lib/firebase';
import {
  addKnowledgeEntry,
  addUserMemoryFact,
  clearAllConversationsRemote,
  clearSqlConversations,
  deleteConversationRemote,
  deleteKnowledgeEntry,
  deleteSqlConversation,
  deleteUserMemoryFact,
  ensureUserProfile,
  fetchConversationMessages,
  fetchConversations,
  fetchKnowledgeEntries,
  fetchSearchHistory,
  fetchSqlConversationMessages,
  fetchSqlConversations,
  fetchSqlPreferences,
  fetchUserMemoryFacts,
  loadLocalCache,
  loadLocalSettings,
  persistConversationExchange,
  persistSqlConversationExchange,
  saveLocalCache,
  saveLocalSettings,
  updateSqlPreferences,
  updateUserSettingsRemote,
} from './lib/memoryStore';
import { RobotStage } from './three/RobotStage';
import { useAudioEngine } from './hooks/useAudioEngine';
import { useNetworkAdaptive } from './hooks/useOnlineStatus';
import { ControlDrawer, type DrawerTab } from './components/ControlDrawer';

function makeId(prefix: string) {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

const MODE_LABELS: Record<RobotStateMode, string> = {
  idle: 'متصل وجاهز للحوار',
  listening: 'يستمع إليك الآن',
  thinking: 'يفكر ويحلل السؤال',
  searching: 'يبحث في الإنترنت الآن',
  talking: 'يتحدث معك الآن',
  error: 'تعذر إكمال الطلب',
  offline: 'غير متصل بالإنترنت',
};

const MOVEMENT_ANIMATIONS = new Set<AnimationState>([
  'walking',
  'running',
  'sitting',
  'standing',
  'dancing',
  'waving',
  'laughing',
  'sleeping',
]);

interface PendingImage {
  dataUrl: string;
  base64: string;
  mimeType: string;
  name: string;
}

export default function App() {
  const {
    isOnline,
    networkTier,
    serverWarming,
    setServerWarming,
    health,
    refreshConnectionHealth,
    reportLatencySample,
  } = useNetworkAdaptive();
  const [volume, setVolume] = useState<number>(1);
  const [user, setUser] = useState<User | null>(null);
  const [, setAuthReady] = useState(false);
  const [saveMemory, setSaveMemory] = useState(true);

  const [settings, setSettings] = useState<UserSettings>(() => loadLocalSettings());
  const [persona, setPersona] = useState<CompanionPersona>(() => {
    try {
      const saved = localStorage.getItem('robo_baby_persona_v1');
      return saved === 'man' ? 'man' : 'kid';
    } catch {
      return 'kid';
    }
  });
  const [animation, setAnimation] = useState<AnimationState>('idle');
  const [emotion, setEmotion] = useState<EmotionState>('neutral');
  const [robotMode, setRobotMode] = useState<RobotStateMode>('idle');
  const [moveTarget, setMoveTarget] = useState<{ x: number; z: number } | null>(null);

  const [activeConvId, setActiveConvId] = useState<string>(() => makeId('conv'));
  const [conversations, setConversations] = useState<ConversationSummary[]>(
    () => loadLocalCache().conversations
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [memoryFacts, setMemoryFacts] = useState<UserMemoryFact[]>([]);
  const [knowledgeEntries, setKnowledgeEntries] = useState<KnowledgeEntryItem[]>([]);
  const [searchLogs, setSearchLogs] = useState<SearchLogItem[]>([]);
  const [inputText, setInputText] = useState('');
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [drawerTab, setDrawerTab] = useState<DrawerTab>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [showPlusMenu, setShowPlusMenu] = useState(false);
  const [webSearchMode, setWebSearchMode] = useState(false);
  const [exportGLBFn, setExportGLBFn] = useState<(() => Promise<void>) | null>(null);

  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const activeTurnSeqRef = useRef(0);
  const lastFailedTurnRef = useRef<{
    text: string;
    forceSearch: boolean;
    fromVoice: boolean;
    image: PendingImage | null;
  } | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const activeConvIdRef = useRef(activeConvId);
  activeConvIdRef.current = activeConvId;
  const animationRef = useRef(animation);
  animationRef.current = animation;

  const refreshUserBrainStores = useCallback(async () => {
    if (!auth.currentUser) return;
    const [facts, knowledge, logs] = await Promise.all([
      fetchUserMemoryFacts(),
      fetchKnowledgeEntries(),
      fetchSearchHistory(),
    ]);
    setMemoryFacts(facts);
    setKnowledgeEntries(knowledge);
    setSearchLogs(logs);
  }, []);

  // Firebase Auth subscription & remote PostgreSQL + Firestore profile/history sync
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setMemoryFacts([]);
        setKnowledgeEntries([]);
        setSearchLogs([]);
        return;
      }

      try {
        const [profileRes, sqlPrefsRes, fsConvsRes, sqlConvsRes] = await Promise.allSettled([
          ensureUserProfile(nextUser),
          fetchSqlPreferences(),
          fetchConversations(nextUser.uid),
          fetchSqlConversations(),
        ]);

        const fsProfile = profileRes.status === 'fulfilled' ? profileRes.value : null;
        const sqlPrefs = sqlPrefsRes.status === 'fulfilled' ? sqlPrefsRes.value : null;

        const resolvedSettings = sqlPrefs?.settings ?? fsProfile?.settings;
        if (resolvedSettings) {
          setSettings(resolvedSettings);
          saveLocalSettings(resolvedSettings);
        }
        if (typeof sqlPrefs?.saveMemory === 'boolean') {
          setSaveMemory(sqlPrefs.saveMemory);
        } else if (fsProfile) {
          setSaveMemory(fsProfile.saveMemory);
        }
        if (sqlPrefs?.persona) {
          setPersona(sqlPrefs.persona);
        }

        const mergedMap = new Map<string, ConversationSummary>();
        const fsConvs = fsConvsRes.status === 'fulfilled' ? fsConvsRes.value : [];
        const sqlConvs = sqlConvsRes.status === 'fulfilled' && sqlConvsRes.value ? sqlConvsRes.value : [];
        for (const c of [...fsConvs, ...sqlConvs]) {
          const prev = mergedMap.get(c.id);
          if (!prev || c.updatedAt >= prev.updatedAt) {
            mergedMap.set(c.id, c);
          }
        }
        setConversations(
          Array.from(mergedMap.values()).sort((a, b) => b.updatedAt - a.updatedAt)
        );

        await refreshUserBrainStores();
      } catch (err) {
        console.warn('Failed to load user profile:', err instanceof Error ? err.message : err);
      }
    });
    return unsub;
  }, [refreshUserBrainStores]);

  // Scroll conversation side panel when messages update
  useEffect(() => {
    if (showTranscript) {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, showTranscript]);

  // Cache local settings
  useEffect(() => {
    saveLocalSettings(settings);
  }, [settings]);

  // React to unified Connection Manager readiness updates
  useEffect(() => {
    if (health.serverReady) {
      setErrorBanner((prev) => (prev && prev.includes('قيد التشغيل') ? null : prev));
      setRobotMode((prev) => (prev === 'error' ? 'idle' : prev));
      if (health.aiReady === false) {
        console.warn('[Robo Baby AI] Server is online, but GEMINI_API_KEY is not configured in Settings > Secrets.');
      }
    }
  }, [health.aiReady, health.serverReady]);

  const handleUpdateSettings = useCallback(
    (patch: Partial<UserSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        saveLocalSettings(next);
        if (user) {
          updateUserSettingsRemote(user.uid, next).catch((err) =>
            console.warn('Settings sync skipped:', err instanceof Error ? err.message : err)
          );
          void updateSqlPreferences({ settings: next });
        }
        return next;
      });
    },
    [user]
  );

  const handleSelectPersona = useCallback(
    (nextPersona: CompanionPersona) => {
      setPersona(nextPersona);
      try {
        localStorage.setItem('robo_baby_persona_v1', nextPersona);
      } catch {
        // Ignore storage quota errors
      }
      if (user) {
        void updateSqlPreferences({ persona: nextPersona });
      }
      const nextVoiceId: VoiceId = nextPersona === 'kid' ? 'child_boy' : 'young_man';
      const preset = getVoicePreset(nextVoiceId);
      handleUpdateSettings({
        voiceId: nextVoiceId,
        speechPitch: preset.defaultPitch,
        speechRate: preset.defaultRate,
      });
      setAnimation(nextPersona === 'kid' ? 'waving' : 'standing');
      setEmotion('happy');
    },
    [handleUpdateSettings, user]
  );

  const handleExportReady = useCallback((fn: () => Promise<void>) => {
    setExportGLBFn(() => fn);
  }, []);

  const persistTurnIfAllowed = useCallback(
    async (
      priorMessages: ChatMessage[],
      userMsg: ChatMessage,
      botMsg: ChatMessage
    ) => {
      const convId = activeConvIdRef.current;
      const isNew = priorMessages.length === 0;
      const title =
        priorMessages.find((m) => m.role === 'user')?.text.slice(0, 60) ||
        userMsg.text.slice(0, 60);

      if (saveMemory) {
        const nextEntry: ConversationSummary = {
          id: convId,
          title,
          dialect: settingsRef.current.dialect,
          language: settingsRef.current.language,
          messageCount: priorMessages.length + 2,
          lastMessagePreview: botMsg.text.slice(0, 120),
          updatedAt: Date.now(),
        };
        setConversations((prev) => [nextEntry, ...prev.filter((c) => c.id !== convId)]);
        const cache = loadLocalCache();
        const nextConvs = [nextEntry, ...cache.conversations.filter((c) => c.id !== convId)];
        cache.messagesByConv[convId] = [...priorMessages, userMsg, botMsg];
        saveLocalCache(nextConvs, cache.messagesByConv);
      }

      if (user && saveMemory) {
        const activeCtx = `الموضوع: ${title} | آخر سؤال: ${userMsg.text.slice(0, 120)} | آخر رد: ${botMsg.text.slice(0, 160)}`;
        await Promise.allSettled([
          persistConversationExchange({
            uid: user.uid,
            conversationId: convId,
            isNewConversation: isNew,
            title,
            dialect: settingsRef.current.dialect,
            language: settingsRef.current.language,
            previousCount: priorMessages.length,
            userMessage: userMsg,
            assistantMessage: botMsg,
          }),
          persistSqlConversationExchange({
            conversationId: convId,
            title,
            topic: title,
            activeContext: activeCtx,
            dialect: settingsRef.current.dialect,
            language: settingsRef.current.language,
            messageCount: priorMessages.length + 2,
            userMessage: userMsg,
            assistantMessage: botMsg,
          }),
        ]);
        void refreshUserBrainStores();
      }
    },
    [refreshUserBrainStores, saveMemory, user]
  );

  const handleLiveUserTranscript = useCallback((text: string, isFinal?: boolean) => {
    if (!isFinal || !text.trim()) return;
    const userMsg: ChatMessage = {
      id: makeId('msg'),
      role: 'user',
      text: text.trim(),
      animation: 'listening',
      emotion: 'listening',
      sources: [],
      timestamp: Date.now(),
    };
    setMessages((prev) => [...prev, userMsg]);
  }, []);

  const handleLiveModelTranscript = useCallback(
    (text: string, isFinal?: boolean, sources?: SearchSource[]) => {
      if (!isFinal || !text.trim()) return;
      const botMsg: ChatMessage = {
        id: makeId('msg'),
        role: 'assistant',
        text: text.trim(),
        animation,
        emotion,
        sources: sources ?? [],
        usedSearch: Boolean(sources && sources.length > 0),
        timestamp: Date.now(),
      };
      setMessages((prev) => [...prev, botMsg]);
    },
    [animation, emotion]
  );

  const handleLiveAnimation = useCallback(
    (nextAnim: AnimationState, nextEmotion: EmotionState) => {
      setAnimation(nextAnim);
      setEmotion(nextEmotion);
    },
    []
  );

  const processInputRef = useRef<
    (
      text: string,
      forceSearch?: boolean,
      fromVoice?: boolean,
      overrideImage?: PendingImage | null
    ) => Promise<void>
  >(async () => {});

  const audioEngine = useAudioEngine({
    settings,
    volume,
    networkTier,
    onUserTranscript: async (transcript) => {
      await processInputRef.current(transcript, webSearchMode, true);
    },
    onLiveUserTranscript: handleLiveUserTranscript,
    onLiveModelTranscript: handleLiveModelTranscript,
    onLiveAnimation: handleLiveAnimation,
    onError: (msg) => {
      setErrorBanner(msg);
      if (!MOVEMENT_ANIMATIONS.has(animationRef.current)) {
        setAnimation('error');
        setEmotion('error');
      }
      setRobotMode('error');
    },
  });

  // Sync visual state with audio engine status
  useEffect(() => {
    if (!isOnline) {
      setRobotMode('offline');
      return;
    }
    if (audioEngine.isRecording || audioEngine.isLiveConnected) {
      setRobotMode('listening');
      if (animation === 'idle' || animation === 'sleeping' || animation === 'error') {
        setAnimation('listening');
        setEmotion('listening');
      }
    } else if (audioEngine.isSpeaking) {
      setRobotMode('talking');
    } else if (!isSending && !audioEngine.isTranscribing) {
      setRobotMode((prev) => (prev === 'error' ? 'error' : 'idle'));
    }
  }, [
    animation,
    audioEngine.isLiveConnected,
    audioEngine.isRecording,
    audioEngine.isSpeaking,
    audioEngine.isTranscribing,
    isOnline,
    isSending,
  ]);

  const handleTriggerAnimation = useCallback((anim: AnimationState) => {
    setAnimation(anim);
    if (anim === 'walking') {
      setMoveTarget({ x: 0.75, z: 0.65 });
    } else if (anim === 'running') {
      setMoveTarget({ x: -0.85, z: 0.75 });
    } else if (anim === 'sitting' || anim === 'standing' || anim === 'sleeping') {
      setMoveTarget({ x: 0, z: 0 });
    } else {
      setMoveTarget(null);
    }

    if (anim === 'happy' || anim === 'dancing' || anim === 'waving') {
      setEmotion('happy');
    } else if (anim === 'laughing') {
      setEmotion('laughing');
    } else if (anim === 'sad') {
      setEmotion('sad');
    } else if (anim === 'surprised') {
      setEmotion('surprised');
    } else if (anim === 'thinking') {
      setEmotion('thinking');
    } else if (anim === 'searching') {
      setEmotion('searching');
    } else if (anim === 'error') {
      setEmotion('error');
    } else if (anim === 'sleeping') {
      setEmotion('sleeping');
    } else if (anim === 'listening') {
      setEmotion('listening');
    } else {
      setEmotion('neutral');
    }
  }, []);

  const handleReplayMessage = useCallback(
    async (msg: ChatMessage) => {
      audioEngine.primeAudio();
      if (audioEngine.isSpeaking && audioEngine.speakingMessageId === msg.id) {
        audioEngine.stopSpeaking();
        setAnimation('idle');
        setEmotion('happy');
        return;
      }
      setAnimation('talking');
      setEmotion(msg.emotion || 'happy');
      setRobotMode('talking');
      const played = await audioEngine.speakText(
        msg.text,
        undefined,
        msg.emotion,
        msg.id,
        true
      );
      if (played) {
        setAnimation('idle');
        setEmotion('happy');
        setRobotMode('idle');
      }
    },
    [audioEngine]
  );

  const handleImageFileSelect = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (!file.type.startsWith('image/')) {
        setErrorBanner('يرجى اختيار ملف صورة صالح (PNG, JPG, WebP).');
        return;
      }
      if (file.size > 8 * 1024 * 1024) {
        setErrorBanner('حجم الصورة كبير جداً. يرجى اختيار صورة أقل من 8 ميجابايت.');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const commaIdx = result.indexOf(',');
        if (commaIdx > -1) {
          setPendingImage({
            dataUrl: result,
            base64: result.slice(commaIdx + 1),
            mimeType: file.type,
            name: file.name,
          });
          setErrorBanner(null);
        }
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    },
    []
  );

  const processUserMessage = useCallback(
    async (
      rawInput: string,
      forceSearch = false,
      fromVoice = false,
      overrideImage: PendingImage | null = null,
      isRetry = false
    ) => {
      const text = rawInput.trim();
      const attachedImage = overrideImage ?? pendingImage;
      if (!text && !attachedImage) return;

      // Supersede any stale in-flight request so no user message is ever ignored
      chatAbortRef.current?.abort();
      const turnSeq = ++activeTurnSeqRef.current;
      const turnAbort = new AbortController();
      chatAbortRef.current = turnAbort;

      audioEngine.primeAudio();
      setErrorBanner(null);
      audioEngine.stopSpeaking();

      const displayPrompt = text || 'حلل هذه الصورة واشرح محتواها.';
      const rawPriorMessages = messagesRef.current.filter((m) => !m.streaming);
      const lastPrior = rawPriorMessages[rawPriorMessages.length - 1];
      const priorMessages =
        isRetry && lastPrior?.role === 'user' && lastPrior.text === displayPrompt
          ? rawPriorMessages.slice(0, -1)
          : rawPriorMessages;
      const userMsg: ChatMessage = {
        id: makeId('msg'),
        role: 'user',
        text: displayPrompt,
        animation: 'listening',
        emotion: 'listening',
        sources: [],
        timestamp: Date.now(),
        imagePreviewUrl: attachedImage?.dataUrl,
      };

      setMessages([...priorMessages, userMsg]);
      setInputText('');
      if (!overrideImage) setPendingImage(null);
      lastFailedTurnRef.current = {
        text: displayPrompt,
        forceSearch,
        fromVoice,
        image: attachedImage,
      };

      try {
        // 1. Check immediate 3D movement command (never confused with normal questions)
        if (!attachedImage && text) {
          const moveCmd = parseMovementCommand(text);
          if (moveCmd.isCommand && moveCmd.animation) {
            handleTriggerAnimation(moveCmd.animation);
            if (moveCmd.moveTarget) {
              setMoveTarget(moveCmd.moveTarget);
            }
            const isEnglish = /^[a-zA-Z0-9\s!?.,']+$/.test(text);
            const replyText = isEnglish ? moveCmd.replyEn! : moveCmd.replyAr!;
            const botMsg: ChatMessage = {
              id: makeId('msg'),
              role: 'assistant',
              text: replyText,
              animation: moveCmd.animation,
              emotion: moveCmd.emotion ?? 'happy',
              sources: [],
              timestamp: Date.now(),
            };
            lastFailedTurnRef.current = null;
            setMessages([...priorMessages, userMsg, botMsg]);
            await persistTurnIfAllowed(priorMessages, userMsg, botMsg);
            await audioEngine.speakText(replyText, undefined, botMsg.emotion, botMsg.id);
            if (fromVoice && settingsRef.current.continuousMode && turnSeq === activeTurnSeqRef.current) {
              audioEngine.startRecording();
            }
            return;
          }
        }

        // 2. Check voice/text dialect switching command
        const switchedDialect = text ? parseDialectSwitchCommand(text) : null;
        if (switchedDialect) {
          handleUpdateSettings({ dialect: switchedDialect });
        }

        if (!isOnline) {
          setAnimation('error');
          setEmotion('error');
          setRobotMode('offline');
          setErrorBanner(
            'أنت غير متصل بالإنترنت حالياً. المحادثة الذكية والبحث المباشر يحتاجان إلى اتصال بالإنترنت، بينما يمكنك استعراض سجل المحادثات المحفوظ محلياً.'
          );
          return;
        }

        const willSearch = forceSearch || (text ? shouldTriggerWebSearch(text) : false);
        setIsSending(true);
        setRobotMode(willSearch ? 'searching' : 'thinking');
        setAnimation(willSearch ? 'searching' : 'thinking');
        setEmotion(willSearch ? 'searching' : 'thinking');

        const activeDialect = switchedDialect ?? settingsRef.current.dialect;
        const contextPayload = buildAdaptiveContextPayload(priorMessages, networkTier);
        const authHeaders = await getAuthHeaders();
        const requestHeaders: Record<string, string> = {
          'Content-Type': 'application/json',
          ...authHeaders,
        };
        const requestBody = JSON.stringify({
          message: displayPrompt,
          conversationId: activeConvIdRef.current,
          history: contextPayload.history,
          contextSummary: contextPayload.contextSummary,
          language: settingsRef.current.language,
          dialect: activeDialect,
          autoDetectLang: settingsRef.current.autoDetectLang,
          forceSearch,
          networkTier,
          image: attachedImage
            ? { data: attachedImage.base64, mimeType: attachedImage.mimeType }
            : null,
        });

        const startedAt = performance.now();
        let firstTextMs: number | undefined;
        let fullReply = '';
        let botAnim: AnimationState = 'talking';
        let botEmotion: EmotionState = 'happy';
        let sources: SearchSource[] = [];
        let usedSearch = willSearch;
        let usedUnaryFallback = false;

        const botMsgId = makeId('msg');
        const initialBotMsg: ChatMessage = {
          id: botMsgId,
          role: 'assistant',
          text: '',
          animation: 'talking',
          emotion: 'happy',
          sources: [],
          usedSearch: willSearch,
          timestamp: Date.now(),
          streaming: true,
        };

        const speechSession = audioEngine.beginSpeechStreamSession(
          'happy',
          botMsgId,
          () => {
            if (turnSeq === activeTurnSeqRef.current) {
              setRobotMode('talking');
            }
          }
        );

        const upsertStreamingBotText = (nextText: string) => {
          setMessages((prev) => {
            const exists = prev.some((m) => m.id === botMsgId);
            if (!exists) {
              return [...prev, { ...initialBotMsg, text: nextText }];
            }
            return prev.map((m) =>
              m.id === botMsgId ? { ...m, text: nextText } : m
            );
          });
        };

        // Try ultra-low-latency SSE streaming first, with clean timeout + warmup-safe unary /api/chat fallback
        let phraseBuf = '';
        const streamTimeout = window.setTimeout(
          () => turnAbort.abort(new Error('timeout')),
          networkTier === 'slow' ? 40_000 : 34_000
        );

        try {
          const streamRes = await fetch('/api/chat/stream', {
            method: 'POST',
            headers: requestHeaders,
            signal: turnAbort.signal,
            body: requestBody,
          });

          const contentType = streamRes.headers.get('content-type') || '';
          if (!streamRes.ok || !streamRes.body || !contentType.includes('text/event-stream')) {
            const parsedErr = await safeParseResponseJson(streamRes);
            const err = new Error(
              parsedErr.errorMessage || 'تعذر بدء البث المباشر للرد.'
            ) as Error & { status?: number; isHtmlError?: boolean };
            err.status = parsedErr.status;
            err.isHtmlError = parsedErr.isHtmlError;
            throw err;
          }

          const reader = streamRes.body.getReader();
          const decoder = new TextDecoder();
          let sseBuf = '';

          const handleSseBlock = (block: string) => {
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of block.split(/\r?\n/)) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
            }
            const dataStr = dataLines.join('\n').trim();
            if (!dataStr) return;

            const parsed = safeParseJsonText<{
              delta?: string;
              animation?: AnimationState;
              emotion?: EmotionState;
              sources?: SearchSource[];
              usedSearch?: boolean;
              error?: string;
              status?: number;
            }>(dataStr);
            if (!parsed.ok) return;

            if (eventName === 'error') {
              const err = new Error(parsed.data.error || 'تعذر إكمال الرد.') as Error & {
                status?: number;
              };
              err.status = parsed.data.status;
              throw err;
            }

            if (eventName === 'chunk' && parsed.data.delta) {
              if (firstTextMs === undefined) {
                firstTextMs = Math.round(performance.now() - startedAt);
                reportLatencySample(firstTextMs);
                setRobotMode('talking');
                setAnimation('talking');
                setEmotion('happy');
              }
              fullReply += parsed.data.delta;
              upsertStreamingBotText(fullReply);

              phraseBuf += parsed.data.delta;
              let extracted = extractSpeakablePhrase(phraseBuf, false);
              while (extracted.phrase) {
                speechSession.enqueuePhrase(extracted.phrase);
                phraseBuf = extracted.rest;
                extracted = extractSpeakablePhrase(phraseBuf, false);
              }
            }

            if (eventName === 'done') {
              if (parsed.data.animation) botAnim = parsed.data.animation;
              if (parsed.data.emotion) botEmotion = parsed.data.emotion;
              if (Array.isArray(parsed.data.sources)) sources = parsed.data.sources;
              if (typeof parsed.data.usedSearch === 'boolean') {
                usedSearch = parsed.data.usedSearch;
              }
            }
          };

          while (true) {
            if (turnAbort.signal.aborted || turnSeq !== activeTurnSeqRef.current) {
              reader.cancel().catch(() => {});
              break;
            }
            const { value, done } = await reader.read();
            if (done) break;
            sseBuf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
            let sepIdx: number;
            while ((sepIdx = sseBuf.indexOf('\n\n')) !== -1) {
              const block = sseBuf.slice(0, sepIdx).trim();
              sseBuf = sseBuf.slice(sepIdx + 2);
              if (block) handleSseBlock(block);
            }
          }
          if (sseBuf.trim()) {
            handleSseBlock(sseBuf.trim());
          }
        } catch (streamErr) {
          speechSession.abort();
          if (turnSeq !== activeTurnSeqRef.current) return;
          if (turnAbort.signal.aborted && !String(turnAbort.signal.reason || '').includes('timeout')) {
            return;
          }
          const errStatus = (streamErr as { status?: number })?.status ?? 0;
          const isHtmlErr = Boolean((streamErr as { isHtmlError?: boolean })?.isHtmlError);
          // Non-retryable client/key errors (400/403/429/503 API key missing JSON) surface immediately
          if (
            !isHtmlErr &&
            (errStatus === 400 ||
              errStatus === 403 ||
              errStatus === 429 ||
              isMissingApiKeyError(errStatus, (streamErr as Error).message))
          ) {
            throw streamErr;
          }

          // Otherwise fall back seamlessly to unary /api/chat with HTML-warmup & weak-network retries
          if (!fullReply.trim()) {
            usedUnaryFallback = true;
            if (isHtmlErr) {
              setServerWarming(true);
            }
            let parsed;
            try {
              parsed = await fetchJsonWithWarmupRetry<{
                reply?: string;
                animation?: AnimationState;
                emotion?: EmotionState;
                sources?: SearchSource[];
                usedSearch?: boolean;
              }>(
                '/api/chat',
                {
                  method: 'POST',
                  headers: requestHeaders,
                  body: requestBody,
                  timeoutMs: 22_000,
                  maxRetries: isHtmlErr ? 5 : 2,
                  retryDelayMs: 1200,
                  onWarmupRetry: () => setServerWarming(true),
                },
                turnAbort.signal
              );
            } finally {
              setServerWarming(false);
            }

            if (!parsed.ok || !parsed.data) {
              throw new Error(
                parsed.errorMessage || 'تعذر الحصول على رد من الذكاء الاصطناعي.'
              );
            }

            firstTextMs = Math.round(performance.now() - startedAt);
            reportLatencySample(firstTextMs);
            fullReply = parsed.data.reply?.trim() || 'أهلاً بك!';
            botAnim = parsed.data.animation || 'talking';
            botEmotion = parsed.data.emotion || 'happy';
            sources = parsed.data.sources ?? [];
            usedSearch = Boolean(parsed.data.usedSearch);
          } else {
            throw streamErr;
          }
        } finally {
          window.clearTimeout(streamTimeout);
        }

        if (turnSeq !== activeTurnSeqRef.current) {
          speechSession.abort();
          return;
        }

        const finalReply = fullReply.trim() || 'أهلاً بك! كيف يمكنني مساعدتك اليوم؟';
        lastFailedTurnRef.current = null;

        setAnimation(botAnim);
        setEmotion(botEmotion);
        setRobotMode('talking');

        const finalBotMsg: ChatMessage = {
          id: botMsgId,
          role: 'assistant',
          text: finalReply,
          animation: botAnim,
          emotion: botEmotion,
          sources,
          usedSearch,
          timestamp: Date.now(),
          streaming: false,
          latency: {
            firstTextMs,
            totalMs: Math.round(performance.now() - startedAt),
          },
        };

        setMessages([...priorMessages, userMsg, finalBotMsg]);
        await persistTurnIfAllowed(priorMessages, userMsg, finalBotMsg);

        if (usedUnaryFallback) {
          await audioEngine.speakText(finalReply, undefined, botEmotion, botMsgId);
        } else {
          const tail = extractSpeakablePhrase(phraseBuf, true);
          if (tail.phrase) {
            speechSession.enqueuePhrase(tail.phrase);
          }
          await speechSession.finish();
        }

        if (turnSeq !== activeTurnSeqRef.current) return;

        if (botAnim === 'talking' || botAnim === 'searching') {
          setAnimation('idle');
          setEmotion('happy');
        } else {
          setAnimation(botAnim);
          setEmotion(botEmotion);
        }
        setRobotMode('idle');

        if (fromVoice && settingsRef.current.continuousMode) {
          audioEngine.startRecording();
        }
      } catch (err) {
        if (turnSeq !== activeTurnSeqRef.current) return;
        const turnAbortReason = String(turnAbort.signal.reason || '');
        const isUserCancelled =
          turnAbort.signal.aborted && !turnAbortReason.includes('timeout');
        if ((err as Error).name === 'AbortError' && isUserCancelled) {
          return;
        }
        const errMessage = err instanceof Error ? err.message : String(err ?? '');
        const isTimeoutErr =
          turnAbortReason.includes('timeout') ||
          (err as Error).name === 'AbortError' ||
          /timeout/i.test(errMessage);
        if (!isMissingApiKeyError((err as { status?: number })?.status ?? 0, errMessage)) {
          console.warn('[Robo Baby AI] Chat request notice:', errMessage);
        }
        setAnimation('error');
        setEmotion('error');
        setRobotMode('error');
        const msg = isTimeoutErr
          ? 'انتهت مهلة الاتصال بالخادم بسبب ضعف الشبكة. اضغط إعادة المحاولة.'
          : err instanceof TypeError
            ? 'تعذر الوصول إلى الخادم. تحقق من اتصالك بالإنترنت ثم أعد المحاولة.'
            : err instanceof Error
              ? err.message
              : 'حدث خطأ أثناء الاتصال بالمساعد.';
        setErrorBanner(msg);
      } finally {
        if (turnSeq === activeTurnSeqRef.current) {
          setIsSending(false);
        }
      }
    },
    [
      audioEngine,
      handleTriggerAnimation,
      handleUpdateSettings,
      isOnline,
      networkTier,
      pendingImage,
      persistTurnIfAllowed,
      reportLatencySample,
    ]
  );

  processInputRef.current = processUserMessage;

  const handleRetryLastFailed = useCallback(() => {
    const failed = lastFailedTurnRef.current;
    if (!failed) return;
    setErrorBanner(null);
    void refreshConnectionHealth();
    void processUserMessage(
      failed.text,
      failed.forceSearch,
      failed.fromVoice,
      failed.image,
      true
    );
  }, [processUserMessage, refreshConnectionHealth]);

  const handlePreviewVoice = useCallback(
    async (voiceId: VoiceId) => {
      audioEngine.primeAudio();
      const preset = getVoicePreset(voiceId);
      setAnimation('talking');
      setEmotion('happy');
      setRobotMode('talking');
      const played = await audioEngine.speakText(
        `مرحباً، أنا رفيقك الذكي ثلاثي الأبعاد، وهذا هو ${preset.labelAr}.`,
        voiceId,
        'happy',
        undefined,
        true
      );
      if (played) {
        setAnimation('idle');
        setEmotion('happy');
        setRobotMode('idle');
      }
    },
    [audioEngine]
  );

  const cancelAllProcessing = useCallback(() => {
    activeTurnSeqRef.current += 1;
    chatAbortRef.current?.abort();
    audioEngine.stopSpeaking();
    audioEngine.stopRecording();
    setIsSending(false);
    setErrorBanner(null);
  }, [audioEngine]);

  const handleSelectConversation = useCallback(
    async (convId: string) => {
      cancelAllProcessing();
      setActiveConvId(convId);
      if (user && isOnline) {
        try {
          const sqlMsgs = await fetchSqlConversationMessages(convId);
          if (sqlMsgs && sqlMsgs.length > 0) {
            setMessages(sqlMsgs);
            setShowTranscript(true);
            setDrawerTab(null);
            return;
          }
          const loaded = await fetchConversationMessages(user.uid, convId);
          setMessages(loaded);
          setShowTranscript(true);
          setDrawerTab(null);
          return;
        } catch (err) {
          console.warn('Failed loading conversation:', err instanceof Error ? err.message : err);
        }
      }
      const cached = loadLocalCache().messagesByConv[convId] ?? [];
      setMessages(cached);
      setShowTranscript(true);
      setDrawerTab(null);
    },
    [cancelAllProcessing, isOnline, user]
  );

  const handleNewConversation = useCallback(() => {
    cancelAllProcessing();
    setActiveConvId(makeId('conv'));
    setMessages([]);
    setPendingImage(null);
    setAnimation('waving');
    setEmotion('happy');
    setRobotMode(isOnline ? 'idle' : 'offline');
    setDrawerTab(null);
  }, [cancelAllProcessing, isOnline]);

  const handleDeleteConversation = useCallback(
    async (convId: string) => {
      setConversations((prev) => prev.filter((c) => c.id !== convId));
      const cache = loadLocalCache();
      delete cache.messagesByConv[convId];
      saveLocalCache(
        cache.conversations.filter((c) => c.id !== convId),
        cache.messagesByConv
      );
      if (activeConvId === convId) {
        setActiveConvId(makeId('conv'));
        setMessages([]);
      }
      if (user) {
        await Promise.allSettled([
          deleteConversationRemote(user.uid, convId),
          deleteSqlConversation(convId),
        ]);
      }
    },
    [activeConvId, user]
  );

  const handleClearAllMemory = useCallback(async () => {
    setConversations([]);
    setMessages([]);
    setActiveConvId(makeId('conv'));
    saveLocalCache([], {});
    if (user) {
      await Promise.allSettled([
        clearAllConversationsRemote(user.uid),
        clearSqlConversations(),
      ]);
    }
  }, [user]);

  const handleToggleSaveMemory = useCallback(
    async (next: boolean) => {
      setSaveMemory(next);
      if (user) {
        await Promise.allSettled([
          updateUserSettingsRemote(user.uid, settings, next),
          updateSqlPreferences({ saveMemory: next }),
        ]);
      }
    },
    [settings, user]
  );

  const handleAddMemoryFact = useCallback(
    async (category: string, factValue: string): Promise<string | null> => {
      const res = await addUserMemoryFact({ category, factValue });
      if (!res.ok) return res.error || 'تعذر الحفظ.';
      if (res.fact) {
        setMemoryFacts((prev) => [res.fact!, ...prev.filter((f) => f.id !== res.fact!.id)]);
      }
      return null;
    },
    []
  );

  const handleDeleteMemoryFact = useCallback(async (id: number) => {
    setMemoryFacts((prev) => prev.filter((f) => f.id !== id));
    await deleteUserMemoryFact(id);
  }, []);

  const handleSearchKnowledge = useCallback(async (q: string) => {
    const rows = await fetchKnowledgeEntries(q);
    setKnowledgeEntries(rows);
  }, []);

  const handleAddKnowledgeEntry = useCallback(
    async (topic: string, title: string, content: string): Promise<string | null> => {
      const res = await addKnowledgeEntry({ topic, title, content });
      if (!res.ok) return res.error || 'تعذر الحفظ.';
      if (res.entry) {
        setKnowledgeEntries((prev) => [res.entry!, ...prev]);
      }
      return null;
    },
    []
  );

  const handleDeleteKnowledgeEntry = useCallback(async (id: number) => {
    setKnowledgeEntries((prev) => prev.filter((k) => k.id !== id));
    await deleteKnowledgeEntry(id);
  }, []);

  const lastAssistantMessage = [...messages]
    .reverse()
    .find((m) => m.role === 'assistant');

  const currentVoiceLabel = getVoicePreset(settings.voiceId).labelAr;
  const currentDialectLabel =
    ARABIC_DIALECTS.find((d) => d.id === settings.dialect)?.labelAr ?? 'تلقائي';
  const currentAnimLabel =
    ANIMATION_CATALOG.find((a) => a.id === animation)?.labelAr ?? animation;

  const showInitialGreeting =
    messages.length === 0 &&
    !isSending &&
    !audioEngine.isRecording &&
    !audioEngine.isLiveConnected &&
    !audioEngine.isTranscribing &&
    robotMode === 'idle';

  return (
    <div
      className="relative w-screen h-screen overflow-hidden bg-[#16191d] text-white select-none"
      data-robot-mode={robotMode}
      data-robot-animation={animation}
    >
      {/* Full-Viewport 3D Character & Golden-Hour Airfield Stage */}
      <div className="absolute inset-0 z-0">
        <RobotStage
          animation={animation}
          emotion={emotion}
          robotMode={robotMode}
          appearance={{
            outfit: settings.outfit,
            primaryColor: settings.primaryColor,
            accentColor: settings.accentColor,
            eyeColor: settings.eyeColor,
          }}
          persona={persona}
          ecoMode={settings.ecoMode}
          networkTier={networkTier}
          moveTarget={moveTarget}
          analyserNode={audioEngine.analyserNode}
          isSpeaking={audioEngine.isSpeaking}
          onExportReady={handleExportReady}
        />
      </div>

      {/* Measured Contrast Scrim Behind Lower Text & Controls */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-10"
        style={{
          background:
            'linear-gradient(transparent 55%, rgba(0,0,0,0.35) 80%, rgba(0,0,0,0.85))',
        }}
      />

      {/* Top Persona Switcher (طفل | شاب) */}
      <div
        role="group"
        aria-label="اختيار الرفيق"
        className="fixed top-3.5 left-1/2 -translate-x-1/2 z-30 flex items-center gap-1 p-1 rounded-[22px] bg-[#121418]/75 backdrop-blur-md border border-white/10 shadow-lg"
      >
        <button
          type="button"
          aria-pressed={persona === 'kid'}
          onClick={() => handleSelectPersona('kid')}
          className={`px-[18px] py-[7px] rounded-[18px] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2 ${
            persona === 'kid'
              ? 'bg-[#1f8bff] text-white'
              : 'text-white/75 hover:text-white'
          }`}
        >
          طفل
        </button>
        <button
          type="button"
          aria-pressed={persona === 'man'}
          onClick={() => handleSelectPersona('man')}
          className={`px-[18px] py-[7px] rounded-[18px] text-sm font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-2 ${
            persona === 'man'
              ? 'bg-[#1f8bff] text-white'
              : 'text-white/75 hover:text-white'
          }`}
        >
          شاب
        </button>
      </div>

      {/* Offline / Error Status Notice (Top-Center Below Switcher Only When Active) */}
      {(!isOnline || errorBanner) && (
        <div className="fixed top-16 inset-x-0 z-30 mx-auto max-w-md px-4">
          <div
            role="status"
            className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl border border-amber-500/40 bg-[#1a1508]/95 text-amber-200 text-xs shadow-xl"
          >
            <div className="flex items-center gap-2 min-w-0">
              {!isOnline && <WifiOff className="w-4 h-4 shrink-0" />}
              <span className="line-clamp-2 leading-relaxed">
                {!isOnline
                  ? 'وضع عدم الاتصال: المحادثة الذكية والبحث المباشر يحتاجان للإنترنت، بينما سجل المحادثات المحفوظ متاح.'
                  : errorBanner}
              </span>
            </div>
            {errorBanner && (
              <div className="flex items-center gap-2 shrink-0">
                {lastFailedTurnRef.current && isOnline && (
                  <button
                    type="button"
                    onClick={handleRetryLastFailed}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-400/20 text-amber-200 hover:bg-amber-400/35 font-bold cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>إعادة المحاولة</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setErrorBanner(null);
                    if (robotMode === 'error') {
                      setRobotMode('idle');
                      if (!MOVEMENT_ANIMATIONS.has(animationRef.current)) {
                        setAnimation('idle');
                        setEmotion('neutral');
                      }
                    }
                  }}
                  className="text-amber-300 hover:text-white font-bold cursor-pointer"
                >
                  إغلاق
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Conversation History Drawer (Opens on "المحادثة") */}
      {showTranscript && (
        <aside
          aria-label="سجل المحادثة الحالية"
          className="fixed z-30 top-4 left-3 right-3 max-h-[48vh] lg:right-auto lg:left-5 lg:top-5 lg:bottom-6 lg:max-h-none lg:w-[370px] flex flex-col rounded-3xl border border-white/15 bg-[#12161d]/94 shadow-2xl overflow-hidden select-text"
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
            <div className="flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#1688f7]" />
              <span className="text-xs font-bold text-white">المحادثة والردود الصوتية</span>
            </div>
            <button
              type="button"
              onClick={() => setShowTranscript(false)}
              className="text-xs text-slate-300 hover:text-white px-2 py-1 rounded-lg hover:bg-white/10"
            >
              إخفاء
            </button>
          </div>
          <div className="flex-1 overflow-y-auto robo-scroll p-3.5 space-y-2.5">
            {messages.length === 0 ? (
              <p className="text-xs text-slate-400 text-center py-8">
                اسألني أي سؤال صوتياً أو كتابياً، أو أرفق صورة لتحليلها.
              </p>
            ) : (
              messages.map((msg) => {
                const isPlayingThis =
                  audioEngine.isSpeaking && audioEngine.speakingMessageId === msg.id;
                return (
                  <div
                    key={msg.id}
                    className={`p-3 rounded-2xl text-xs leading-relaxed ${
                      msg.role === 'user'
                        ? 'bg-[#1688f7]/20 border border-[#1688f7]/35 text-white mr-5'
                        : 'bg-white/8 border border-white/10 text-slate-100 ml-4'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <span className="font-semibold text-[11px] text-slate-300">
                        {msg.role === 'user' ? 'أنت' : 'الرفيق الذكي'}
                      </span>
                      {msg.role === 'assistant' && (
                        <button
                          type="button"
                          onClick={() => handleReplayMessage(msg)}
                          aria-label={
                            isPlayingThis
                              ? 'إيقاف صوت هذه الإجابة'
                              : 'تشغيل صوت هذه الإجابة'
                          }
                          className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold transition-colors ${
                            isPlayingThis
                              ? 'bg-amber-400 text-slate-950'
                              : 'bg-[#1688f7]/25 text-sky-200 hover:bg-[#1688f7]/40'
                          }`}
                        >
                          {isPlayingThis ? (
                            <>
                              <Square className="w-2.5 h-2.5" />
                              <span>إيقاف</span>
                            </>
                          ) : (
                            <>
                              <Play className="w-2.5 h-2.5" />
                              <span>استماع</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>

                    {msg.imagePreviewUrl && (
                      <img
                        src={msg.imagePreviewUrl}
                        alt="الصورة المرفقة"
                        className="mb-2 max-h-36 rounded-xl border border-white/15 object-cover"
                      />
                    )}

                    <p className="whitespace-pre-wrap">{msg.text}</p>

                    {msg.sources && msg.sources.length > 0 && (
                      <div className="mt-2.5 pt-2 border-t border-white/10 space-y-1">
                        <div className="flex items-center gap-1 text-[11px] font-semibold text-sky-300">
                          <CheckCircle2 className="w-3 h-3 text-emerald-400 shrink-0" />
                          <span>مصادر مؤكدة من الويب:</span>
                        </div>
                        {msg.sources.map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-1 text-[11px] text-sky-300 hover:underline truncate"
                          >
                            <ExternalLink className="w-3 h-3 shrink-0" />
                            <span className="truncate">{src.title}</span>
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })
            )}
            <div ref={transcriptEndRef} />
          </div>
        </aside>
      )}

      {/* Centered Reference UI Overlay Stack */}
      <main className="pointer-events-none fixed inset-x-0 bottom-0 z-20 flex flex-col items-center px-4 pb-4 sm:pb-5">
        {/* Centered Greeting / Live Companion Text */}
        <div className="pointer-events-auto w-full max-w-[460px] text-center mb-5 select-text">
          {showInitialGreeting ? (
            <>
              <h1 className="text-[22px] sm:text-[26px] font-bold text-white tracking-tight leading-snug drop-shadow-[0_1px_6px_rgba(0,0,0,0.6)]">
                مرحباً يا صديقي!
              </h1>
              <p className="mt-1.5 text-[15px] font-medium text-white/75 drop-shadow-[0_1px_6px_rgba(0,0,0,0.6)]">
                أنا هنا، ماذا تريد أن نفعل اليوم؟
              </p>
            </>
          ) : lastAssistantMessage?.streaming && lastAssistantMessage.text ? (
            <div className="space-y-1.5">
              <p className="text-[15px] sm:text-base font-semibold text-white line-clamp-3 leading-relaxed drop-shadow-[0_1px_8px_rgba(0,0,0,0.85)]">
                {lastAssistantMessage.text}
              </p>
              <div className="flex items-center justify-center gap-3 text-xs text-white/80 drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]">
                {audioEngine.isSpeaking && (
                  <button
                    type="button"
                    onClick={audioEngine.togglePauseSpeaking}
                    className="inline-flex items-center gap-1 hover:text-white font-semibold cursor-pointer"
                  >
                    {audioEngine.isPaused ? (
                      <>
                        <Play className="w-3 h-3" />
                        <span>متابعة الصوت</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3 h-3" />
                        <span>إيقاف مؤقت</span>
                      </>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowTranscript(true)}
                  className="hover:text-white font-semibold cursor-pointer"
                >
                  عرض النص كاملاً
                </button>
              </div>
            </div>
          ) : isSending || audioEngine.isRecording || audioEngine.isLiveConnected || audioEngine.isTranscribing ? (
            <>
              <h1 className="text-[22px] sm:text-[24px] font-bold text-white leading-snug drop-shadow-[0_1px_6px_rgba(0,0,0,0.6)]">
                {audioEngine.isTranscribing
                  ? 'جاري فهم كلامك...'
                  : audioEngine.isRecording
                    ? 'أنا أستمع إليك...'
                    : audioEngine.isLiveConnected
                      ? 'محادثة صوتية مباشرة'
                      : serverWarming
                        ? 'جاري تجهيز الخادم والاتصال...'
                        : MODE_LABELS[robotMode]}
              </h1>
              <p className="mt-1.5 text-[14px] font-medium text-white/75 drop-shadow-[0_1px_6px_rgba(0,0,0,0.6)]">
                {currentAnimLabel} · {currentVoiceLabel}
              </p>
            </>
          ) : lastAssistantMessage ? (
            <div className="space-y-1.5">
              <p className="text-[15px] sm:text-base font-semibold text-white line-clamp-2 leading-relaxed drop-shadow-[0_1px_8px_rgba(0,0,0,0.85)]">
                {lastAssistantMessage.text}
              </p>
              <div className="flex items-center justify-center gap-3 text-xs text-white/80 drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)]">
                {audioEngine.isSpeaking ? (
                  <button
                    type="button"
                    onClick={audioEngine.togglePauseSpeaking}
                    className="inline-flex items-center gap-1 hover:text-white font-semibold cursor-pointer"
                  >
                    {audioEngine.isPaused ? (
                      <>
                        <Play className="w-3 h-3" />
                        <span>متابعة الصوت</span>
                      </>
                    ) : (
                      <>
                        <Pause className="w-3 h-3" />
                        <span>إيقاف مؤقت</span>
                      </>
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleReplayMessage(lastAssistantMessage)}
                    className="inline-flex items-center gap-1 hover:text-white font-semibold cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    <span>إعادة الصوت</span>
                  </button>
                )}
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={() => setShowTranscript(true)}
                  className="hover:text-white font-semibold cursor-pointer"
                >
                  عرض التفاصيل
                </button>
              </div>
            </div>
          ) : (
            <p className="text-[15px] font-semibold text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.6)]">
              {MODE_LABELS[robotMode]} · {currentAnimLabel}
            </p>
          )}
        </div>

        {/* Three Primary Circular Controls (Speaker | Bright Blue Mic | Keyboard) */}
        <div
          dir="ltr"
          className="pointer-events-auto flex items-center justify-center gap-6 mb-3.5"
        >
          {/* Left Circle: Speaker Mute/Unmute */}
          <button
            type="button"
            onClick={audioEngine.toggleMute}
            aria-pressed={!audioEngine.isMuted}
            aria-label={audioEngine.isMuted ? 'تفعيل الصوت التلقائي' : 'كتم الصوت التلقائي'}
            title={audioEngine.isMuted ? 'تفعيل الصوت' : 'كتم الصوت'}
            className={`w-[62px] h-[62px] sm:w-[68px] sm:h-[68px] rounded-full bg-[#283446]/88 hover:bg-[#334257] text-white flex items-center justify-center shadow-lg transition-all active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-3 ${
              audioEngine.isMuted ? 'opacity-50' : 'opacity-100'
            }`}
          >
            {audioEngine.isMuted ? (
              <VolumeX className="w-[26px] h-[26px]" />
            ) : (
              <Volume2 className="w-[26px] h-[26px]" />
            )}
          </button>

          {/* Center Large Blue Circle: Main Voice Mic / Interrupt */}
          <button
            type="button"
            onClick={() => {
              audioEngine.primeAudio();
              if (audioEngine.isSpeaking) {
                audioEngine.stopSpeaking();
              } else {
                audioEngine.startRecording();
              }
            }}
            disabled={audioEngine.isTranscribing}
            aria-pressed={audioEngine.isRecording || audioEngine.isLiveConnected}
            aria-label={
              audioEngine.isSpeaking
                ? 'إيقاف الصوت'
                : audioEngine.isRecording
                  ? 'إيقاف التسجيل'
                  : 'ابدأ التحدث'
            }
            className={`w-[82px] h-[82px] sm:w-[90px] sm:h-[90px] rounded-full flex items-center justify-center shadow-xl transition-transform active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-3 ${
              audioEngine.isSpeaking
                ? 'bg-amber-400 text-slate-950'
                : audioEngine.isRecording || audioEngine.isLiveConnected
                  ? 'bg-[#1f8bff] text-white mic-live-pulse'
                  : 'bg-[#1f8bff] hover:bg-[#3497ff] text-white'
            }`}
          >
            {audioEngine.isSpeaking ? (
              <Square className="w-8 h-8" />
            ) : (
              <Mic className="w-[34px] h-[34px]" />
            )}
          </button>

          {/* Right Circle: Keyboard / Focus Text Input */}
          <button
            type="button"
            onClick={() => {
              setDockCollapsed(false);
              window.setTimeout(() => textInputRef.current?.focus(), 40);
            }}
            aria-label="لوحة المفاتيح"
            title="لوحة المفاتيح"
            className="w-[62px] h-[62px] sm:w-[68px] sm:h-[68px] rounded-full bg-[#283446]/88 hover:bg-[#334257] text-white flex items-center justify-center shadow-lg transition-transform active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-white focus-visible:outline-offset-3"
          >
            <Keyboard className="w-[26px] h-[26px]" />
          </button>
        </div>

        {/* Secondary Row: Conversation (Right in RTL) | Down Arrow | Settings (Left in RTL) */}
        <div className="pointer-events-auto w-full max-w-[460px] flex items-center justify-between px-7 sm:px-9 mb-3.5 text-[15px] text-white/75">
          <button
            type="button"
            onClick={() => setShowTranscript((v) => !v)}
            aria-label="عرض سجل المحادثة الحالية"
            className="min-h-[44px] px-2 font-medium hover:text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)] transition-colors whitespace-nowrap cursor-pointer"
          >
            المحادثة
          </button>

          <button
            type="button"
            onClick={() => setDockCollapsed((v) => !v)}
            aria-label={dockCollapsed ? 'إظهار شريط الإدخال' : 'إخفاء'}
            className="w-11 h-11 rounded-full bg-[#1e2024]/90 hover:bg-[#2b2e35] text-white flex items-center justify-center shadow-md transition-transform active:scale-95 cursor-pointer"
          >
            {dockCollapsed ? (
              <ArrowUp className="w-5 h-5" />
            ) : (
              <ArrowDown className="w-5 h-5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setDrawerTab('appearance')}
            aria-label="إعدادات الشخصية والأداء"
            className="min-h-[44px] px-2 font-medium hover:text-white drop-shadow-[0_1px_6px_rgba(0,0,0,0.8)] transition-colors whitespace-nowrap cursor-pointer"
          >
            الإعدادات
          </button>
        </div>

        {/* Bottom Floating Dark Pill Input Bar */}
        {!dockCollapsed && (
          <div className="pointer-events-auto relative w-full max-w-[488px]">
            {/* + Quick Actions Popover */}
            {showPlusMenu && (
              <div
                role="menu"
                dir="rtl"
                aria-label="خيارات إضافية"
                className="absolute bottom-16 left-0 w-56 rounded-2xl border border-white/15 bg-[#151921]/96 backdrop-blur-md p-1.5 shadow-2xl space-y-1 z-30"
              >
                <button
                  type="button"
                  onClick={() => {
                    setShowPlusMenu(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-100 hover:bg-white/10 text-right"
                >
                  <ImagePlus className="w-4 h-4 text-[#1f8bff]" />
                  <span>إرفاق صورة للتحليل</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setWebSearchMode((v) => !v);
                    setShowPlusMenu(false);
                  }}
                  className="w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-semibold text-slate-100 hover:bg-white/10 text-right"
                >
                  <span className="flex items-center gap-2.5">
                    <Search className="w-4 h-4 text-sky-400" />
                    <span>بحث مباشر في الإنترنت</span>
                  </span>
                  {webSearchMode && (
                    <span className="text-[11px] text-emerald-400 font-bold">مفعّل</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPlusMenu(false);
                    setDrawerTab('animations');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-100 hover:bg-white/10 text-right"
                >
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>الحركات ({ANIMATION_CATALOG.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowPlusMenu(false);
                    setDrawerTab('voices');
                  }}
                  className="w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-100 hover:bg-white/10 text-right"
                >
                  <Volume2 className="w-4 h-4 text-emerald-400" />
                  <span>الأصوات واللهجات ({currentDialectLabel})</span>
                </button>
              </div>
            )}

            {/* Attached Image Preview Strip */}
            {pendingImage && (
              <div className="mb-2 flex items-center justify-between gap-2 px-3 py-1.5 rounded-2xl bg-[#151921]/95 border border-white/15">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={pendingImage.dataUrl}
                    alt="معاينة الصورة"
                    className="w-9 h-9 rounded-lg object-cover border border-white/15"
                  />
                  <span className="text-xs text-slate-200 truncate">{pendingImage.name}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingImage(null)}
                  aria-label="إزالة الصورة المرفقة"
                  className="p-1 text-slate-400 hover:text-rose-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Hidden File Input for Image Analysis */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageFileSelect}
              className="hidden"
              aria-label="اختيار صورة للتحليل"
            />

            {/* Main Dark Pill Bar (matches attached .bar layout: + | input | mic | wave/send) */}
            <form
              dir="ltr"
              onSubmit={(e) => {
                e.preventDefault();
                processUserMessage(inputText, webSearchMode, false);
              }}
              className="flex items-center gap-3 h-[58px] rounded-[29px] bg-[#121418]/92 backdrop-blur-md border border-white/10 pl-3.5 pr-1.5 shadow-2xl"
            >
              {/* Left Plus (+) Button */}
              <button
                type="button"
                onClick={() => setShowPlusMenu((v) => !v)}
                aria-label="إضافة"
                className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  showPlusMenu || webSearchMode
                    ? 'bg-[#1f8bff]/25 text-[#4da6ff]'
                    : 'text-white hover:bg-white/10'
                }`}
              >
                <Plus className="w-[26px] h-[26px]" />
              </button>

              {/* RTL Text Input */}
              <input
                ref={textInputRef}
                type="text"
                dir="rtl"
                value={inputText}
                onChange={(e) => setInputText(e.target.value)}
                placeholder={
                  webSearchMode ? 'ابحث في الإنترنت واسألني...' : 'اسأل أي شيء'
                }
                aria-label="اكتب سؤالك"
                className="flex-1 min-w-0 bg-transparent px-1 py-2 text-[17px] text-white placeholder:text-white/50 focus:outline-none text-right"
              />

              {/* Live Mic Mute Toggle (Shown during active Live stream) */}
              {audioEngine.isLiveConnected && (
                <button
                  type="button"
                  onClick={() => audioEngine.setMicMuted(!audioEngine.micMuted)}
                  aria-label={audioEngine.micMuted ? 'إلغاء كتم الميكروفون' : 'كتم الميكروفون'}
                  className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 cursor-pointer ${
                    audioEngine.micMuted
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-white hover:bg-white/10'
                  }`}
                >
                  {audioEngine.micMuted ? (
                    <MicOff className="w-5 h-5" />
                  ) : (
                    <Mic className="w-5 h-5" />
                  )}
                </button>
              )}

              {/* Dictation Mic Icon Inside Bar */}
              <button
                type="button"
                onClick={() => {
                  audioEngine.primeAudio();
                  audioEngine.startRecording();
                }}
                disabled={audioEngine.isTranscribing}
                aria-label="إدخال صوتي"
                className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                  audioEngine.isRecording
                    ? 'text-emerald-400 bg-emerald-500/15'
                    : 'text-white hover:bg-white/10'
                }`}
              >
                <Mic className="w-6 h-6" />
              </button>

              {/* Rightmost Blue Action Button: Stop Speech | Send Message | Live Voice Mode */}
              {inputText.trim() || pendingImage ? (
                <button
                  type="submit"
                  aria-label="إرسال"
                  className="w-[46px] h-[46px] rounded-full bg-[#1f8bff] text-white flex items-center justify-center hover:bg-[#3497ff] transition-colors shrink-0 cursor-pointer"
                >
                  <Send className="w-5 h-5" />
                </button>
              ) : audioEngine.isSpeaking ? (
                <button
                  type="button"
                  onClick={audioEngine.stopSpeaking}
                  aria-label="مقاطعة وإيقاف الصوت"
                  className="w-[46px] h-[46px] rounded-full bg-amber-400 text-slate-950 flex items-center justify-center hover:bg-amber-300 transition-colors shrink-0 cursor-pointer"
                >
                  <Square className="w-5 h-5" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    audioEngine.primeAudio();
                    audioEngine.startLiveSession();
                  }}
                  disabled={audioEngine.isLiveConnecting}
                  aria-label={
                    audioEngine.isLiveConnected
                      ? 'إنهاء وضع الصوت المباشر'
                      : 'وضع الصوت'
                  }
                  title="وضع الصوت المباشر Live"
                  className={`w-[46px] h-[46px] rounded-full flex items-center justify-center transition-colors shrink-0 cursor-pointer ${
                    audioEngine.isLiveConnected
                      ? 'bg-rose-500 text-white'
                      : 'bg-[#1f8bff] hover:bg-[#3497ff] text-white'
                  }`}
                >
                  <AudioLines className="w-6 h-6" />
                </button>
              )}
            </form>
          </div>
        )}
      </main>

      {/* Settings / Controls Drawer */}
      <ControlDrawer
        activeTab={drawerTab}
        onClose={() => setDrawerTab(null)}
        onTabChange={setDrawerTab}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        volume={volume}
        onUpdateVolume={setVolume}
        networkTier={networkTier}
        currentAnimation={animation}
        onTriggerAnimation={handleTriggerAnimation}
        onPreviewVoice={handlePreviewVoice}
        onExportGLB={exportGLBFn}
        user={user}
        saveMemory={saveMemory}
        onToggleSaveMemory={handleToggleSaveMemory}
        onSignIn={() => signInWithGoogle().catch((e) => setErrorBanner(e.message))}
        onSignOut={() => logOut().catch((e) => setErrorBanner(e.message))}
        conversations={conversations}
        activeConvId={activeConvId}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
        onDeleteConversation={handleDeleteConversation}
        onClearAllMemory={handleClearAllMemory}
        messages={messages}
        memoryFacts={memoryFacts}
        onAddMemoryFact={handleAddMemoryFact}
        onDeleteMemoryFact={handleDeleteMemoryFact}
        knowledgeEntries={knowledgeEntries}
        onSearchKnowledge={handleSearchKnowledge}
        onAddKnowledgeEntry={handleAddKnowledgeEntry}
        onDeleteKnowledgeEntry={handleDeleteKnowledgeEntry}
        searchLogs={searchLogs}
      />
    </div>
  );
}
