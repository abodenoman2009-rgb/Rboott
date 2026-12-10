import type { ChatMessage, NetworkTier } from './types';

export interface CompactHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AdaptiveContextPayload {
  history: CompactHistoryTurn[];
  contextSummary: string;
}

const WINDOW_BY_TIER: Record<NetworkTier, number> = {
  fast: 10,
  medium: 6,
  slow: 4,
  offline: 4,
};

const MAX_TURN_CHARS_BY_TIER: Record<NetworkTier, number> = {
  fast: 1200,
  medium: 750,
  slow: 450,
  offline: 450,
};

/**
 * Keeps recent turns intact (scaled to current network tier) and condenses
 * older conversation turns into a compact rolling summary so context stays
 * sharp without sending bloated payloads on every request.
 */
export function buildAdaptiveContextPayload(
  messages: Pick<ChatMessage, 'role' | 'text'>[],
  tier: NetworkTier = 'fast'
): AdaptiveContextPayload {
  const clean = messages
    .map((m) => ({
      role: m.role,
      text: (m.text || '').replace(/\s+/g, ' ').trim(),
    }))
    .filter((m) => m.text.length > 0);

  const windowSize = WINDOW_BY_TIER[tier] ?? 8;
  const maxTurnChars = MAX_TURN_CHARS_BY_TIER[tier] ?? 900;

  if (clean.length <= windowSize) {
    return {
      history: clean.map((m) => ({
        role: m.role,
        text: m.text.slice(0, maxTurnChars),
      })),
      contextSummary: '',
    };
  }

  const older = clean.slice(0, clean.length - windowSize);
  const recent = clean.slice(clean.length - windowSize);

  const userHighlights = older
    .filter((m) => m.role === 'user')
    .slice(-5)
    .map((m) => m.text.slice(0, 72));
  const lastOlderAssistant = [...older]
    .reverse()
    .find((m) => m.role === 'assistant');

  const summaryParts: string[] = [];
  if (userHighlights.length > 0) {
    summaryParts.push(`Earlier user topics: ${userHighlights.join(' | ')}`);
  }
  if (lastOlderAssistant) {
    summaryParts.push(
      `Previous assistant point: ${lastOlderAssistant.text.slice(0, 140)}`
    );
  }

  return {
    history: recent.map((m) => ({
      role: m.role,
      text: m.text.slice(0, maxTurnChars),
    })),
    contextSummary: summaryParts.join(' ; ').slice(0, 520),
  };
}
