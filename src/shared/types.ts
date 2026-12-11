export type AnimationState =
  | 'idle'
  | 'walking'
  | 'running'
  | 'sitting'
  | 'standing'
  | 'dancing'
  | 'waving'
  | 'laughing'
  | 'thinking'
  | 'listening'
  | 'talking'
  | 'sleeping'
  | 'happy'
  | 'sad'
  | 'surprised'
  | 'searching'
  | 'error';

export type EmotionState =
  | 'neutral'
  | 'happy'
  | 'laughing'
  | 'thinking'
  | 'listening'
  | 'talking'
  | 'sleeping'
  | 'sad'
  | 'surprised'
  | 'searching'
  | 'error';

export type VoiceId =
  | 'child_boy'
  | 'child_girl'
  | 'young_man'
  | 'adult_man'
  | 'adult_woman'
  | 'formal'
  | 'radio';

export type ArabicDialectId =
  | 'auto'
  | 'yemeni_general'
  | 'yemeni_sanaani'
  | 'yemeni_adeni'
  | 'yemeni_taizi'
  | 'saudi'
  | 'egyptian'
  | 'gulf'
  | 'levantine'
  | 'iraqi'
  | 'moroccan'
  | 'msa';

export type LanguageId =
  | 'auto'
  | 'ar'
  | 'en'
  | 'fr'
  | 'es'
  | 'de'
  | 'tr'
  | 'ja'
  | 'zh'
  | 'ko'
  | 'hi'
  | 'ur';

export type OutfitId = 'classic' | 'explorer' | 'astronaut' | 'hoodie' | 'royal';

export type CompanionPersona = 'kid' | 'man';

export type RobotStateMode =
  | 'idle'
  | 'listening'
  | 'thinking'
  | 'talking'
  | 'searching'
  | 'error'
  | 'offline';

export type NetworkTier = 'fast' | 'medium' | 'slow' | 'offline';

export interface LatencyStats {
  firstTextMs?: number;
  firstAudioMs?: number;
  totalMs?: number;
}

export interface RobotAppearance {
  outfit: OutfitId;
  primaryColor: string;
  accentColor: string;
  eyeColor: string;
}

export interface UserSettings extends RobotAppearance {
  voiceId: VoiceId;
  speechRate: number;
  speechPitch: number;
  language: LanguageId;
  dialect: ArabicDialectId;
  autoDetectLang: boolean;
  continuousMode: boolean;
  ecoMode: boolean;
}

export interface SearchSource {
  title: string;
  url: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  animation: AnimationState;
  emotion: EmotionState;
  sources: SearchSource[];
  timestamp: number;
  usedSearch?: boolean;
  imagePreviewUrl?: string;
  streaming?: boolean;
  latency?: LatencyStats;
}

export interface ConversationSummary {
  id: string;
  title: string;
  topic?: string;
  activeContext?: string;
  dialect: string;
  language: string;
  messageCount: number;
  lastMessagePreview: string;
  updatedAt: number;
}

export interface UserMemoryFact {
  id: number;
  category: string;
  factKey: string;
  factValue: string;
  isPermitted: boolean;
  updatedAt: number;
}

export interface KnowledgeEntryItem {
  id: number;
  topic: string;
  title: string;
  content: string;
  keywords: string;
  sourceUrl?: string;
  confidence: number;
  accessCount: number;
  updatedAt: number;
}

export interface SearchLogItem {
  id: number;
  queryText: string;
  summary: string;
  sources: SearchSource[];
  hitCount: number;
  lastUsedAt: number;
}

export interface ConnectionHealthState {
  online: boolean;
  serverReady: boolean;
  aiReady: boolean | null;
  dbReady: boolean | null;
  latencyMs: number | null;
  reconnecting: boolean;
  lastCheckedAt: number | null;
}

