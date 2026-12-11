import { useCallback, useEffect, useRef, useState } from 'react';
import { LANGUAGES_CATALOG } from '../shared/catalog';
import {
  base64ToUint8Array,
  downsampleFloat32,
  fetchJsonWithWarmupRetry,
  isWavBytes,
  pcm16Base64ToFloat32,
  pcmFloat32ToBase64,
  safeParseJsonText,
  safeParseResponseJson,
  uint8ToBase64,
} from '../shared/safeCodec';
import type {
  AnimationState,
  ArabicDialectId,
  EmotionState,
  LanguageId,
  NetworkTier,
  SearchSource,
  UserSettings,
  VoiceId,
} from '../shared/types';

interface UseAudioEngineOptions {
  settings: UserSettings;
  volume: number;
  networkTier: NetworkTier;
  onUserTranscript: (text: string) => Promise<void> | void;
  onLiveUserTranscript?: (text: string, isFinal?: boolean) => void;
  onLiveModelTranscript?: (
    text: string,
    isFinal?: boolean,
    sources?: SearchSource[]
  ) => void;
  onLiveAnimation?: (animation: AnimationState, emotion: EmotionState) => void;
  onLiveStatus?: (status: 'in_progress' | 'idle') => void;
  onError?: (message: string) => void;
}

function createAudioContext(options?: AudioContextOptions): AudioContext {
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) {
    throw new Error('المتصفح لا يدعم تشغيل الصوت (Web Audio API).');
  }
  if (options) {
    try {
      return new Ctor(options);
    } catch {
      // iOS Safari / older WebViews may reject explicit sampleRate options
      return new Ctor();
    }
  }
  return new Ctor();
}

function computeRms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / Math.max(1, samples.length));
}

function pickSupportedRecorderMime(): string {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4;codecs=mp4a.40.2',
    'audio/mp4',
    'audio/aac',
    'audio/ogg;codecs=opus',
  ];
  for (const mime of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    } catch {
      // Ignore probe error
    }
  }
  return '';
}

function createCombinedSignal(parent: AbortSignal, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const ctrl = new AbortController();
  const onParentAbort = () => ctrl.abort(parent.reason);
  if (parent.aborted) {
    ctrl.abort(parent.reason);
  } else {
    parent.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = window.setTimeout(() => ctrl.abort(new Error('Request timeout')), timeoutMs);
  return {
    signal: ctrl.signal,
    cleanup: () => {
      window.clearTimeout(timer);
      parent.removeEventListener('abort', onParentAbort);
    },
  };
}

export interface SpeechStreamController {
  enqueuePhrase: (phrase: string) => void;
  finish: () => Promise<void>;
  abort: () => void;
}

export function useAudioEngine({
  settings,
  volume,
  networkTier,
  onUserTranscript,
  onLiveUserTranscript,
  onLiveModelTranscript,
  onLiveAnimation,
  onLiveStatus,
  onError,
}: UseAudioEngineOptions) {
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [isLiveConnected, setIsLiveConnected] = useState(false);
  const [isLiveConnecting, setIsLiveConnecting] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [micMuted, setMicMuted] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [analyserNode, setAnalyserNode] = useState<AnalyserNode | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const volumeRef = useRef(volume);
  volumeRef.current = volume;
  const networkTierRef = useRef(networkTier);
  networkTierRef.current = networkTier;
  const micMutedRef = useRef(micMuted);
  micMutedRef.current = micMuted;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;

  const onUserTranscriptRef = useRef(onUserTranscript);
  onUserTranscriptRef.current = onUserTranscript;
  const onLiveUserTranscriptRef = useRef(onLiveUserTranscript);
  onLiveUserTranscriptRef.current = onLiveUserTranscript;
  const onLiveModelTranscriptRef = useRef(onLiveModelTranscript);
  onLiveModelTranscriptRef.current = onLiveModelTranscript;
  const onLiveAnimationRef = useRef(onLiveAnimation);
  onLiveAnimationRef.current = onLiveAnimation;
  const onLiveStatusRef = useRef(onLiveStatus);
  onLiveStatusRef.current = onLiveStatus;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const streamNextStartRef = useRef(0);
  const ttsAbortRef = useRef<AbortController | null>(null);
  const transcribeAbortRef = useRef<AbortController | null>(null);
  const speechSeqRef = useRef(0);
  const ttsCacheRef = useRef<Map<string, string>>(new Map());

  // Turn-based Mic Recording refs
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const vadRafRef = useRef<number>(0);
  const isStartingRecordingRef = useRef(false);
  const recordingCancelledRef = useRef(false);

  // Live API WebSocket refs
  const liveWsRef = useRef<WebSocket | null>(null);
  const liveInputCtxRef = useRef<AudioContext | null>(null);
  const liveOutputCtxRef = useRef<AudioContext | null>(null);
  const liveOutputGainRef = useRef<GainNode | null>(null);
  const liveOutputAnalyserRef = useRef<AnalyserNode | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const liveSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const nextStartTimeRef = useRef(0);
  const liveOutputTextBufRef = useRef('');
  const liveInputTextBufRef = useRef('');
  const liveSourcesCollectRef = useRef<SearchSource[]>([]);
  const liveDesiredRef = useRef(false);
  const liveReconnectAttemptRef = useRef(0);
  const liveReconnectTimerRef = useRef<number>(0);
  const startLiveInternalRef = useRef<(isReconnect?: boolean) => Promise<void>>(async () => {});

  // Keep master GainNodes synced immediately whenever volume changes
  useEffect(() => {
    const safeGain = Math.min(1.5, Math.max(0, volume));
    if (gainNodeRef.current) {
      gainNodeRef.current.gain.value = safeGain;
    }
    if (liveOutputGainRef.current) {
      liveOutputGainRef.current.gain.value = safeGain;
    }
  }, [volume]);

  const ensurePlaybackAudioContext = useCallback(async () => {
    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const ctx = createAudioContext();
      const gain = ctx.createGain();
      gain.gain.value = Math.min(1.5, Math.max(0, volumeRef.current));
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;
      gain.connect(analyser);
      analyser.connect(ctx.destination);
      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
      analyserRef.current = analyser;
      streamNextStartRef.current = ctx.currentTime;
      setAnalyserNode(analyser);
    }
    if (audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => {});
    }
    return {
      ctx: audioCtxRef.current,
      gain: gainNodeRef.current!,
      analyser: analyserRef.current!,
    };
  }, []);

  // Call synchronously on user tap/submit so iPhone Safari/Chrome unlocks WebAudio before async fetches
  const primeAudio = useCallback(() => {
    setIsPaused(false);
    void ensurePlaybackAudioContext();
  }, [ensurePlaybackAudioContext]);

  const stopSpeaking = useCallback(() => {
    speechSeqRef.current += 1;
    if (ttsAbortRef.current) {
      ttsAbortRef.current.abort();
      ttsAbortRef.current = null;
    }
    for (const s of activeSourcesRef.current) {
      try {
        s.onended = null;
        s.stop();
        s.disconnect();
      } catch {
        // Ignore already stopped
      }
    }
    activeSourcesRef.current.clear();
    if (audioCtxRef.current) {
      if (audioCtxRef.current.state === 'suspended') {
        audioCtxRef.current.resume().catch(() => {});
      }
      streamNextStartRef.current = audioCtxRef.current.currentTime;
    }

    for (const s of liveSourcesRef.current) {
      try {
        s.onended = null;
        s.stop();
        s.disconnect();
      } catch {
        // Ignore
      }
    }
    liveSourcesRef.current.clear();
    if (liveOutputCtxRef.current) {
      if (liveOutputCtxRef.current.state === 'suspended') {
        liveOutputCtxRef.current.resume().catch(() => {});
      }
      nextStartTimeRef.current = liveOutputCtxRef.current.currentTime;
    }
    setIsPaused(false);
    setIsSpeaking(false);
    setSpeakingMessageId(null);
  }, []);

  const pauseSpeaking = useCallback(async () => {
    if (audioCtxRef.current && audioCtxRef.current.state === 'running') {
      await audioCtxRef.current.suspend().catch(() => {});
    }
    if (liveOutputCtxRef.current && liveOutputCtxRef.current.state === 'running') {
      await liveOutputCtxRef.current.suspend().catch(() => {});
    }
    setIsPaused(true);
  }, []);

  const resumeSpeaking = useCallback(async () => {
    if (audioCtxRef.current && audioCtxRef.current.state === 'suspended') {
      await audioCtxRef.current.resume().catch(() => {});
    }
    if (liveOutputCtxRef.current && liveOutputCtxRef.current.state === 'suspended') {
      await liveOutputCtxRef.current.resume().catch(() => {});
    }
    setIsPaused(false);
  }, []);

  const togglePauseSpeaking = useCallback(() => {
    if (isPaused) {
      void resumeSpeaking();
    } else {
      void pauseSpeaking();
    }
  }, [isPaused, pauseSpeaking, resumeSpeaking]);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (next) {
        stopSpeaking();
      }
      return next;
    });
  }, [stopSpeaking]);

  const playFloat32Samples = useCallback(
    async (
      float32: Float32Array,
      sampleRate: number,
      seq: number,
      messageId?: string,
      scheduleSequential = true
    ): Promise<AudioBufferSourceNode | null> => {
      if (seq !== speechSeqRef.current || float32.length === 0) return null;
      const { ctx, gain, analyser } = await ensurePlaybackAudioContext();
      if (seq !== speechSeqRef.current) return null;

      const audioBuffer = ctx.createBuffer(1, float32.length, sampleRate);
      audioBuffer.getChannelData(0).set(float32);

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      const rate = Math.min(1.8, Math.max(0.6, settingsRef.current.speechRate));
      source.playbackRate.value = rate;
      source.detune.value = (settingsRef.current.speechPitch - 1) * 700;
      source.connect(gain);

      const startAt = scheduleSequential
        ? Math.max(ctx.currentTime + 0.012, streamNextStartRef.current)
        : ctx.currentTime + 0.01;
      streamNextStartRef.current = startAt + audioBuffer.duration / rate;

      activeSourcesRef.current.add(source);
      setAnalyserNode(analyser);
      setIsSpeaking(true);
      setIsPaused(false);
      setSpeakingMessageId(messageId ?? null);

      source.onended = () => {
        activeSourcesRef.current.delete(source);
        if (activeSourcesRef.current.size === 0 && seq === speechSeqRef.current) {
          setIsSpeaking(false);
          setIsPaused(false);
          setSpeakingMessageId(null);
        }
      };
      source.start(startAt);
      return source;
    },
    [ensurePlaybackAudioContext]
  );

  const schedulePcm24Chunk = useCallback(
    async (
      pcmBase64: string,
      seq: number,
      messageId?: string
    ): Promise<AudioBufferSourceNode | null> => {
      if (seq !== speechSeqRef.current || isMutedRef.current) return null;
      const float32 = pcm16Base64ToFloat32(pcmBase64);
      return playFloat32Samples(float32, 24000, seq, messageId, true);
    },
    [playFloat32Samples]
  );

  const fetchAndPlayUnaryTts = useCallback(
    async (
      clean: string,
      activeVoice: VoiceId,
      emotion: EmotionState,
      seq: number,
      signal: AbortSignal,
      messageId?: string,
      ignoreMute = false,
      onFirstAudio?: () => void
    ): Promise<void> => {
      const cacheKey = `${activeVoice}:${emotion}:${clean}`;
      let audioBase64 = ttsCacheRef.current.get(cacheKey);

      if (!audioBase64) {
        const parsed = await fetchJsonWithWarmupRetry<{ audioBase64?: string }>(
          '/api/tts',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            timeoutMs: 22_000,
            maxRetries: 2,
            retryDelayMs: 1100,
            body: JSON.stringify({
              text: clean,
              voiceId: activeVoice,
              emotion,
            }),
          },
          signal
        );
        if (!parsed.ok || !parsed.data) {
          throw new Error(parsed.errorMessage || 'فشل توليد الصوت.');
        }
        if (!parsed.data.audioBase64) {
          throw new Error('لم يُعد الخادم بيانات صوتية.');
        }
        audioBase64 = parsed.data.audioBase64;
        if (ttsCacheRef.current.size > 24) {
          const firstKey = ttsCacheRef.current.keys().next().value;
          if (firstKey) ttsCacheRef.current.delete(firstKey);
        }
        ttsCacheRef.current.set(cacheKey, audioBase64);
      }

      if (signal.aborted || seq !== speechSeqRef.current) return;
      if (isMutedRef.current && !ignoreMute) return;

      const { ctx, gain, analyser } = await ensurePlaybackAudioContext();
      if (signal.aborted || seq !== speechSeqRef.current) return;

      const audioBytes = base64ToUint8Array(audioBase64);
      if (audioBytes.byteLength === 0) return;

      onFirstAudio?.();

      if (isWavBytes(audioBytes)) {
        try {
          const wavBuffer = new ArrayBuffer(audioBytes.byteLength);
          new Uint8Array(wavBuffer).set(audioBytes);
          const audioBuffer = await ctx.decodeAudioData(wavBuffer);
          if (signal.aborted || seq !== speechSeqRef.current) return;

          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          const rate = Math.min(1.8, Math.max(0.6, settingsRef.current.speechRate));
          source.playbackRate.value = rate;
          source.detune.value = (settingsRef.current.speechPitch - 1) * 700;
          source.connect(gain);

          const startAt = Math.max(ctx.currentTime + 0.01, streamNextStartRef.current);
          streamNextStartRef.current = startAt + audioBuffer.duration / rate;

          activeSourcesRef.current.add(source);
          setAnalyserNode(analyser);
          setIsSpeaking(true);
          setIsPaused(false);
          setSpeakingMessageId(messageId ?? null);

          await new Promise<void>((resolve) => {
            source.onended = () => {
              activeSourcesRef.current.delete(source);
              if (activeSourcesRef.current.size === 0 && seq === speechSeqRef.current) {
                setIsSpeaking(false);
                setIsPaused(false);
                setSpeakingMessageId(null);
              }
              resolve();
            };
            source.start(startAt);
          });
          return;
        } catch {
          // If decodeAudioData fails on Safari for any reason, strip 44-byte WAV header and decode PCM16 directly!
          const pcmSlice = audioBytes.subarray(44);
          const float32 = pcm16Base64ToFloat32(uint8ToBase64(pcmSlice));
          const source = await playFloat32Samples(float32, 24000, seq, messageId, true);
          if (source) {
            await new Promise<void>((resolve) => {
              const prevEnded = source.onended;
              source.onended = (ev) => {
                prevEnded?.call(source, ev);
                resolve();
              };
            });
          }
          return;
        }
      }

      // Raw PCM16 fallback
      const float32 = pcm16Base64ToFloat32(audioBase64);
      const source = await playFloat32Samples(float32, 24000, seq, messageId, true);
      if (source) {
        await new Promise<void>((resolve) => {
          const prevEnded = source.onended;
          source.onended = (ev) => {
            prevEnded?.call(source, ev);
            resolve();
          };
        });
      }
    },
    [ensurePlaybackAudioContext, playFloat32Samples]
  );

  // Stream single phrase via /api/tts/stream (24kHz PCM SSE)
  const streamTtsPhrase = useCallback(
    async (
      text: string,
      voiceId: VoiceId,
      emotion: EmotionState,
      seq: number,
      signal: AbortSignal,
      messageId?: string,
      onFirstAudio?: () => void
    ): Promise<void> => {
      const timeoutWrapper = createCombinedSignal(signal, 20_000);
      let firedFirst = false;
      try {
        const res = await fetch('/api/tts/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: timeoutWrapper.signal,
          body: JSON.stringify({ text, voiceId, emotion }),
        });

        const contentType = res.headers?.get?.('content-type') || '';
        if (!res.ok || !res.body || !contentType.includes('text/event-stream')) {
          const parsed = await safeParseResponseJson(res);
          throw new Error(parsed.errorMessage || 'تعذر توليد الصوت المباشر.');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buf = '';

        const processBlock = async (block: string) => {
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
          }
          const dataLine = dataLines.join('\n').trim();
          if (!dataLine) return;
          const parsed = safeParseJsonText<{ pcmBase64?: string; error?: string }>(dataLine);
          if (!parsed.ok) return;
          const payload = parsed.data;
          if (eventName === 'error') {
            throw new Error(payload.error || 'تعذر توليد الصوت.');
          }
          if (eventName === 'audio' && payload.pcmBase64) {
            if (!firedFirst) {
              firedFirst = true;
              onFirstAudio?.();
            }
            await schedulePcm24Chunk(payload.pcmBase64, seq, messageId);
          }
        };

        while (true) {
          if (timeoutWrapper.signal.aborted || seq !== speechSeqRef.current) {
            reader.cancel().catch(() => {});
            return;
          }
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          const normalizedBuf = buf.replace(/\r\n/g, '\n');
          buf = normalizedBuf;
          let sepIdx: number;
          while ((sepIdx = buf.indexOf('\n\n')) !== -1) {
            const block = buf.slice(0, sepIdx).trim();
            buf = buf.slice(sepIdx + 2);
            if (block) await processBlock(block);
          }
        }
        if (buf.trim()) {
          await processBlock(buf.trim());
        }
        if (!firedFirst && seq === speechSeqRef.current && !timeoutWrapper.signal.aborted) {
          throw new Error('لم تصل حزم الصوت المباشر.');
        }
      } catch (err) {
        if (firedFirst && err instanceof Error) {
          (err as Error & { playedPartialAudio?: boolean }).playedPartialAudio = true;
        }
        throw err;
      } finally {
        timeoutWrapper.cleanup();
      }
    },
    [schedulePcm24Chunk]
  );

  // Pipelined streaming speech session: speaks each sentence as soon as chat streams it!
  const beginSpeechStreamSession = useCallback(
    (
      emotion: EmotionState = 'happy',
      messageId?: string,
      onFirstAudio?: () => void
    ): SpeechStreamController => {
      stopSpeaking();
      const seq = ++speechSeqRef.current;
      const controller = new AbortController();
      ttsAbortRef.current = controller;

      let queueTail = Promise.resolve();
      let failedOnce = false;
      let firedAudio = false;
      let lastScheduledSource: AudioBufferSourceNode | null = null;

      const enqueuePhrase = (phrase: string) => {
        const clean = phrase.trim();
        if (!clean || controller.signal.aborted || seq !== speechSeqRef.current) return;
        if (isMutedRef.current) return;

        queueTail = queueTail.then(async () => {
          if (
            failedOnce ||
            controller.signal.aborted ||
            seq !== speechSeqRef.current ||
            isMutedRef.current
          ) {
            return;
          }
          const activeVoice = settingsRef.current.voiceId;
          const fireOnce = () => {
            if (!firedAudio) {
              firedAudio = true;
              onFirstAudio?.();
            }
          };

          if (networkTierRef.current === 'slow') {
            try {
              await fetchAndPlayUnaryTts(
                clean,
                activeVoice,
                emotion,
                seq,
                controller.signal,
                messageId,
                false,
                fireOnce
              );
            } catch (unaryErr) {
              if ((unaryErr as Error).name === 'AbortError' || controller.signal.aborted) return;
              failedOnce = true;
              onErrorRef.current?.(
                unaryErr instanceof Error ? unaryErr.message : 'تعذر تشغيل الصوت.'
              );
            }
            return;
          }

          try {
            await streamTtsPhrase(
              clean,
              activeVoice,
              emotion,
              seq,
              controller.signal,
              messageId,
              fireOnce
            );
            for (const s of activeSourcesRef.current) {
              lastScheduledSource = s;
            }
          } catch (streamErr) {
            if ((streamErr as Error).name === 'AbortError' || controller.signal.aborted) return;
            // Never replay from start if audio chunks already reached the speaker
            if ((streamErr as { playedPartialAudio?: boolean })?.playedPartialAudio) {
              failedOnce = true;
              return;
            }
            // Automatic fallback to unary /api/tts if SSE audio stream failed before first audio
            try {
              await fetchAndPlayUnaryTts(
                clean,
                activeVoice,
                emotion,
                seq,
                controller.signal,
                messageId,
                false,
                fireOnce
              );
            } catch (unaryErr) {
              if ((unaryErr as Error).name === 'AbortError' || controller.signal.aborted) return;
              failedOnce = true;
              onErrorRef.current?.(
                unaryErr instanceof Error ? unaryErr.message : 'تعذر تشغيل الصوت.'
              );
            }
          }
        });
      };

      const finish = async () => {
        await queueTail;
        if (controller.signal.aborted || seq !== speechSeqRef.current) return;
        if (activeSourcesRef.current.size > 0 && lastScheduledSource) {
          await new Promise<void>((resolve) => {
            const check = () => {
              if (
                activeSourcesRef.current.size === 0 ||
                controller.signal.aborted ||
                seq !== speechSeqRef.current
              ) {
                resolve();
              } else {
                window.setTimeout(check, 60);
              }
            };
            check();
          });
        }
        if (seq === speechSeqRef.current) {
          setIsSpeaking(false);
          setIsPaused(false);
          setSpeakingMessageId(null);
        }
      };

      const abort = () => {
        controller.abort();
        if (seq === speechSeqRef.current) {
          stopSpeaking();
        }
      };

      return { enqueuePhrase, finish, abort };
    },
    [fetchAndPlayUnaryTts, stopSpeaking, streamTtsPhrase]
  );

  // Unary/Replay/Preview speech (uses cache or streaming TTS with unary fallback)
  const speakText = useCallback(
    async (
      text: string,
      overrideVoiceId?: VoiceId,
      emotion: EmotionState = 'neutral',
      messageId?: string,
      ignoreMute = false
    ): Promise<boolean> => {
      const clean = text.trim();
      if (!clean) return true;
      if (isMutedRef.current && !ignoreMute) return true;

      stopSpeaking();
      const seq = ++speechSeqRef.current;
      const controller = new AbortController();
      ttsAbortRef.current = controller;

      try {
        const currentSettings = settingsRef.current;
        const activeVoice = overrideVoiceId ?? currentSettings.voiceId;
        const cacheKey = `${activeVoice}:${emotion}:${clean}`;
        const cachedBase64 = ttsCacheRef.current.get(cacheKey);

        if (!cachedBase64 && clean.length <= 500 && networkTierRef.current !== 'slow') {
          try {
            await streamTtsPhrase(
              clean,
              activeVoice,
              emotion,
              seq,
              controller.signal,
              messageId
            );
            if (activeSourcesRef.current.size > 0) {
              await new Promise<void>((resolve) => {
                const check = () => {
                  if (
                    activeSourcesRef.current.size === 0 ||
                    controller.signal.aborted ||
                    seq !== speechSeqRef.current
                  ) {
                    resolve();
                  } else {
                    window.setTimeout(check, 60);
                  }
                };
                check();
              });
            }
            return true;
          } catch (streamErr) {
            if ((streamErr as Error).name === 'AbortError' || controller.signal.aborted) {
              return true;
            }
            if ((streamErr as { playedPartialAudio?: boolean })?.playedPartialAudio) {
              return true;
            }
            // Fall through seamlessly to unary /api/tts before first audio chunk
          }
        }

        await fetchAndPlayUnaryTts(
          clean,
          activeVoice,
          emotion,
          seq,
          controller.signal,
          messageId,
          ignoreMute
        );
        return true;
      } catch (err) {
        if ((err as Error).name === 'AbortError') return true;
        setIsSpeaking(false);
        setIsPaused(false);
        setSpeakingMessageId(null);
        onErrorRef.current?.(
          err instanceof Error ? err.message : 'تعذر تشغيل الصوت.'
        );
        return false;
      }
    },
    [fetchAndPlayUnaryTts, stopSpeaking, streamTtsPhrase]
  );

  const stopRecording = useCallback(() => {
    recordingCancelledRef.current = true;
    cancelAnimationFrame(vadRafRef.current);
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore
      }
    }
    if (mediaStreamRef.current) {
      for (const t of mediaStreamRef.current.getTracks()) t.stop();
      mediaStreamRef.current = null;
    }
    setIsRecording(false);
  }, []);

  const startRecording = useCallback(async () => {
    if (isRecording || isTranscribing || isStartingRecordingRef.current) {
      stopRecording();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      onErrorRef.current?.('المتصفح لا يدعم تسجيل الصوت بالميكروفون أو الصفحة غير مؤمّنة.');
      return;
    }

    // Unlock WebAudio synchronously on user gesture for iOS Safari auto-playback after reply
    primeAudio();
    stopSpeaking();
    recordingCancelledRef.current = false;
    isStartingRecordingRef.current = true;

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (recordingCancelledRef.current) {
        for (const t of stream.getTracks()) t.stop();
        isStartingRecordingRef.current = false;
        setIsRecording(false);
        return;
      }
      mediaStreamRef.current = stream;

      const mimeType = pickSupportedRecorderMime();
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const effectiveMime = recorder.mimeType || mimeType || 'audio/mp4';
      mediaRecorderRef.current = recorder;
      const chunks: Blob[] = [];

      // Adaptive VAD silence detector (wrapped safely so unsupported WebViews still record normally)
      let vadCtx: AudioContext | null = null;
      let vadAnalyser: AnalyserNode | null = null;
      let vadBins: Uint8Array<ArrayBuffer> | null = null;
      try {
        vadCtx = createAudioContext();
        const vadSource = vadCtx.createMediaStreamSource(stream);
        vadAnalyser = vadCtx.createAnalyser();
        vadAnalyser.fftSize = 512;
        vadSource.connect(vadAnalyser);
        vadBins = new Uint8Array(vadAnalyser.fftSize);
      } catch {
        vadCtx = null;
      }

      let heardSpeech = false;
      let silenceStart = performance.now();
      const startedAt = performance.now();

      const monitorVad = () => {
        if (!mediaStreamRef.current || recorder.state !== 'recording') return;
        const now = performance.now();
        if (vadAnalyser && vadBins) {
          vadAnalyser.getByteTimeDomainData(vadBins);
          let peak = 0;
          for (let i = 0; i < vadBins.length; i++) {
            const v = Math.abs(vadBins[i] - 128);
            if (v > peak) peak = v;
          }
          if (peak > 14) {
            heardSpeech = true;
            silenceStart = now;
          } else if (
            settingsRef.current.continuousMode &&
            heardSpeech &&
            now - silenceStart > 1250 &&
            now - startedAt > 850
          ) {
            stopRecording();
            return;
          }
        }
        if (now - startedAt > 20000) {
          stopRecording();
          return;
        }
        vadRafRef.current = requestAnimationFrame(monitorVad);
      };

      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = async () => {
        cancelAnimationFrame(vadRafRef.current);
        vadCtx?.close().catch(() => {});
        for (const t of stream.getTracks()) t.stop();
        mediaStreamRef.current = null;
        setIsRecording(false);

        const blob = new Blob(chunks, { type: effectiveMime });
        if (chunks.length === 0 || blob.size < 350) {
          onErrorRef.current?.('التسجيل قصير جداً أو فارغ. اضغط وتحدث بوضوح ثم أوقف التسجيل.');
          return;
        }

        transcribeAbortRef.current?.abort();
        const tCtrl = new AbortController();
        transcribeAbortRef.current = tCtrl;
        const timeoutId = window.setTimeout(() => tCtrl.abort(new Error('timeout')), 18000);

        setIsTranscribing(true);
        try {
          const buffer = await blob.arrayBuffer();
          const audioBase64 = uint8ToBase64(new Uint8Array(buffer));
          const langOpt = LANGUAGES_CATALOG.find(
            (l) => l.id === settingsRef.current.language
          );

          const parsed = await fetchJsonWithWarmupRetry<{ transcript?: string }>(
            '/api/transcribe',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              timeoutMs: 18_000,
              maxRetries: 2,
              retryDelayMs: 1100,
              body: JSON.stringify({
                audioBase64,
                mimeType: effectiveMime.split(';')[0],
                languageHint:
                  settingsRef.current.autoDetectLang
                    ? 'auto'
                    : langOpt?.bcp47 ?? 'auto',
              }),
            },
            tCtrl.signal
          );
          if (!parsed.ok || !parsed.data) {
            throw new Error(parsed.errorMessage || 'فشل تحويل الصوت إلى نص.');
          }

          const transcript = parsed.data.transcript?.trim() ?? '';
          if (transcript) {
            await onUserTranscriptRef.current(transcript);
          } else {
            onErrorRef.current?.('لم يُلتقط كلام واضح. حاول التحدث قرب الميكروفون.');
          }
        } catch (err) {
          if ((err as Error).name === 'AbortError' || tCtrl.signal.aborted) {
            if (String(tCtrl.signal.reason || '').includes('timeout')) {
              onErrorRef.current?.('انتهت مهلة تحويل الصوت إلى نص. تأكد من الاتصال وحاول مجدداً.');
            }
            return;
          }
          onErrorRef.current?.(
            err instanceof Error ? err.message : 'تعذر فهم الصوت.'
          );
        } finally {
          window.clearTimeout(timeoutId);
          setIsTranscribing(false);
        }
      };

      // iOS Safari MP4 MediaRecorder works much more reliably without tiny timeslices
      const isMp4 = effectiveMime.includes('mp4') || effectiveMime.includes('aac');
      if (isMp4) {
        recorder.start();
      } else {
        recorder.start(500);
      }
      isStartingRecordingRef.current = false;
      setIsRecording(true);
      vadRafRef.current = requestAnimationFrame(monitorVad);
    } catch (err) {
      isStartingRecordingRef.current = false;
      setIsRecording(false);
      const name = (err as DOMException)?.name;
      onErrorRef.current?.(
        name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? 'تم رفض صلاحية الميكروفون. يرجى السماح بالوصول من إعدادات المتصفح.'
          : name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? 'لم يتم العثور على ميكروفون متصل بالجهاز.'
            : name === 'NotReadableError' || name === 'TrackStartError'
              ? 'الميكروفون مستخدم حالياً من تطبيق آخر أو تعذر الوصول إليه.'
              : 'تعذر تشغيل الميكروفون.'
      );
    }
  }, [isRecording, isTranscribing, primeAudio, stopRecording, stopSpeaking]);

  const cleanupLiveResources = useCallback(() => {
    window.clearTimeout(liveReconnectTimerRef.current);
    if (liveProcessorRef.current) {
      liveProcessorRef.current.disconnect();
      liveProcessorRef.current = null;
    }
    if (liveStreamRef.current) {
      for (const t of liveStreamRef.current.getTracks()) t.stop();
      liveStreamRef.current = null;
    }
    if (liveInputCtxRef.current) {
      liveInputCtxRef.current.close().catch(() => {});
      liveInputCtxRef.current = null;
    }
    if (liveOutputCtxRef.current) {
      liveOutputCtxRef.current.close().catch(() => {});
      liveOutputCtxRef.current = null;
    }
    if (liveWsRef.current) {
      liveWsRef.current.onclose = null;
      liveWsRef.current.close();
      liveWsRef.current = null;
    }
    for (const s of liveSourcesRef.current) {
      try {
        s.stop();
        s.disconnect();
      } catch {
        // Ignore
      }
    }
    liveSourcesRef.current.clear();
    liveOutputGainRef.current = null;
    liveOutputAnalyserRef.current = null;
    liveOutputTextBufRef.current = '';
    liveInputTextBufRef.current = '';
    liveSourcesCollectRef.current = [];
  }, []);

  const stopLiveSession = useCallback(() => {
    liveDesiredRef.current = false;
    liveReconnectAttemptRef.current = 0;
    cleanupLiveResources();
    setIsLiveConnected(false);
    setIsLiveConnecting(false);
    setIsReconnecting(false);
    setIsSpeaking(false);
    setIsPaused(false);
    if (analyserRef.current) {
      setAnalyserNode(analyserRef.current);
    }
  }, [cleanupLiveResources]);

  const startLiveInternal = useCallback(
    async (isReconnect = false) => {
      if (!navigator.mediaDevices?.getUserMedia) {
        onErrorRef.current?.('المتصفح لا يدعم الوصول إلى الميكروفون.');
        liveDesiredRef.current = false;
        return;
      }

      if (!isReconnect) {
        stopSpeaking();
        stopRecording();
        liveReconnectAttemptRef.current = 0;
        setIsLiveConnecting(true);
      } else {
        setIsReconnecting(true);
      }

      cleanupLiveResources();

      try {
        // Create contexts before awaiting getUserMedia so iOS Safari retains user gesture unlock
        const inputCtx = createAudioContext({ sampleRate: 16000 });
        const outputCtx = createAudioContext({ sampleRate: 24000 });

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (!liveDesiredRef.current) {
          for (const t of stream.getTracks()) t.stop();
          inputCtx.close().catch(() => {});
          outputCtx.close().catch(() => {});
          setIsLiveConnecting(false);
          setIsReconnecting(false);
          return;
        }
        liveStreamRef.current = stream;

        await inputCtx.resume().catch(() => {});
        await outputCtx.resume().catch(() => {});

        const outGain = outputCtx.createGain();
        outGain.gain.value = Math.min(1.5, Math.max(0, volumeRef.current));
        const outAnalyser = outputCtx.createAnalyser();
        outAnalyser.fftSize = 128;
        outAnalyser.smoothingTimeConstant = 0.72;
        outGain.connect(outAnalyser);
        outAnalyser.connect(outputCtx.destination);

        liveInputCtxRef.current = inputCtx;
        liveOutputCtxRef.current = outputCtx;
        liveOutputGainRef.current = outGain;
        liveOutputAnalyserRef.current = outAnalyser;
        nextStartTimeRef.current = outputCtx.currentTime;
        setAnalyserNode(outAnalyser);

        const host = window.location.host;
        if (!host) {
          throw new Error('عنوان الخادم غير صالح للاتصال الصوتي المباشر.');
        }
        const wsProto = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const params = new URLSearchParams({
          voiceId: settingsRef.current.voiceId,
          dialect: settingsRef.current.dialect,
          language: settingsRef.current.language,
        });
        const ws = new WebSocket(`${wsProto}://${host}/api/live?${params.toString()}`);
        liveWsRef.current = ws;

        let fatalErrorReceived = false;

        ws.onmessage = (event) => {
          const parsed = safeParseJsonText<{
            ready?: boolean;
            audio?: string;
            inputTranscript?: string;
            outputTranscript?: string;
            interactionStatus?: 'in_progress' | 'idle';
            sources?: SearchSource[];
            interrupted?: boolean;
            turnComplete?: boolean;
            animation?: AnimationState;
            emotion?: EmotionState;
            error?: string;
            code?: number;
          }>(String(event.data ?? ''));

          if (!parsed.ok) return;
          const msg = parsed.data;

          if (msg.ready) {
            liveReconnectAttemptRef.current = 0;
            setIsLiveConnecting(false);
            setIsReconnecting(false);
            setIsLiveConnected(true);
          }

          if (msg.error) {
            if (msg.code === 429 || msg.code === 403 || msg.code === 400 || msg.code === 503) {
              fatalErrorReceived = true;
              liveDesiredRef.current = false;
            }
            onErrorRef.current?.(msg.error);
          }

          if (msg.interactionStatus) {
            onLiveStatusRef.current?.(msg.interactionStatus);
          }

          if (msg.sources && msg.sources.length > 0) {
            liveSourcesCollectRef.current = msg.sources;
          }

          // Native Gemini Live Barge-In: immediately clear queued playback audio
          if (msg.interrupted) {
            for (const src of liveSourcesRef.current) {
              try {
                src.onended = null;
                src.stop();
                src.disconnect();
              } catch {
                // Ignore
              }
            }
            liveSourcesRef.current.clear();
            nextStartTimeRef.current = outputCtx.currentTime;
            setIsSpeaking(false);
          }

          if (msg.inputTranscript) {
            liveInputTextBufRef.current += msg.inputTranscript;
            onLiveUserTranscriptRef.current?.(liveInputTextBufRef.current, false);
          }
          if (msg.outputTranscript) {
            if (liveInputTextBufRef.current.trim()) {
              onLiveUserTranscriptRef.current?.(liveInputTextBufRef.current.trim(), true);
              liveInputTextBufRef.current = '';
            }
            liveOutputTextBufRef.current += msg.outputTranscript;
            onLiveModelTranscriptRef.current?.(
              liveOutputTextBufRef.current,
              false,
              liveSourcesCollectRef.current
            );
          }
          if (msg.turnComplete) {
            if (liveInputTextBufRef.current.trim()) {
              onLiveUserTranscriptRef.current?.(liveInputTextBufRef.current.trim(), true);
              liveInputTextBufRef.current = '';
            }
            if (liveOutputTextBufRef.current.trim()) {
              onLiveModelTranscriptRef.current?.(
                liveOutputTextBufRef.current.trim(),
                true,
                liveSourcesCollectRef.current
              );
            }
            liveOutputTextBufRef.current = '';
            liveSourcesCollectRef.current = [];
          }

          if (msg.animation) {
            onLiveAnimationRef.current?.(
              msg.animation,
              msg.emotion ?? 'happy'
            );
          }

          if (msg.audio) {
            const float32 = pcm16Base64ToFloat32(msg.audio);
            if (float32.length === 0) return;
            const audioBuf = outputCtx.createBuffer(1, float32.length, 24000);
            audioBuf.getChannelData(0).set(float32);

            const src = outputCtx.createBufferSource();
            src.buffer = audioBuf;
            src.playbackRate.value = Math.min(
              1.6,
              Math.max(0.7, settingsRef.current.speechRate)
            );
            src.connect(outGain);

            const startAt = Math.max(
              outputCtx.currentTime + 0.01,
              nextStartTimeRef.current
            );
            nextStartTimeRef.current =
              startAt + audioBuf.duration / src.playbackRate.value;
            liveSourcesRef.current.add(src);
            setIsSpeaking(true);
            src.onended = () => {
              liveSourcesRef.current.delete(src);
              if (liveSourcesRef.current.size === 0) {
                setIsSpeaking(false);
              }
            };
            src.start(startAt);
          }
        };

        ws.onclose = () => {
          setIsLiveConnected(false);
          setIsLiveConnecting(false);
          if (
            liveDesiredRef.current &&
            !fatalErrorReceived &&
            navigator.onLine &&
            liveReconnectAttemptRef.current < 5
          ) {
            const attempt = ++liveReconnectAttemptRef.current;
            const delayMs =
              Math.min(10_000, 900 * Math.pow(2, attempt - 1)) +
              Math.floor(Math.random() * 500);
            setIsReconnecting(true);
            liveReconnectTimerRef.current = window.setTimeout(() => {
              if (liveDesiredRef.current) {
                void startLiveInternalRef.current(true);
              }
            }, delayMs);
          } else {
            setIsReconnecting(false);
            liveDesiredRef.current = false;
          }
        };

        ws.onerror = () => {
          if (liveReconnectAttemptRef.current === 0 && !liveDesiredRef.current) {
            onErrorRef.current?.('تعذر الاتصال بجلسة المحادثة الصوتية المباشرة.');
          }
        };

        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        liveProcessorRef.current = processor;
        source.connect(processor);
        processor.connect(inputCtx.destination);

        let lastVoiceAt = 0;
        processor.onaudioprocess = (e) => {
          if (micMutedRef.current) return;
          if (ws.readyState !== WebSocket.OPEN) return;
          const rawFloat32 = e.inputBuffer.getChannelData(0);
          const rms = computeRms(rawFloat32);
          const now = performance.now();
          if (rms >= 0.0045) {
            lastVoiceAt = now;
          }
          if (now - lastVoiceAt > 450 && rms < 0.0045) return;
          const downsampled = downsampleFloat32(rawFloat32, inputCtx.sampleRate, 16000);
          const b64 = pcmFloat32ToBase64(downsampled);
          ws.send(JSON.stringify({ audio: b64 }));
        };
      } catch (err) {
        setIsLiveConnecting(false);
        setIsReconnecting(false);
        liveDesiredRef.current = false;
        const name = (err as DOMException)?.name;
        onErrorRef.current?.(
          name === 'NotAllowedError' || name === 'PermissionDeniedError'
            ? 'تم رفض صلاحية الميكروفون للمحادثة المباشرة.'
            : err instanceof Error
              ? err.message
              : 'تعذر تشغيل المحادثة المباشرة.'
        );
        cleanupLiveResources();
      }
    },
    [cleanupLiveResources, stopRecording, stopSpeaking]
  );

  startLiveInternalRef.current = startLiveInternal;

  const startLiveSession = useCallback(async () => {
    if (isLiveConnected || isLiveConnecting || isReconnecting) {
      stopLiveSession();
      return;
    }
    primeAudio();
    liveDesiredRef.current = true;
    await startLiveInternal(false);
  }, [isLiveConnected, isLiveConnecting, isReconnecting, primeAudio, startLiveInternal, stopLiveSession]);

  const updateLiveContext = useCallback(
    (language: LanguageId, dialect: ArabicDialectId) => {
      if (liveWsRef.current?.readyState === WebSocket.OPEN) {
        liveWsRef.current.send(
          JSON.stringify({ updateContext: { language, dialect } })
        );
      }
    },
    []
  );

  useEffect(() => {
    const onBackOnline = () => {
      if (liveDesiredRef.current && !liveWsRef.current) {
        liveReconnectAttemptRef.current = 0;
        void startLiveInternalRef.current(true);
      }
    };
    window.addEventListener('online', onBackOnline);
    return () => window.removeEventListener('online', onBackOnline);
  }, []);

  useEffect(() => {
    return () => {
      liveDesiredRef.current = false;
      stopSpeaking();
      stopRecording();
      cleanupLiveResources();
      transcribeAbortRef.current?.abort();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [cleanupLiveResources, stopRecording, stopSpeaking]);

  return {
    isSpeaking,
    isPaused,
    speakingMessageId,
    isRecording,
    isTranscribing,
    isLiveConnected,
    isLiveConnecting,
    isReconnecting,
    micMuted,
    setMicMuted,
    isMuted,
    toggleMute,
    primeAudio,
    analyserNode,
    beginSpeechStreamSession,
    speakText,
    pauseSpeaking,
    resumeSpeaking,
    togglePauseSpeaking,
    stopSpeaking,
    startRecording,
    stopRecording,
    startLiveSession,
    stopLiveSession,
    updateLiveContext,
  };
}
