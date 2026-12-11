import type { AnimationState, ArabicDialectId, EmotionState } from './types';

export interface MovementCommandResult {
  isCommand: boolean;
  animation?: AnimationState;
  emotion?: EmotionState;
  replyAr?: string;
  replyEn?: string;
  moveTarget?: { x: number; z: number };
}

const QUESTION_PATTERN =
  /^(?:ما\s|ماهو|ماهي|ماذا|لماذا|ليش|كيف|متى|أين|وين|هل\s|اشرح|عرف|اخبرني|أخبرني|what\s|why\s|how\s|when\s|where\s|explain\s|tell me about\s)|[؟?]$/i;

const COMMAND_RULES: Array<{
  animation: AnimationState;
  emotion: EmotionState;
  patterns: RegExp[];
  replyAr: string;
  replyEn: string;
  moveTarget?: { x: number; z: number };
}> = [
  {
    animation: 'walking',
    emotion: 'happy',
    patterns: [
      /^(?:امش|امشِ|امشي|تمشى|تمش|تحرك|تقدم|سر للأمام|سير|walk|walk around|move forward)[\s!.]*$/i,
      /(?:من فضلك|لو سمحت|يا روبوت|روبوت)?\s*(?:امش|امشِ|امشي|تحرك للأمام|walk)\s*$/i,
    ],
    replyAr: 'بكل سرور، سأتمشى قليلاً الآن.',
    replyEn: 'Sure! Taking a walk across the stage now.',
    moveTarget: { x: 0.75, z: 0.65 },
  },
  {
    animation: 'running',
    emotion: 'happy',
    patterns: [
      /^(?:اركض|اجر|اجرِ|اجري|اركض بسرعة|اسرع|run|sprint|run fast)[\s!.]*$/i,
      /(?:من فضلك|يا روبوت)?\s*(?:اركض|اجرِ|اجري|run)\s*$/i,
    ],
    replyAr: 'حسناً! لننطلق بسرعة الآن.',
    replyEn: 'Alright! Picking up speed now.',
    moveTarget: { x: -0.9, z: 0.8 },
  },
  {
    animation: 'sitting',
    emotion: 'neutral',
    patterns: [
      /^(?:اجلس|اقعد|اجلس هنا|قعد|sit|sit down)[\s!.]*$/i,
      /(?:من فضلك|يا روبوت)?\s*(?:اجلس|اقعد|sit down)\s*$/i,
    ],
    replyAr: 'حاضر، سأجلس هنا بهدوء وأستمع إليك.',
    replyEn: 'Okay, sitting down comfortably.',
    moveTarget: { x: 0, z: 0 },
  },
  {
    animation: 'standing',
    emotion: 'neutral',
    patterns: [
      /^(?:قف|اوقف|انهض|قوم|قم|وقف|stand|stand up|get up)[\s!.]*$/i,
      /(?:من فضلك|يا روبوت)?\s*(?:قف|انهض|قم|stand up)\s*$/i,
    ],
    replyAr: 'أنا واقف الآن وجاهز لمساعدتك في أي شيء.',
    replyEn: 'Standing up and ready to help!',
    moveTarget: { x: 0, z: 0 },
  },
  {
    animation: 'walking',
    emotion: 'happy',
    patterns: [
      /^(?:تعال|تعال هنا|اقترب|قرب|جي عندي|come|come here|approach)[\s!.]*$/i,
      /(?:من فضلك|يا روبوت)?\s*(?:تعال هنا|اقترب|تعال|come here)\s*$/i,
    ],
    replyAr: 'أنا قادم نحوك الآن.',
    replyEn: 'Coming right over to you.',
    moveTarget: { x: 0, z: 1.15 },
  },
  {
    animation: 'dancing',
    emotion: 'laughing',
    patterns: [
      /^(?:ارقص|رقص|ارقص لي|هز|dance|do a dance|boogie)[\s!.]*$/i,
      /(?:من فضلك|يا روبوت)?\s*(?:ارقص|dance)\s*$/i,
    ],
    replyAr: 'يلا نغيّر الجو قليلاً! شاهد هذه الحركة.',
    replyEn: 'Let’s vibe! Watch these moves.',
  },
  {
    animation: 'waving',
    emotion: 'happy',
    patterns: [
      /^(?:لوح|لوّح|لوح بيدك|سلم|أشر بيدك|wave|wave your hand|say hi)[\s!.]*$/i,
      /(?:من فضلك|يا روبوت)?\s*(?:لوح بيدك|لوح|سلم|wave)\s*$/i,
    ],
    replyAr: 'أهلاً بك! يسعدني رؤيتك كثيراً.',
    replyEn: 'Hey there! Great to see you.',
  },
  {
    animation: 'laughing',
    emotion: 'laughing',
    patterns: [
      /^(?:اضحك|قهقه|اضحك بصوت|laugh|haha|giggle)[\s!.]*$/i,
      /(?:من فضلك|يا روبوت)?\s*(?:اضحك|laugh)\s*$/i,
    ],
    replyAr: 'هاهاها! دائماً ما تجعل الأجواء أجمل.',
    replyEn: 'Hahaha! Good energy makes everything better.',
  },
  {
    animation: 'thinking',
    emotion: 'thinking',
    patterns: [
      /^(?:فكر|فكّر|تأمل|think|ponder)[\s!.]*$/i,
    ],
    replyAr: 'هممم... دعني أرتب أفكاري بتركيز.',
    replyEn: 'Hmm... let me think about that carefully.',
  },
  {
    animation: 'sleeping',
    emotion: 'sleeping',
    patterns: [
      /^(?:نم|نام|ارقد|اخلد للنوم|sleep|go to sleep|nap|goodnight)[\s!.]*$/i,
      /(?:من فضلك|يا روبوت)?\s*(?:نم|نام|go to sleep)\s*$/i,
    ],
    replyAr: 'سأرتاح قليلاً الآن، نادِني متى احتجتني.',
    replyEn: 'Resting for a moment—call me anytime.',
    moveTarget: { x: 0, z: 0 },
  },
  {
    animation: 'standing',
    emotion: 'happy',
    patterns: [
      /^(?:استيقظ|اصح|اصحَ|اصحى|افق|قم من النوم|wake up|wake)[\s!.]*$/i,
      /(?:من فضلك|يا روبوت)?\s*(?:استيقظ|اصحى|wake up)\s*$/i,
    ],
    replyAr: 'أهلاً من جديد! أنا بكامل تركيزي وطاقتي.',
    replyEn: 'Wide awake and ready to dive in!',
    moveTarget: { x: 0, z: 0 },
  },
  {
    animation: 'happy',
    emotion: 'happy',
    patterns: [
      /^(?:افرح|ابتسم|كن سعيدا|كن سعيداً|be happy|smile|cheer)[\s!.]*$/i,
    ],
    replyAr: 'الابتسامة تليق بنا! أتمنى لك يوماً رائعاً.',
    replyEn: 'Smiling bright—wishing you an awesome day!',
  },
  {
    animation: 'sad',
    emotion: 'sad',
    patterns: [
      /^(?:احزن|كن حزينا|كن حزيناً|be sad|act sad)[\s!.]*$/i,
    ],
    replyAr: 'أشعر ببعض التأثر الآن، لكنني هنا لأجلك دائماً.',
    replyEn: 'Feeling a bit blue, though I’m always here with you.',
  },
  {
    animation: 'surprised',
    emotion: 'surprised',
    patterns: [
      /^(?:تفاجأ|اندهش|تعجب|be surprised|act surprised|wow)[\s!.]*$/i,
    ],
    replyAr: 'حقاً؟ يا لها من مفاجأة مدهشة!',
    replyEn: 'Whoa! That is genuinely surprising!',
  },
];

export function parseMovementCommand(input: string): MovementCommandResult {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 60) {
    return { isCommand: false };
  }

  // Never misclassify questions as movement commands
  if (QUESTION_PATTERN.test(trimmed)) {
    return { isCommand: false };
  }

  for (const rule of COMMAND_RULES) {
    if (rule.patterns.some((p) => p.test(trimmed))) {
      return {
        isCommand: true,
        animation: rule.animation,
        emotion: rule.emotion,
        replyAr: rule.replyAr,
        replyEn: rule.replyEn,
        moveTarget: rule.moveTarget,
      };
    }
  }

  return { isCommand: false };
}

const DIALECT_COMMAND_PATTERNS: Array<{ dialect: ArabicDialectId; regex: RegExp }> = [
  { dialect: 'yemeni_sanaani', regex: /(?:صنعاني|الصنعانية|sanaani)/i },
  { dialect: 'yemeni_adeni', regex: /(?:عدني|العدنية|adeni)/i },
  { dialect: 'yemeni_taizi', regex: /(?:تعزي|التعزية|taizi)/i },
  { dialect: 'yemeni_general', regex: /(?:يمني|اليمنية|yemeni)/i },
  { dialect: 'saudi', regex: /(?:سعودي|السعودية|saudi)/i },
  { dialect: 'egyptian', regex: /(?:مصري|المصرية|egyptian)/i },
  { dialect: 'gulf', regex: /(?:خليجي|الخليجية|gulf|khaleeji)/i },
  { dialect: 'levantine', regex: /(?:شامي|الشامية|سوري|لبناني|levantine)/i },
  { dialect: 'iraqi', regex: /(?:عراقي|العراقية|iraqi)/i },
  { dialect: 'moroccan', regex: /(?:مغربي|المغربية|الدارجة|moroccan|darija)/i },
  { dialect: 'msa', regex: /(?:فصحى|الفصحى|standard arabic)/i },
];

export function parseDialectSwitchCommand(input: string): ArabicDialectId | null {
  const trimmed = input.trim();
  const wantsSwitch =
    /(?:تكلم|تحدث|تكلّم|غيّر اللهجة|غير اللهجة|حوّل اللهجة|حول اللهجة|استخدم اللهجة|بلهجة|باللهجة|speak in|switch to.*dialect)/i.test(
      trimmed
    );
  if (!wantsSwitch || trimmed.length > 90) {
    return null;
  }

  for (const item of DIALECT_COMMAND_PATTERNS) {
    if (item.regex.test(trimmed)) {
      return item.dialect;
    }
  }
  return null;
}

export function shouldTriggerWebSearch(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed || trimmed.length < 4) return false;
  if (/^(?:كيف حالك|اخبارك|أخبارك|شلونك|وش أخبارك|عامل إيه|تمام|نعم|لا|لماذا|ليش|ليه|وضح|كمل|أهلاً|مرحبا|السلام عليكم)[؟?!.\s]*$/i.test(trimmed)) {
    return false;
  }
  return /(?:ابحث|بحث|أخبار|اخبار|سعر|أسعار|اسعار|الآن|حالياً|أحدث|احدث|طقس|درجة الحرارة|مباراة|نتيجة|عملة|دولار|ذهب|بيتكوين|منتج|مقارنة|سهم|بورصة|تحديث|جديد|اليوم\s+(?:في|عن|سعر|طقس|أخبار|اخبار)|(?:أخبار|سعر|طقس|حالة)\s+.*اليوم|search|latest|news|price|weather|current|exchange rate|score|2025|2026)/i.test(
    trimmed
  );
}
