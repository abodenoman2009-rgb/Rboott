import type {
  AnimationState,
  ArabicDialectId,
  LanguageId,
  OutfitId,
  UserSettings,
  VoiceId,
} from './types';

export interface VoicePreset {
  id: VoiceId;
  labelAr: string;
  labelEn: string;
  geminiVoiceName: string;
  ttsModel: 'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts';
  stylePrompt: string;
  defaultPitch: number;
  defaultRate: number;
}

export const VOICE_PRESETS: VoicePreset[] = [
  {
    id: 'young_man',
    labelAr: 'صوت شاب عربي',
    labelEn: 'Young Man (Natural)',
    geminiVoiceName: 'Zephyr',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    stylePrompt:
      'Natural, warm, expressive young Arab man voice with fluent pronunciation, clear pacing, and friendly human cadence.',
    defaultPitch: 1.0,
    defaultRate: 1.0,
  },
  {
    id: 'adult_woman',
    labelAr: 'صوت فتاة عربية',
    labelEn: 'Young Woman (Natural)',
    geminiVoiceName: 'Kore',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    stylePrompt:
      'Clear, warm, natural young woman voice, articulate, expressive, and fluent in Arabic and global languages.',
    defaultPitch: 1.03,
    defaultRate: 1.0,
  },
  {
    id: 'adult_man',
    labelAr: 'صوت شاب هادئ',
    labelEn: 'Calm Man',
    geminiVoiceName: 'Fenrir',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    stylePrompt:
      'Warm, calm, resonant male companion voice, steady, reassuring, and natural.',
    defaultPitch: 0.94,
    defaultRate: 0.98,
  },
  {
    id: 'formal',
    labelAr: 'صوت رسمي متزن',
    labelEn: 'Formal Assistant',
    geminiVoiceName: 'Orus',
    ttsModel: 'gemini-3.8-flash-lite-tts',
    stylePrompt:
      'Crisp, composed, confident personal assistant voice with clear studio diction.',
    defaultPitch: 0.98,
    defaultRate: 0.98,
  },
  {
    id: 'radio',
    labelAr: 'صوت إذاعي عميق',
    labelEn: 'Studio Host',
    geminiVoiceName: 'Charon',
    ttsModel: 'gemini-3.8-flash-tts',
    stylePrompt:
      'Rich, charismatic studio broadcaster voice with dramatic clarity and warm authority.',
    defaultPitch: 0.93,
    defaultRate: 0.98,
  },
  {
    id: 'child_boy',
    labelAr: 'صوت فتى مرح',
    labelEn: 'Youthful Boy',
    geminiVoiceName: 'Puck',
    ttsModel: 'gemini-3.8-flash-tts',
    stylePrompt:
      'Cheerful, bright, energetic youthful boy voice with natural curious intonation.',
    defaultPitch: 1.14,
    defaultRate: 1.02,
  },
  {
    id: 'child_girl',
    labelAr: 'صوت طفلة لطيفة',
    labelEn: 'Sweet Girl',
    geminiVoiceName: 'Leda',
    ttsModel: 'gemini-3.8-flash-tts',
    stylePrompt:
      'Sweet, bright, expressive young girl voice, warm and natural.',
    defaultPitch: 1.18,
    defaultRate: 1.02,
  },
];

export interface DialectOption {
  id: ArabicDialectId;
  labelAr: string;
  labelEn: string;
  promptHint: string;
}

export const ARABIC_DIALECTS: DialectOption[] = [
  {
    id: 'auto',
    labelAr: 'تلقائي (حسب لهجة المستخدم)',
    labelEn: 'Auto-Match Dialect',
    promptHint:
      'Detect the user’s exact Arabic dialect or language from their message and reply naturally in the exact same dialect (especially Yemeni Sanaani/Adeni/Taizi, Saudi, Egyptian, Gulf, Levantine, Iraqi, or Moroccan).',
  },
  {
    id: 'yemeni_general',
    labelAr: 'اليمنية (عام)',
    labelEn: 'Yemeni',
    promptHint:
      'Reply in warm, natural Yemeni Arabic (استخدم مفردات يمنية أصيلة مثل: حياك الله، كيف حالك، ما شي، تمام قوي، اشتي، خلاص).',
  },
  {
    id: 'yemeni_sanaani',
    labelAr: 'اليمنية الصنعانية',
    labelEn: 'Yemeni Sanaani',
    promptHint:
      'Reply in authentic Yemeni Sanaani dialect (اللهجة الصنعانية الأصيلة مثل: كيف انت، أشتي، مابش، ذلحين، ساع، قدهو، تمام خيرات، يا حيا).',
  },
  {
    id: 'yemeni_adeni',
    labelAr: 'اليمنية العدنية',
    labelEn: 'Yemeni Adeni',
    promptHint:
      'Reply in authentic Yemeni Adeni dialect (اللهجة العدنية اللطيفة مثل: إيش أخبارك، ذحين، شوف، باقولك، مافي شي، يا سيدي، حلو قوي).',
  },
  {
    id: 'yemeni_taizi',
    labelAr: 'اليمنية التعزية',
    labelEn: 'Yemeni Taizi',
    promptHint:
      'Reply in authentic Yemeni Taizi dialect (اللهجة التعزية مثل: إيش في، هكذا، أشتي، ماشي، ذلحين، تمام قوي، يابني).',
  },
  {
    id: 'saudi',
    labelAr: 'السعودية',
    labelEn: 'Saudi',
    promptHint:
      'Reply in natural Saudi Arabic (اللهجة السعودية مثل: هلا والله، وش أخبارك، أبشر، تمام، الحين، يعطيك العافية).',
  },
  {
    id: 'egyptian',
    labelAr: 'المصرية',
    labelEn: 'Egyptian',
    promptHint:
      'Reply in warm Egyptian Arabic (اللهجة المصرية مثل: أهلاً يا باشا، عامل إيه، دلوقتي، إزاي، تمام جداً، حاضر).',
  },
  {
    id: 'gulf',
    labelAr: 'الخليجية',
    labelEn: 'Gulf (Khaleeji)',
    promptHint:
      'Reply in natural Gulf Khaleeji Arabic (اللهجة الخليجية مثل: يا هلا، شلونك، الحين، زين، وايد حلو، ما قصرت).',
  },
  {
    id: 'levantine',
    labelAr: 'الشامية',
    labelEn: 'Levantine',
    promptHint:
      'Reply in friendly Levantine Arabic (اللهجة الشامية مثل: أهلاً وسهلاً، كيفك، هلق، شو أخبارك، منيح كتير، تكرم عينك).',
  },
  {
    id: 'iraqi',
    labelAr: 'العراقية',
    labelEn: 'Iraqi',
    promptHint:
      'Reply in warm Iraqi Arabic (اللهجة العراقية مثل: هلا بيك، شلونك، هسة، كلش زين، تدلل، عاشت ايدك).',
  },
  {
    id: 'moroccan',
    labelAr: 'المغربية',
    labelEn: 'Moroccan (Darija)',
    promptHint:
      'Reply in friendly Moroccan Darija (اللهجة المغربية الدارجة مثل: أهلاً، لاباس، دابا، مزيان بزاف، واخا، مرحبا بيك).',
  },
  {
    id: 'msa',
    labelAr: 'العربية الفصحى',
    labelEn: 'Modern Standard Arabic',
    promptHint: 'Reply in clear, modern, approachable Modern Standard Arabic.',
  },
];

export interface LanguageOption {
  id: LanguageId;
  labelAr: string;
  labelEn: string;
  bcp47: string;
}

export const LANGUAGES_CATALOG: LanguageOption[] = [
  { id: 'auto', labelAr: 'تلقائي', labelEn: 'Auto Detect', bcp47: 'ar-SA' },
  { id: 'ar', labelAr: 'العربية', labelEn: 'Arabic', bcp47: 'ar-SA' },
  { id: 'en', labelAr: 'English', labelEn: 'English', bcp47: 'en-US' },
  { id: 'fr', labelAr: 'Français', labelEn: 'French', bcp47: 'fr-FR' },
  { id: 'es', labelAr: 'Español', labelEn: 'Spanish', bcp47: 'es-ES' },
  { id: 'de', labelAr: 'Deutsch', labelEn: 'German', bcp47: 'de-DE' },
  { id: 'tr', labelAr: 'Türkçe', labelEn: 'Turkish', bcp47: 'tr-TR' },
  { id: 'ja', labelAr: '日本語', labelEn: 'Japanese', bcp47: 'ja-JP' },
  { id: 'zh', labelAr: '中文', labelEn: 'Chinese', bcp47: 'zh-CN' },
  { id: 'ko', labelAr: '한국어', labelEn: 'Korean', bcp47: 'ko-KR' },
  { id: 'hi', labelAr: 'हिन्दी', labelEn: 'Hindi', bcp47: 'hi-IN' },
  { id: 'ur', labelAr: 'اردو', labelEn: 'Urdu', bcp47: 'ur-PK' },
];

export const ANIMATION_CATALOG: { id: AnimationState; labelAr: string; labelEn: string }[] = [
  { id: 'idle', labelAr: 'انتظار', labelEn: 'Idle' },
  { id: 'walking', labelAr: 'مشي', labelEn: 'Walking' },
  { id: 'running', labelAr: 'ركض', labelEn: 'Running' },
  { id: 'sitting', labelAr: 'جلوس', labelEn: 'Sitting' },
  { id: 'standing', labelAr: 'وقوف', labelEn: 'Standing' },
  { id: 'dancing', labelAr: 'رقص', labelEn: 'Dancing' },
  { id: 'waving', labelAr: 'تلويح', labelEn: 'Waving' },
  { id: 'laughing', labelAr: 'ضحك', labelEn: 'Laughing' },
  { id: 'thinking', labelAr: 'تفكير', labelEn: 'Thinking' },
  { id: 'listening', labelAr: 'استماع', labelEn: 'Listening' },
  { id: 'talking', labelAr: 'تحدث', labelEn: 'Talking' },
  { id: 'searching', labelAr: 'بحث ذكي', labelEn: 'Searching' },
  { id: 'sleeping', labelAr: 'نوم', labelEn: 'Sleeping' },
  { id: 'happy', labelAr: 'سعادة', labelEn: 'Happy' },
  { id: 'sad', labelAr: 'حزن', labelEn: 'Sad' },
  { id: 'surprised', labelAr: 'دهشة', labelEn: 'Surprised' },
  { id: 'error', labelAr: 'اعتذار / خطأ', labelEn: 'Error' },
];

export const OUTFIT_CATALOG: { id: OutfitId; labelAr: string; labelEn: string }[] = [
  { id: 'classic', labelAr: 'سترة تكتيكية', labelEn: 'Tactical Gear' },
  { id: 'hoodie', labelAr: 'هودي تقني', labelEn: 'Tech Hoodie' },
  { id: 'astronaut', labelAr: 'بدلة فضائية', labelEn: 'Exo Suit' },
  { id: 'explorer', labelAr: 'مستكشف ذكي', labelEn: 'Cyber Explorer' },
  { id: 'royal', labelAr: 'وشاح ملكي', labelEn: 'Royal Cyber' },
];

export const DEFAULT_USER_SETTINGS: UserSettings = {
  voiceId: 'young_man',
  speechRate: 1.0,
  speechPitch: 1.0,
  language: 'auto',
  dialect: 'auto',
  autoDetectLang: true,
  continuousMode: false,
  ecoMode: false,
  outfit: 'classic',
  primaryColor: '#4f5539',
  accentColor: '#666b4c',
  eyeColor: '#5b7c87',
};

export function getVoicePreset(voiceId: VoiceId): VoicePreset {
  return VOICE_PRESETS.find((v) => v.id === voiceId) ?? VOICE_PRESETS[0];
}
