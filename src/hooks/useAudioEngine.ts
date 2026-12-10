import { useCallback, useEffect, useRef, useState } from 'react';
import { LANGUAGES_CATALOG } from '../shared/catalog';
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

function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function pcm16Base64ToFloat32(base64: string): Float32Array {
  const bytes = base64ToUint8Array(base64);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

function pcmFloat32ToBase64(float32: Float32Array): string {
  const pcm16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm16.buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function computeRms(samples: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / Math.max(1, samples.length));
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
      const ctx = new AudioContext();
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

  // Call synchronously on user tap/submit so mobile Safari/Chrome unlocks audio before async fetches
  const primeAudio = useCallback(() => {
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
      nextStartTimeRef.current = liveOutputCtxRef.current.currentTime;
    }
    setIsSpeaking(false);
    setSpeakingMessageId(null);
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (next) {
        stopSpeaking();
      }
      return next;
    });
  }, [stopSpeaking]);

  const schedulePcm24Chunk = useCallback(
    async (
      pcmBase64: string,
      seq: number,
      messageId?: string
    ): Promise<AudioBufferSourceNode | null> => {
      if (seq !== speechSeqRef.current || isMutedRef.current) return null;
      const { ctx, gain, analyser } = await ensurePlaybackAudioContext();
      if (seq !== speechSeqRef.current || isMutedRef.current) return null;

      const float32 = pcm16Base64ToFloat32(pcmBase64);
      if (float32.length === 0) return null;

      const audioBuffer = ctx.createBuffer(1, float32.length, 24000);
      audioBuffer.getChannelData(0).set(float32);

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
      setSpeakingMessageId(messageId ?? null);

      source.onended = () => {
        activeSourcesRef.current.delete(source);
        if (activeSourcesRef.current.size === 0 && seq === speechSeqRef.current) {
          setIsSpeaking(false);
          setSpeakingMessageId(null);
        }
      };
      source.start(startAt);
      return source;
    },
    [ensurePlaybackAudioContext]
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
      const res = await fetch('/api/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({ text, voiceId, emotion }),
      });

      if (!res.ok || !res.body) {
        const errData = await res.json().catch(() => ({}));
        throw new Error(errData.error || 'تعذر توليد الصوت المباشر.');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      let firedFirst = false;

      const processBlock = async (block: string) => {
        let eventName = 'message';
        let dataLine = '';
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) eventName = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
        }
        if (!dataLine) return;
        const payload = JSON.parse(dataLine) as {
          pcmBase64?: string;
          error?: string;
        };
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
        if (signal.aborted || seq !== speechSeqRef.current) {
          reader.cancel().catch(() => {});
          return;
        }
        const { value, done } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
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
          try {
            await streamTtsPhrase(
              clean,
              settingsRef.current.voiceId,
              emotion,
              seq,
              controller.signal,
              messageId,
              () => {
                if (!firedAudio) {
                  firedAudio = true;
                  onFirstAudio?.();
                }
              }
            );
            // Track last active source for wait-on-finish
            for (const s of activeSourcesRef.current) {
              lastScheduledSource = s;
            }
          } catch (err) {
            if ((err as Error).name === 'AbortError') return;
            failedOnce = true;
            // Report honest upstream error once without interrupting text stream
            onErrorRef.current?.(
              err instanceof Error ? err.message : 'تعذر تشغيل الصوت المباشر.'
            );
          }
        });
      };

      const finish = async () => {
        await queueTail;
        if (controller.signal.aborted || seq !== speechSeqRef.current) return;
        // Wait until scheduled WebAudio buffer finishes playing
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
    [stopSpeaking, streamTtsPhrase]
  );

  // Unary/Replay/Preview speech (tries streaming first on normal/medium, caches unary WAV for instant replays)
  const speakText = useCallback(
    async (
      text: string,
      overrideVoiceId?: VoiceId,
      emotion: EmotionState = 'neutral',
      messageId?: string,
      ignoreMute = false
    ): Promise<void> => {
      const clean = text.trim();
      if (!clean) return;
      if (isMutedRef.current && !ignoreMute) return;

      stopSpeaking();
      const seq = ++speechSeqRef.current;
      const controller = new AbortController();
      ttsAbortRef.current = controller;

      try {
        const currentSettings = settingsRef.current;
        const activeVoice = overrideVoiceId ?? currentSettings.voiceId;
        const cacheKey = `${activeVoice}:${emotion}:${clean}`;
        let audioBase64 = ttsCacheRef.current.get(cacheKey);

        // If uncached & <= 500 chars & not slow, use ultra-low-latency streaming PCM directly!
        if (!audioBase64 && clean.length <= 500 && networkTierRef.current !== 'slow') {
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
          return;
        }

        if (!audioBase64) {
          const res = await fetch('/api/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: controller.signal,
            body: JSON.stringify({
              text: clean,
              voiceId: activeVoice,
              emotion,
            }),
          });

          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || 'فشل توليد الصوت');
          }

          const data = (await res.json()) as { audioBase64?: string };
          if (!data.audioBase64) return;
          audioBase64 = data.audioBase64;
          if (ttsCacheRef.current.size > 24) {
            const firstKey = ttsCacheRef.current.keys().next().value;
            if (firstKey) ttsCacheRef.current.delete(firstKey);
          }
          ttsCacheRef.current.set(cacheKey, audioBase64);
        }

        if (controller.signal.aborted || seq !== speechSeqRef.current) return;
        if (isMutedRef.current && !ignoreMute) return;

        const { ctx, gain, analyser } = await ensurePlaybackAudioContext();
        if (controller.signal.aborted || seq !== speechSeqRef.current) return;

        const wavBytes = base64ToUint8Array(audioBase64);
        const wavBuffer = new ArrayBuffer(wavBytes.byteLength);
        new Uint8Array(wavBuffer).set(wavBytes);
        const audioBuffer = await ctx.decodeAudioData(wavBuffer);

        if (controller.signal.aborted || seq !== speechSeqRef.current) return;

        const source = ctx.createBufferSource();
        source.buffer = audioBuffer;
        source.playbackRate.value = Math.min(
          1.8,
          Math.max(0.6, currentSettings.speechRate)
        );
        source.detune.value = (currentSettings.speechPitch - 1) * 700;
        source.connect(gain);
        activeSourcesRef.current.add(source);
        setAnalyserNode(analyser);
        setIsSpeaking(true);
        setSpeakingMessageId(messageId ?? null);

        await new Promise<void>((resolve) => {
          source.onended = () => {
            activeSourcesRef.current.delete(source);
            if (activeSourcesRef.current.size === 0 && seq === speechSeqRef.current) {
              setIsSpeaking(false);
              setSpeakingMessageId(null);
            }
            resolve();
          };
          source.start(0);
        });
      } catch (err) {
        if ((err as Error).name === 'AbortError') return;
        setIsSpeaking(false);
        setSpeakingMessageId(null);
        onErrorRef.current?.(
          err instanceof Error ? err.message : 'تعذر تشغيل الصوت.'
        );
      }
    },
    [ensurePlaybackAudioContext, stopSpeaking, streamTtsPhrase]
  );

  const stopRecording = useCallback(() => {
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
    if (isRecording || isTranscribing) {
      stopRecording();
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      onErrorRef.current?.('المتصفح لا يدعم الوصول إلى الميكروفون أو الصفحة غير مؤمّنة.');
      return;
    }

    // Interrupt companion immediately when user starts speaking (Barge-in)
    stopSpeaking();

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      const effectiveMime = recorder.mimeType || mimeType || 'audio/webm';
      mediaRecorderRef.current = recorder;
      const chunks: Blob[] = [];

      // Adaptive VAD silence detector (ignores background room hum, detects end-of-speech)
      const vadCtx = new AudioContext();
      const vadSource = vadCtx.createMediaStreamSource(stream);
      const vadAnalyser = vadCtx.createAnalyser();
      vadAnalyser.fftSize = 512;
      vadSource.connect(vadAnalyser);
      const vadBins = new Uint8Array(vadAnalyser.fftSize);
      let heardSpeech = false;
      let silenceStart = performance.now();
      const startedAt = performance.now();

      const monitorVad = () => {
        if (!mediaStreamRef.current || recorder.state !== 'recording') return;
        vadAnalyser.getByteTimeDomainData(vadBins);
        let peak = 0;
        for (let i = 0; i < vadBins.length; i++) {
          const v = Math.abs(vadBins[i] - 128);
          if (v > peak) peak = v;
        }
        const now = performance.now();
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
        } else if (now - startedAt > 20000) {
          stopRecording();
          return;
        }
        vadRafRef.current = requestAnimationFrame(monitorVad);
      };

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = async () => {
        cancelAnimationFrame(vadRafRef.current);
        vadCtx.close().catch(() => {});
        for (const t of stream.getTracks()) t.stop();
        mediaStreamRef.current = null;
        setIsRecording(false);

        if (chunks.length === 0) return;
        const blob = new Blob(chunks, { type: effectiveMime });
        if (blob.size < 800) return;

        transcribeAbortRef.current?.abort();
        const tCtrl = new AbortController();
        transcribeAbortRef.current = tCtrl;
        const timeoutId = window.setTimeout(() => tCtrl.abort(), 16000);

        setIsTranscribing(true);
        try {
          const buffer = await blob.arrayBuffer();
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let i = 0; i < bytes.length; i++) {
            binary += String.fromCharCode(bytes[i]);
          }
          const audioBase64 = btoa(binary);
          const langOpt = LANGUAGES_CATALOG.find(
            (l) => l.id === settingsRef.current.language
          );

          const res = await fetch('/api/transcribe', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: tCtrl.signal,
            body: JSON.stringify({
              audioBase64,
              mimeType: effectiveMime.split(';')[0],
              languageHint:
                settingsRef.current.autoDetectLang
                  ? 'auto'
                  : langOpt?.bcp47 ?? 'auto',
            }),
          });

          if (!res.ok) {
            const errData = await res.json().catch(() => ({}));
            throw new Error(errData.error || 'فشل تحويل الصوت إلى نص');
          }

          const { transcript } = (await res.json()) as { transcript?: string };
          if (transcript && transcript.trim()) {
            await onUserTranscriptRef.current(transcript.trim());
          } else {
            onErrorRef.current?.('لم يُلتقط كلام واضح. حاول التحدث قرب الميكروفون.');
          }
        } catch (err) {
          if ((err as Error).name === 'AbortError') return;
          onErrorRef.current?.(
            err instanceof Error ? err.message : 'تعذر فهم الصوت.'
          );
        } finally {
          window.clearTimeout(timeoutId);
          setIsTranscribing(false);
        }
      };

      recorder.start(250);
      setIsRecording(true);
      vadRafRef.current = requestAnimationFrame(monitorVad);
    } catch (err) {
      setIsRecording(false);
      const name = (err as DOMException)?.name;
      onErrorRef.current?.(
        name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? 'تم رفض صلاحية الميكروفون. يرجى السماح بالوصول من إعدادات المتصفح.'
          : 'تعذر تشغيل الميكروفون.'
      );
    }
  }, [isRecording, isTranscribing, stopRecording, stopSpeaking]);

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
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        liveStreamRef.current = stream;

        const inputCtx = new AudioContext({ sampleRate: 16000 });
        const outputCtx = new AudioContext({ sampleRate: 24000 });
        await inputCtx.resume();
        await outputCtx.resume();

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

        const wsProto = window.location.protocol === 'https:' ? 'wss' : 'ws';
        const params = new URLSearchParams({
          voiceId: settingsRef.current.voiceId,
          dialect: settingsRef.current.dialect,
          language: settingsRef.current.language,
        });
        const ws = new WebSocket(
          `${wsProto}://${window.location.host}/api/live?${params.toString()}`
        );
        liveWsRef.current = ws;

        let fatalErrorReceived = false;

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data as string) as {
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
            };

            if (msg.ready) {
              liveReconnectAttemptRef.current = 0;
              setIsLiveConnecting(false);
              setIsReconnecting(false);
              setIsLiveConnected(true);
            }

            if (msg.error) {
              if (msg.code === 429 || msg.code === 403 || msg.code === 400) {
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
              // Flush finalized user utterance once assistant starts replying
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
          } catch (err) {
            console.error('Live WS message error:', err);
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
          // Let onclose handle bounded reconnect or error message
          if (liveReconnectAttemptRef.current === 0 && !liveDesiredRef.current) {
            onErrorRef.current?.('تعذر الاتصال بجلسة المحادثة الصوتية المباشرة.');
          }
        };

        const source = inputCtx.createMediaStreamSource(stream);
        const processor = inputCtx.createScriptProcessor(4096, 1, 1);
        liveProcessorRef.current = processor;
        source.connect(processor);
        processor.connect(inputCtx.destination);

        // Background noise floor gate with 350ms hangover tail
        let lastVoiceAt = 0;
        processor.onaudioprocess = (e) => {
          if (micMutedRef.current) return;
          if (ws.readyState !== WebSocket.OPEN) return;
          const float32 = e.inputBuffer.getChannelData(0);
          const rms = computeRms(float32);
          const now = performance.now();
          if (rms >= 0.0045) {
            lastVoiceAt = now;
          }
          // Gate quiet background noise when idle for > 450ms (cuts bandwidth & false triggers)
          if (now - lastVoiceAt > 450 && rms < 0.0045) return;
          const b64 = pcmFloat32ToBase64(float32);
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
    liveDesiredRef.current = true;
    await startLiveInternal(false);
  }, [isLiveConnected, isLiveConnecting, isReconnecting, startLiveInternal, stopLiveSession]);

  // Mid-session language/dialect updates while Live API is active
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

  // Resume Live session automatically when network returns online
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
    stopSpeaking,
    startRecording,
    stopRecording,
    startLiveSession,
    stopLiveSession,
    updateLiveContext,
  };
}
