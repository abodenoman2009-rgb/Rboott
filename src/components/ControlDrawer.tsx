import React from 'react';
import {
  Activity,
  BookOpen,
  Cpu,
  Download,
  ExternalLink,
  Globe,
  History,
  LogIn,
  LogOut,
  Palette,
  Plus,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  Volume2,
  X,
} from 'lucide-react';
import { PWAInstallButton } from './PWAInstallButton';
import {
  ANIMATION_CATALOG,
  ARABIC_DIALECTS,
  LANGUAGES_CATALOG,
  OUTFIT_CATALOG,
  VOICE_PRESETS,
} from '../shared/catalog';
import type {
  AnimationState,
  ChatMessage,
  ConversationSummary,
  KnowledgeEntryItem,
  NetworkTier,
  OutfitId,
  SearchLogItem,
  UserMemoryFact,
  UserSettings,
  VoiceId,
} from '../shared/types';
import type { User } from '../lib/firebase';

export type DrawerTab = 'voices' | 'animations' | 'appearance' | 'history' | null;

interface ControlDrawerProps {
  activeTab: DrawerTab;
  onClose: () => void;
  onTabChange: (tab: DrawerTab) => void;
  settings: UserSettings;
  onUpdateSettings: (patch: Partial<UserSettings>) => void;
  volume?: number;
  onUpdateVolume?: (nextVolume: number) => void;
  networkTier?: NetworkTier;
  currentAnimation: AnimationState;
  onTriggerAnimation: (anim: AnimationState) => void;
  onPreviewVoice: (voiceId: VoiceId) => void;
  onExportGLB: (() => Promise<void>) | null;
  user: User | null;
  saveMemory: boolean;
  onToggleSaveMemory: (next: boolean) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  conversations: ConversationSummary[];
  activeConvId: string | null;
  onSelectConversation: (convId: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (convId: string) => void;
  onClearAllMemory: () => void;
  messages: ChatMessage[];
  memoryFacts?: UserMemoryFact[];
  onAddMemoryFact?: (category: string, factValue: string) => Promise<string | null>;
  onDeleteMemoryFact?: (id: number) => void;
  knowledgeEntries?: KnowledgeEntryItem[];
  onSearchKnowledge?: (q: string) => void;
  onAddKnowledgeEntry?: (topic: string, title: string, content: string) => Promise<string | null>;
  onDeleteKnowledgeEntry?: (id: number) => void;
  searchLogs?: SearchLogItem[];
}

const PRIMARY_SWATCHES = ['#565d3f', '#1e293b', '#0f172a', '#eef4ff', '#312e81'];
const ACCENT_SWATCHES = ['#8d835e', '#1688f7', '#22d3ee', '#10b981', '#f43f5e'];
const EYE_SWATCHES = ['#5b7c87', '#38bdf8', '#a78bfa', '#34d399', '#fbbf24'];

export const ControlDrawer: React.FC<ControlDrawerProps> = ({
  activeTab,
  onClose,
  onTabChange,
  settings,
  onUpdateSettings,
  volume = 1,
  onUpdateVolume,
  networkTier = 'fast',
  currentAnimation,
  onTriggerAnimation,
  onPreviewVoice,
  onExportGLB,
  user,
  saveMemory,
  onToggleSaveMemory,
  onSignIn,
  onSignOut,
  conversations,
  activeConvId,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onClearAllMemory,
  messages,
  memoryFacts = [],
  onAddMemoryFact,
  onDeleteMemoryFact,
  knowledgeEntries = [],
  onSearchKnowledge,
  onAddKnowledgeEntry,
  onDeleteKnowledgeEntry,
  searchLogs = [],
}) => {
  const [newFactText, setNewFactText] = React.useState('');
  const [newFactCat, setNewFactCat] = React.useState('preference');
  const [factFeedback, setFactFeedback] = React.useState<string | null>(null);
  const [knowledgeQuery, setKnowledgeQuery] = React.useState('');
  const [newKnowledgeTopic, setNewKnowledgeTopic] = React.useState('تقنية ومعلومات');
  const [newKnowledgeTitle, setNewKnowledgeTitle] = React.useState('');
  const [newKnowledgeContent, setNewKnowledgeContent] = React.useState('');
  const [knowledgeFeedback, setKnowledgeFeedback] = React.useState<string | null>(null);

  if (!activeTab) return null;

  const networkLabel =
    networkTier === 'offline'
      ? 'غير متصل'
      : networkTier === 'slow'
        ? 'بطيء (وضع التوفير)'
        : networkTier === 'medium'
          ? 'متوسط'
          : 'فائق السرعة';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="لوحة التحكم والإعدادات"
      className="fixed inset-0 z-40 flex items-center justify-center sm:justify-end bg-black/60 p-3 sm:p-5"
    >
      <div className="w-full max-w-md max-h-[88vh] flex flex-col rounded-3xl border border-white/10 bg-[#141820] text-slate-100 shadow-2xl overflow-hidden">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-2 px-3.5 py-3 border-b border-white/10">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 flex-1">
            {(
              [
                { id: 'appearance', label: 'المظهر والأداء', icon: Palette },
                { id: 'voices', label: 'الأصوات واللغات', icon: Volume2 },
                { id: 'animations', label: 'الحركات', icon: Activity },
                { id: 'history', label: 'الذاكرة والسجل', icon: History },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => onTabChange(tab.id)}
                  className={`flex items-center justify-center gap-1 px-2 py-2 rounded-xl text-[11px] font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#1688f7] text-white'
                      : 'text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-label="إغلاق اللوحة"
            onClick={onClose}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 overflow-y-auto robo-scroll p-4 space-y-5">
          {activeTab === 'voices' && (
            <>
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-cyan-300">اختيار الصوت الحقيقي</h3>
                  <span className="text-xs text-slate-400">7 أصوات متاحة</span>
                </div>
                <div className="grid grid-cols-1 gap-2">
                  {VOICE_PRESETS.map((voice) => {
                    const selected = settings.voiceId === voice.id;
                    return (
                      <div
                        key={voice.id}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                          selected
                            ? 'border-cyan-400 bg-cyan-500/10'
                            : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateSettings({
                              voiceId: voice.id,
                              speechPitch: voice.defaultPitch,
                              speechRate: voice.defaultRate,
                            })
                          }
                          className="flex-1 text-right"
                        >
                          <div className="text-sm font-semibold text-slate-100">
                            {voice.labelAr}{' '}
                            <span className="text-xs font-normal text-slate-400">
                              · {voice.labelEn}
                            </span>
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => onPreviewVoice(voice.id)}
                          aria-label={`تجربة ${voice.labelAr}`}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-cyan-300 whitespace-nowrap shrink-0"
                        >
                          تجربة
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="space-y-3 pt-3 border-t border-slate-800">
                <h3 className="text-sm font-bold text-cyan-300">سرعة الكلام ودرجة الصوت</h3>
                <label className="block space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-300">
                    <span>سرعة النطق</span>
                    <span className="font-mono-num text-cyan-300">
                      {settings.speechRate.toFixed(2)}x
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.6"
                    max="1.6"
                    step="0.05"
                    value={settings.speechRate}
                    onChange={(e) =>
                      onUpdateSettings({ speechRate: parseFloat(e.target.value) })
                    }
                    className="w-full accent-cyan-400"
                  />
                </label>

                {onUpdateVolume && (
                  <label className="block space-y-1.5">
                    <div className="flex justify-between text-xs text-slate-300">
                      <span>مستوى الصوت (Volume)</span>
                      <span className="font-mono-num text-cyan-300">
                        {Math.round(volume * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      min="0"
                      max="1.5"
                      step="0.05"
                      value={volume}
                      onChange={(e) =>
                        onUpdateVolume(parseFloat(e.target.value))
                      }
                      aria-label="مستوى الصوت"
                      className="w-full accent-cyan-400"
                    />
                  </label>
                )}

                <label className="block space-y-1.5">
                  <div className="flex justify-between text-xs text-slate-300">
                    <span>درجة الصوت والنبرة (Pitch)</span>
                    <span className="font-mono-num text-cyan-300">
                      {settings.speechPitch.toFixed(2)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min="0.65"
                    max="1.5"
                    step="0.05"
                    value={settings.speechPitch}
                    onChange={(e) =>
                      onUpdateSettings({ speechPitch: parseFloat(e.target.value) })
                    }
                    className="w-full accent-cyan-400"
                  />
                </label>

                <label className="flex items-center justify-between p-3 rounded-xl border border-slate-800 bg-slate-900/60 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-slate-100">
                      وضع المحادثة المستمرة
                    </div>
                    <div className="text-xs text-slate-400">
                      يستمع تلقائياً بعد انتهاء الرفيق الذكي من الكلام
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.continuousMode}
                    onChange={(e) =>
                      onUpdateSettings({ continuousMode: e.target.checked })
                    }
                    className="w-4 h-4 accent-cyan-400"
                  />
                </label>
              </section>

              <section className="space-y-3 pt-3 border-t border-slate-800">
                <div className="flex items-center gap-2 text-sm font-bold text-cyan-300">
                  <Globe className="w-4 h-4" />
                  <h3>اللغة واللهجات العربية</h3>
                </div>

                <label className="flex items-center justify-between p-2.5 rounded-xl border border-slate-800 bg-slate-900/60 cursor-pointer">
                  <span className="text-xs font-semibold text-slate-200">
                    التعرف التلقائي على اللغة
                  </span>
                  <input
                    type="checkbox"
                    checked={settings.autoDetectLang}
                    onChange={(e) =>
                      onUpdateSettings({ autoDetectLang: e.target.checked })
                    }
                    className="w-4 h-4 accent-cyan-400"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs text-slate-400">اللغة</span>
                  <select
                    value={settings.language}
                    onChange={(e) =>
                      onUpdateSettings({
                        language: e.target.value as UserSettings['language'],
                      })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100"
                  >
                    {LANGUAGES_CATALOG.map((lang) => (
                      <option key={lang.id} value={lang.id}>
                        {lang.labelAr} · {lang.labelEn}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs text-slate-400">
                    اللهجة العربية (اليمنية، الصنعانية، العدنية، التعزية، وغيرها)
                  </span>
                  <select
                    value={settings.dialect}
                    onChange={(e) =>
                      onUpdateSettings({
                        dialect: e.target.value as UserSettings['dialect'],
                      })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-slate-100"
                  >
                    {ARABIC_DIALECTS.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.labelAr}
                      </option>
                    ))}
                  </select>
                </label>
              </section>
            </>
          )}

          {activeTab === 'animations' && (
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-cyan-300">
                  محرك التحريك ثلاثي الأبعاد ({ANIMATION_CATALOG.length} حركة)
                </h3>
                <span className="text-xs text-slate-400">انتقال سلس</span>
              </div>
              <p className="text-xs text-slate-400">
                يمكنك تجربة كل حركة مباشرة أو طلبها بالصوت والكتابة (مثل: امشِ، ارقص، اجلس،
                لوح بيدك، اضحك، نم، استيقظ).
              </p>
              <div className="grid grid-cols-3 gap-2">
                {ANIMATION_CATALOG.map((anim) => {
                  const active = currentAnimation === anim.id;
                  return (
                    <button
                      key={anim.id}
                      type="button"
                      onClick={() => onTriggerAnimation(anim.id)}
                      className={`p-2.5 rounded-xl border text-center transition-colors ${
                        active
                          ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                          : 'border-slate-800 bg-slate-900/60 text-slate-200 hover:border-slate-700'
                      }`}
                    >
                      <div className="text-xs font-bold">{anim.labelAr}</div>
                      <div className="text-[11px] text-slate-400">{anim.labelEn}</div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          {activeTab === 'appearance' && (
            <>
              <section className="space-y-2.5">
                <div className="flex items-center gap-2 text-sm font-bold text-cyan-300">
                  <Sparkles className="w-4 h-4" />
                  <h3>أزياء الشخصية المستقبلية</h3>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {OUTFIT_CATALOG.map((outfit) => {
                    const active = settings.outfit === outfit.id;
                    return (
                      <button
                        key={outfit.id}
                        type="button"
                        onClick={() =>
                          onUpdateSettings({ outfit: outfit.id as OutfitId })
                        }
                        className={`p-2.5 rounded-xl border text-right transition-colors ${
                          active
                            ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                            : 'border-slate-800 bg-slate-900/60 text-slate-200 hover:border-slate-700'
                        }`}
                      >
                        <div className="text-xs font-bold">{outfit.labelAr}</div>
                        <div className="text-[11px] text-slate-400">{outfit.labelEn}</div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="space-y-3 pt-3 border-t border-slate-800">
                <h3 className="text-sm font-bold text-cyan-300">تخصيص الألوان</h3>

                <div className="space-y-1.5">
                  <span className="text-xs text-slate-400">لون السترة والملابس</span>
                  <div className="flex items-center gap-2">
                    {PRIMARY_SWATCHES.map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={`لون السترة ${color}`}
                        onClick={() => onUpdateSettings({ primaryColor: color })}
                        className={`w-8 h-8 rounded-full border-2 transition-transform ${
                          settings.primaryColor === color
                            ? 'border-cyan-400 scale-110'
                            : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs text-slate-400">لون الإضاءة والحواف التقنية</span>
                  <div className="flex items-center gap-2">
                    {ACCENT_SWATCHES.map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={`لون الحواف ${color}`}
                        onClick={() => onUpdateSettings({ accentColor: color })}
                        className={`w-8 h-8 rounded-full border-2 transition-transform ${
                          settings.accentColor === color
                            ? 'border-white scale-110'
                            : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs text-slate-400">لون العيون وخصلة الشعر</span>
                  <div className="flex items-center gap-2">
                    {EYE_SWATCHES.map((color) => (
                      <button
                        key={color}
                        type="button"
                        aria-label={`لون العيون ${color}`}
                        onClick={() => onUpdateSettings({ eyeColor: color })}
                        className={`w-8 h-8 rounded-full border-2 transition-transform ${
                          settings.eyeColor === color
                            ? 'border-white scale-110'
                            : 'border-slate-700'
                        }`}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                </div>
              </section>

              <section className="space-y-3 pt-3 border-t border-slate-800">
                <div className="flex items-center gap-2 text-sm font-bold text-cyan-300">
                  <Cpu className="w-4 h-4" />
                  <h3>الأداء وتصدير النموذج ثلاثي الأبعاد</h3>
                </div>

                <label className="flex items-center justify-between p-3 rounded-xl border border-slate-800 bg-slate-900/60 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-slate-100">
                      الوضع الاقتصادي (Eco Mode)
                    </div>
                    <div className="text-xs text-slate-400">
                      يقلل استهلاك البطارية والذاكرة للأجهزة الضعيفة
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={settings.ecoMode}
                    onChange={(e) =>
                      onUpdateSettings({ ecoMode: e.target.checked })
                    }
                    className="w-4 h-4 accent-cyan-400"
                  />
                </label>

                <div className="flex items-center justify-between px-3 py-2 rounded-xl border border-slate-800 bg-slate-900/40 text-xs">
                  <span className="text-slate-400">حالة الاتصال التكيفية</span>
                  <span className="font-semibold text-cyan-300">{networkLabel}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {onExportGLB && (
                    <button
                      type="button"
                      onClick={onExportGLB}
                      className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl border border-slate-700 bg-slate-900 hover:bg-slate-800 text-sm font-semibold text-sky-300 transition-colors"
                    >
                      <Download className="w-4 h-4" />
                      <span>تصدير النموذج ثلاثي الأبعاد GLB</span>
                    </button>
                  )}
                  <PWAInstallButton />
                </div>
              </section>
            </>
          )}

          {activeTab === 'history' && (
            <>
              <section className="space-y-3">
                <h3 className="text-sm font-bold text-cyan-300">الحساب والخصوصية</h3>
                {user ? (
                  <div className="flex items-center justify-between p-3 rounded-xl border border-slate-800 bg-slate-900/60 gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-100 truncate">
                        {user.displayName || user.email}
                      </div>
                      <div className="text-xs text-slate-400 truncate">{user.email}</div>
                    </div>
                    <button
                      type="button"
                      onClick={onSignOut}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-700 text-xs font-semibold text-slate-300 hover:text-white hover:bg-slate-800 shrink-0"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>خروج</span>
                    </button>
                  </div>
                ) : (
                  <div className="p-3.5 rounded-xl border border-slate-800 bg-slate-900/60 space-y-2.5">
                    <p className="text-xs text-slate-300 leading-relaxed">
                      سجّل الدخول بحساب Google لحفظ إعداداتك ومحادثاتك بأمان في السحابة والوصول
                      إليها من أي جهاز مع حماية كاملة لبياناتك.
                    </p>
                    <button
                      type="button"
                      onClick={onSignIn}
                      className="w-full flex items-center justify-center gap-2 py-2 px-4 rounded-lg bg-cyan-500 text-slate-950 font-bold text-xs hover:bg-cyan-400 transition-colors"
                    >
                      <LogIn className="w-4 h-4" />
                      <span>تسجيل الدخول عبر Google</span>
                    </button>
                  </div>
                )}

                <label className="flex items-center justify-between p-3 rounded-xl border border-slate-800 bg-slate-900/60 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold text-slate-100">
                      السماح بحفظ المحادثات في الذاكرة
                    </div>
                    <div className="text-xs text-slate-400">
                      يمكنك إيقاف الحفظ أو حذف الذاكرة في أي وقت
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={saveMemory}
                    onChange={(e) => onToggleSaveMemory(e.target.checked)}
                    className="w-4 h-4 accent-cyan-400"
                  />
                </label>
              </section>

              <section className="space-y-2.5 pt-3 border-t border-slate-800">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-cyan-300">سجل المحادثات</h3>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onNewConversation}
                      className="px-2.5 py-1 rounded-lg bg-cyan-500/15 border border-cyan-400/35 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25"
                    >
                      محادثة جديدة
                    </button>
                    {conversations.length > 0 && (
                      <button
                        type="button"
                        onClick={onClearAllMemory}
                        className="px-2.5 py-1 rounded-lg bg-rose-500/15 border border-rose-500/30 text-xs font-semibold text-rose-300 hover:bg-rose-500/25"
                      >
                        مسح الكل
                      </button>
                    )}
                  </div>
                </div>

                {conversations.length === 0 ? (
                  <p className="text-xs text-slate-400 py-4 text-center">
                    لا توجد محادثات محفوظة بعد. ({messages.length} رسالة في الجلسة الحالية)
                  </p>
                ) : (
                  <div className="space-y-2">
                    {conversations.map((conv) => {
                      const active = conv.id === activeConvId;
                      return (
                        <div
                          key={conv.id}
                          className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border ${
                            active
                              ? 'border-cyan-400 bg-cyan-500/10'
                              : 'border-slate-800 bg-slate-900/60'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onSelectConversation(conv.id)}
                            className="flex-1 text-right min-w-0"
                          >
                            <div className="text-xs font-bold text-slate-100 truncate">
                              {conv.title}
                            </div>
                            <div className="text-[11px] text-slate-400 truncate">
                              {conv.lastMessagePreview}
                            </div>
                          </button>
                          <button
                            type="button"
                            aria-label={`حذف محادثة ${conv.title}`}
                            onClick={() => onDeleteConversation(conv.id)}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {user && (
                <>
                  {/* User-Permitted Personal Memories */}
                  <section className="space-y-2.5 pt-3 border-t border-slate-800">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-1.5 text-sm font-bold text-cyan-300">
                        <UserCheck className="w-4 h-4" />
                        <h3>معلوماتي المحفوظة لدى الرفيق</h3>
                      </div>
                      <span className="text-[11px] text-slate-400">محمي ضد البيانات السرية</span>
                    </div>

                    {onAddMemoryFact && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!newFactText.trim()) return;
                          const err = await onAddMemoryFact(newFactCat, newFactText.trim());
                          if (err) {
                            setFactFeedback(err);
                          } else {
                            setFactFeedback(null);
                            setNewFactText('');
                          }
                        }}
                        className="flex items-center gap-1.5"
                      >
                        <select
                          value={newFactCat}
                          onChange={(e) => setNewFactCat(e.target.value)}
                          aria-label="تصنيف المعلومة"
                          className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] text-slate-200"
                        >
                          <option value="preference">تفضيل</option>
                          <option value="profile">تعريف</option>
                          <option value="interest">اهتمام</option>
                          <option value="goal">هدف</option>
                        </select>
                        <input
                          type="text"
                          value={newFactText}
                          onChange={(e) => setNewFactText(e.target.value)}
                          placeholder="مثال: أحب الإجابات المختصرة"
                          className="flex-1 min-w-0 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                        />
                        <button
                          type="submit"
                          aria-label="حفظ المعلومة"
                          className="p-1.5 rounded-lg bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30 shrink-0"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      </form>
                    )}

                    {factFeedback && (
                      <p className="text-[11px] text-amber-300">{factFeedback}</p>
                    )}

                    {memoryFacts.length === 0 ? (
                      <p className="text-[11px] text-slate-400">
                        لا توجد معلومات شخصية مضافة بعد. يمكنك كتابتها هنا أو قول «تذكر أن...».
                      </p>
                    ) : (
                      <div className="space-y-1.5 max-h-36 overflow-y-auto robo-scroll">
                        {memoryFacts.map((fact) => (
                          <div
                            key={fact.id}
                            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border border-slate-800 bg-slate-900/60 text-xs"
                          >
                            <span className="text-slate-200 truncate">{fact.factValue}</span>
                            {onDeleteMemoryFact && (
                              <button
                                type="button"
                                aria-label="حذف المعلومة"
                                onClick={() => onDeleteMemoryFact(fact.id)}
                                className="p-1 text-slate-400 hover:text-rose-400 shrink-0"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Searchable Learned Knowledge & References */}
                  <section className="space-y-2.5 pt-3 border-t border-slate-800">
                    <div className="flex items-center gap-1.5 text-sm font-bold text-cyan-300">
                      <BookOpen className="w-4 h-4" />
                      <h3>قاعدة المعرفة والمراجع</h3>
                    </div>

                    {onSearchKnowledge && (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          value={knowledgeQuery}
                          onChange={(e) => {
                            const val = e.target.value;
                            setKnowledgeQuery(val);
                            onSearchKnowledge(val);
                          }}
                          placeholder="ابحث داخل المعرفة المحفوظة..."
                          className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                        />
                        <Search className="w-4 h-4 text-slate-400 shrink-0" />
                      </div>
                    )}

                    {onAddKnowledgeEntry && (
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          if (!newKnowledgeTitle.trim() || !newKnowledgeContent.trim()) return;
                          const err = await onAddKnowledgeEntry(
                            newKnowledgeTopic,
                            newKnowledgeTitle.trim(),
                            newKnowledgeContent.trim()
                          );
                          if (err) {
                            setKnowledgeFeedback(err);
                          } else {
                            setKnowledgeFeedback(null);
                            setNewKnowledgeTitle('');
                            setNewKnowledgeContent('');
                          }
                        }}
                        className="space-y-1.5 p-2.5 rounded-xl border border-slate-800 bg-slate-900/50"
                      >
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={newKnowledgeTopic}
                            onChange={(e) => setNewKnowledgeTopic(e.target.value)}
                            placeholder="الموضوع"
                            className="w-28 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
                          />
                          <input
                            type="text"
                            value={newKnowledgeTitle}
                            onChange={(e) => setNewKnowledgeTitle(e.target.value)}
                            placeholder="عنوان المعلومة أو المرجع"
                            className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                          />
                        </div>
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={newKnowledgeContent}
                            onChange={(e) => setNewKnowledgeContent(e.target.value)}
                            placeholder="تفاصيل الحقيقة أو المرجع الذي يتعلمه الرفيق..."
                            className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
                          />
                          <button
                            type="submit"
                            className="px-2.5 py-1 rounded-lg bg-cyan-500/20 text-cyan-200 hover:bg-cyan-500/30 text-[11px] font-semibold shrink-0"
                          >
                            تعليم
                          </button>
                        </div>
                        {knowledgeFeedback && (
                          <p className="text-[11px] text-amber-300">{knowledgeFeedback}</p>
                        )}
                      </form>
                    )}

                    {knowledgeEntries.length > 0 && (
                      <div className="space-y-1.5 max-h-40 overflow-y-auto robo-scroll">
                        {knowledgeEntries.map((entry) => (
                          <div
                            key={entry.id}
                            className="p-2 rounded-lg border border-slate-800 bg-slate-900/60 text-xs space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-100 truncate">
                                {entry.title}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="text-[10px] text-cyan-300">{entry.topic}</span>
                                {onDeleteKnowledgeEntry && (
                                  <button
                                    type="button"
                                    aria-label={`حذف ${entry.title}`}
                                    onClick={() => onDeleteKnowledgeEntry(entry.id)}
                                    className="p-0.5 text-slate-400 hover:text-rose-400"
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            </div>
                            <p className="text-[11px] text-slate-300 line-clamp-2">
                              {entry.content}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </section>

                  {/* Web Search History */}
                  {searchLogs.length > 0 && (
                    <section className="space-y-2 pt-3 border-t border-slate-800">
                      <div className="flex items-center gap-1.5 text-sm font-bold text-cyan-300">
                        <Search className="w-4 h-4" />
                        <h3>سجل البحث المباشر</h3>
                      </div>
                      <div className="space-y-1.5 max-h-36 overflow-y-auto robo-scroll">
                        {searchLogs.slice(0, 8).map((log) => (
                          <div
                            key={log.id}
                            className="p-2 rounded-lg border border-slate-800 bg-slate-900/50 text-xs space-y-1"
                          >
                            <div className="font-semibold text-slate-100 truncate">
                              {log.queryText}
                            </div>
                            {log.sources[0] && (
                              <a
                                href={log.sources[0].url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:underline truncate max-w-full"
                              >
                                <ExternalLink className="w-3 h-3 shrink-0" />
                                <span className="truncate">{log.sources[0].title}</span>
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    </section>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
