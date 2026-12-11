import type { AnimationState, EmotionState } from './types';

export interface RoboMeta {
  animation: AnimationState;
  emotion: EmotionState;
  detectedLanguage?: string;
  detectedDialect?: string;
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

const TAG_PREFIX = '[ROBO_META:';

export function createMetaTagStripper() {
  let buffer = '';
  let insideTag = false;
  const meta: RoboMeta = {
    animation: 'talking',
    emotion: 'happy',
  };

  function parseTagPayload(jsonStr: string) {
    try {
      const parsed = JSON.parse(jsonStr) as {
        animation?: string;
        emotion?: string;
        detectedLanguage?: string;
        detectedDialect?: string;
      };
      if (parsed.animation && VALID_ANIMATIONS.has(parsed.animation as AnimationState)) {
        meta.animation = parsed.animation as AnimationState;
      }
      if (parsed.emotion && VALID_EMOTIONS.has(parsed.emotion as EmotionState)) {
        meta.emotion = parsed.emotion as EmotionState;
      }
      if (typeof parsed.detectedLanguage === 'string') {
        meta.detectedLanguage = parsed.detectedLanguage;
      }
      if (typeof parsed.detectedDialect === 'string') {
        meta.detectedDialect = parsed.detectedDialect;
      }
    } catch {
      // Ignore malformed tag JSON and preserve defaults
    }
  }

  function push(chunk: string): string {
    if (!chunk) return '';
    buffer += chunk;
    let output = '';

    while (buffer.length > 0) {
      if (insideTag) {
        const closeIdx = buffer.indexOf(']');
        if (closeIdx === -1) {
          break;
        }
        const tagText = buffer.slice(0, closeIdx + 1);
        const match = tagText.match(/^\[ROBO_META:(\{[\s\S]*\})\]$/);
        if (match) {
          parseTagPayload(match[1]);
        }
        buffer = buffer.slice(closeIdx + 1);
        insideTag = false;
        continue;
      }

      const fullIdx = buffer.indexOf(TAG_PREFIX);
      if (fullIdx !== -1) {
        output += buffer.slice(0, fullIdx);
        buffer = buffer.slice(fullIdx);
        insideTag = true;
        continue;
      }

      // Hold back a potential partial prefix of "[ROBO_META:" at the end of buffer
      let holdFrom = -1;
      const searchStart = Math.max(0, buffer.length - TAG_PREFIX.length);
      for (let i = searchStart; i < buffer.length; i++) {
        if (buffer[i] === '[') {
          const tail = buffer.slice(i);
          if (TAG_PREFIX.startsWith(tail)) {
            holdFrom = i;
            break;
          }
        }
      }

      if (holdFrom !== -1) {
        output += buffer.slice(0, holdFrom);
        buffer = buffer.slice(holdFrom);
        break;
      }

      output += buffer;
      buffer = '';
    }

    return output;
  }

  function finish(): { remainder: string; meta: RoboMeta } {
    if (insideTag) {
      const closeIdx = buffer.indexOf(']');
      if (closeIdx !== -1) {
        const tagText = buffer.slice(0, closeIdx + 1);
        const match = tagText.match(/^\[ROBO_META:(\{[\s\S]*\})\]$/);
        if (match) {
          parseTagPayload(match[1]);
        }
        buffer = buffer.slice(closeIdx + 1);
      } else {
        // Incomplete tag at end of stream; suppress raw tag leak
        buffer = '';
      }
      insideTag = false;
    }

    const remainder = buffer;
    buffer = '';
    return { remainder, meta };
  }

  return { push, finish };
}

export function extractSpeakablePhrase(
  text: string,
  isFinal: boolean
): { phrase: string | null; rest: string } {
  const trimmed = text.trimStart();
  if (!trimmed) {
    return { phrase: null, rest: '' };
  }

  if (isFinal) {
    return { phrase: trimmed.trim(), rest: '' };
  }

  const boundaryRegex = /[.!؟?\n]+(?=\s|$)/g;
  let match: RegExpExecArray | null;
  while ((match = boundaryRegex.exec(trimmed)) !== null) {
    const endIdx = match.index + match[0].length;
    const candidate = trimmed.slice(0, endIdx).trim();
    if (candidate.length >= 12) {
      const rest = trimmed.slice(endIdx).trimStart();
      return { phrase: candidate, rest };
    }
  }

  // If a single long sentence exceeds 55 characters, split cleanly at a natural pause (comma/semicolon/colon) so TTS starts early
  const pauseRegex = /[،,;؛:]+(?=\s|$)/g;
  while ((match = pauseRegex.exec(trimmed)) !== null) {
    const endIdx = match.index + match[0].length;
    const candidate = trimmed.slice(0, endIdx).trim();
    if (candidate.length >= 55) {
      const rest = trimmed.slice(endIdx).trimStart();
      return { phrase: candidate, rest };
    }
  }

  return { phrase: null, rest: text };
}

export function sanitizeTextForSpeech(raw: string): string {
  if (!raw) return '';
  let text = raw
    // Remove complete or trailing ROBO_META tags
    .replace(/\[ROBO_META:[\s\S]*?(?:\]|$)/g, ' ')
    // Replace fenced code block markers with natural pause
    .replace(/```[\s\S]*?```/g, ' ')
    // Convert markdown links [label](url) to label
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|mailto:|#)[^)]*\)/gi, '$1')
    // Remove bare URLs so TTS does not read https-colon-slash-slash
    .replace(/https?:\/\/[^\s<>)\]]+/gi, ' ')
    .replace(/\bwww\.[^\s<>)\]]+/gi, ' ')
    // Remove markdown headings, blockquotes, bold/italic/strike/inline-code markers
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+/gm, '')
    .replace(/^[ \t]*>[ \t]?/gm, '')
    .replace(/^[ \t]*[-*•+][ \t]+/gm, '، ')
    .replace(/[`*_~]/g, '')
    // Normalize newlines into gentle sentence pauses
    .replace(/\r?\n+/g, '. ')
    // Collapse redundant spaces and repeated punctuation
    .replace(/\s+([،,.!?؟])/g, '$1')
    .replace(/([.!؟?])[.!؟?\s]*([.!؟?])+/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip leading orphaned punctuation like ", " from bullet replacement
  text = text.replace(/^[،,.\s]+/, '').trim();
  return text;
}

