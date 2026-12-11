import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { DEFAULT_USER_SETTINGS } from '../shared/catalog';
import { safeParseResponseJson } from '../shared/safeCodec';
import type {
  AnimationState,
  ChatMessage,
  CompanionPersona,
  ConversationSummary,
  EmotionState,
  KnowledgeEntryItem,
  SearchLogItem,
  UserMemoryFact,
  UserSettings,
} from '../shared/types';
import { authFetch, db, handleFirestoreError, OperationType, type User } from './firebase';

const LOCAL_SETTINGS_KEY = 'robo_baby_settings_v1';
const LOCAL_CONVERSATIONS_KEY = 'robo_baby_offline_cache_v1';

export function sanitizeSettings(raw: Partial<UserSettings> | undefined): UserSettings {
  const merged = { ...DEFAULT_USER_SETTINGS, ...(raw ?? {}) };
  return {
    voiceId: merged.voiceId,
    speechRate: Math.min(2.0, Math.max(0.5, Number(merged.speechRate) || 1.0)),
    speechPitch: Math.min(2.0, Math.max(0.5, Number(merged.speechPitch) || 1.0)),
    language: String(merged.language || 'auto').slice(0, 20) as UserSettings['language'],
    dialect: String(merged.dialect || 'auto').slice(0, 40) as UserSettings['dialect'],
    autoDetectLang: Boolean(merged.autoDetectLang),
    continuousMode: Boolean(merged.continuousMode),
    ecoMode: Boolean(merged.ecoMode),
    outfit: String(merged.outfit || 'classic').slice(0, 40) as UserSettings['outfit'],
    primaryColor: String(merged.primaryColor || '#eef4ff').slice(0, 20),
    accentColor: String(merged.accentColor || '#06b6d4').slice(0, 20),
    eyeColor: String(merged.eyeColor || '#22d3ee').slice(0, 20),
  };
}

export function loadLocalSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(LOCAL_SETTINGS_KEY);
    if (!raw) return DEFAULT_USER_SETTINGS;
    return sanitizeSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_USER_SETTINGS;
  }
}

export function saveLocalSettings(settings: UserSettings) {
  try {
    localStorage.setItem(LOCAL_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLocalCache(): {
  conversations: ConversationSummary[];
  messagesByConv: Record<string, ChatMessage[]>;
} {
  try {
    const raw = localStorage.getItem(LOCAL_CONVERSATIONS_KEY);
    if (!raw) return { conversations: [], messagesByConv: {} };
    return JSON.parse(raw);
  } catch {
    return { conversations: [], messagesByConv: {} };
  }
}

export function saveLocalCache(
  conversations: ConversationSummary[],
  messagesByConv: Record<string, ChatMessage[]>
) {
  try {
    localStorage.setItem(
      LOCAL_CONVERSATIONS_KEY,
      JSON.stringify({ conversations: conversations.slice(0, 20), messagesByConv })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export async function ensureUserProfile(user: User): Promise<{
  settings: UserSettings;
  saveMemory: boolean;
}> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      return {
        settings: sanitizeSettings(data.settings),
        saveMemory: typeof data.saveMemory === 'boolean' ? data.saveMemory : true,
      };
    }

    const initialSettings = loadLocalSettings();
    const displayName = (user.displayName || user.email?.split('@')[0] || 'Robo Friend').slice(0, 100);
    const email = (user.email || '').slice(0, 150);

    await setDoc(ref, {
      uid: user.uid,
      displayName,
      email,
      saveMemory: true,
      settings: initialSettings,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    return { settings: initialSettings, saveMemory: true };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserSettingsRemote(
  uid: string,
  settings: UserSettings,
  saveMemory?: boolean
): Promise<void> {
  const path = `users/${uid}`;
  const ref = doc(db, 'users', uid);
  try {
    const clean = sanitizeSettings(settings);
    if (typeof saveMemory === 'boolean') {
      await updateDoc(ref, {
        settings: clean,
        saveMemory,
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        settings: clean,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function fetchConversations(uid: string): Promise<ConversationSummary[]> {
  const path = `users/${uid}/conversations`;
  try {
    const q = query(
      collection(db, 'users', uid, 'conversations'),
      where('ownerId', '==', uid),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        const ts = data.updatedAt as Timestamp | undefined;
        return {
          id: d.id,
          title: String(data.title || 'محادثة'),
          dialect: String(data.dialect || 'auto'),
          language: String(data.language || 'auto'),
          messageCount: Number(data.messageCount || 0),
          lastMessagePreview: String(data.lastMessagePreview || ''),
          updatedAt: ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Date.now(),
        };
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchConversationMessages(
  uid: string,
  conversationId: string
): Promise<ChatMessage[]> {
  const path = `users/${uid}/conversations/${conversationId}/messages`;
  try {
    const q = query(
      collection(db, 'users', uid, 'conversations', conversationId, 'messages'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d): ChatMessage => {
        const data = d.data();
        const ts = data.createdAt as Timestamp | undefined;
        return {
          id: d.id,
          role: data.role === 'user' ? 'user' : 'assistant',
          text: String(data.text || ''),
          animation: (data.animation || 'idle') as AnimationState,
          emotion: (data.emotion || 'neutral') as EmotionState,
          sources: Array.isArray(data.sources) ? data.sources : [],
          timestamp: ts && typeof ts.toMillis === 'function' ? ts.toMillis() : Date.now(),
        };
      })
      .sort((a, b) => a.timestamp - b.timestamp);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function persistConversationExchange(params: {
  uid: string;
  conversationId: string;
  isNewConversation: boolean;
  title: string;
  dialect: string;
  language: string;
  previousCount: number;
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
}): Promise<void> {
  const {
    uid,
    conversationId,
    isNewConversation,
    title,
    dialect,
    language,
    previousCount,
    userMessage,
    assistantMessage,
  } = params;

  const convRef = doc(db, 'users', uid, 'conversations', conversationId);
  const userMsgRef = doc(
    db,
    'users',
    uid,
    'conversations',
    conversationId,
    'messages',
    userMessage.id
  );
  const botMsgRef = doc(
    db,
    'users',
    uid,
    'conversations',
    conversationId,
    'messages',
    assistantMessage.id
  );

  const safeTitle = title.trim().slice(0, 160) || 'محادثة جديدة';
  const safePreview = assistantMessage.text.trim().slice(0, 300) || '...';
  const safeSources = assistantMessage.sources.slice(0, 10).map((s) => ({
    title: String(s.title || s.url).slice(0, 200),
    url: String(s.url).slice(0, 500),
  }));

  const path = `users/${uid}/conversations/${conversationId}`;
  try {
    const batch = writeBatch(db);
    if (isNewConversation) {
      batch.set(convRef, {
        ownerId: uid,
        title: safeTitle,
        dialect: dialect.slice(0, 40),
        language: language.slice(0, 20),
        messageCount: Math.min(500, previousCount + 2),
        lastMessagePreview: safePreview,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(convRef, {
        title: safeTitle,
        dialect: dialect.slice(0, 40),
        language: language.slice(0, 20),
        messageCount: Math.min(500, previousCount + 2),
        lastMessagePreview: safePreview,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(userMsgRef, {
      ownerId: uid,
      role: 'user',
      text: userMessage.text.slice(0, 8000) || '...',
      animation: userMessage.animation.slice(0, 40),
      emotion: userMessage.emotion.slice(0, 40),
      sources: [],
      createdAt: serverTimestamp(),
    });

    batch.set(botMsgRef, {
      ownerId: uid,
      role: 'assistant',
      text: assistantMessage.text.slice(0, 8000) || '...',
      animation: assistantMessage.animation.slice(0, 40),
      emotion: assistantMessage.emotion.slice(0, 40),
      sources: safeSources,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteConversationRemote(
  uid: string,
  conversationId: string
): Promise<void> {
  const path = `users/${uid}/conversations/${conversationId}`;
  try {
    const msgsQuery = query(
      collection(db, 'users', uid, 'conversations', conversationId, 'messages'),
      where('ownerId', '==', uid),
      limit(200)
    );
    const msgSnap = await getDocs(msgsQuery);
    const batch = writeBatch(db);
    for (const d of msgSnap.docs) {
      batch.delete(d.ref);
    }
    batch.delete(doc(db, 'users', uid, 'conversations', conversationId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function clearAllConversationsRemote(uid: string): Promise<void> {
  const convs = await fetchConversations(uid);
  for (const c of convs) {
    await deleteConversationRemote(uid, c.id);
  }
}

// --- PostgreSQL Cloud SQL Sync & Knowledge / Personal Memory API Clients ---

export async function fetchSqlPreferences(): Promise<{
  settings: UserSettings | null;
  saveMemory: boolean;
  persona: CompanionPersona;
} | null> {
  try {
    const res = await authFetch('/api/preferences');
    const parsed = await safeParseResponseJson<{
      settings?: UserSettings | null;
      saveMemory?: boolean;
      persona?: CompanionPersona;
    }>(res);
    if (!parsed.ok || !parsed.data) return null;
    return {
      settings: parsed.data.settings ? sanitizeSettings(parsed.data.settings) : null,
      saveMemory: typeof parsed.data.saveMemory === 'boolean' ? parsed.data.saveMemory : true,
      persona: parsed.data.persona === 'man' ? 'man' : 'kid',
    };
  } catch {
    return null;
  }
}

export async function updateSqlPreferences(patch: {
  settings?: UserSettings;
  saveMemory?: boolean;
  persona?: CompanionPersona;
}): Promise<void> {
  try {
    await authFetch('/api/preferences', {
      method: 'PUT',
      body: JSON.stringify(patch),
    });
  } catch {
    // Firestore + localStorage retain fallback state
  }
}

export async function fetchSqlConversations(): Promise<ConversationSummary[] | null> {
  try {
    const res = await authFetch('/api/conversations');
    const parsed = await safeParseResponseJson<{ conversations?: ConversationSummary[] }>(res);
    if (!parsed.ok || !parsed.data?.conversations) return null;
    return parsed.data.conversations;
  } catch {
    return null;
  }
}

export async function fetchSqlConversationMessages(
  conversationId: string
): Promise<ChatMessage[] | null> {
  try {
    const res = await authFetch(`/api/conversations/${encodeURIComponent(conversationId)}/messages`);
    const parsed = await safeParseResponseJson<{ messages?: ChatMessage[] }>(res);
    if (!parsed.ok || !parsed.data?.messages) return null;
    return parsed.data.messages;
  } catch {
    return null;
  }
}

export async function persistSqlConversationExchange(params: {
  conversationId: string;
  title: string;
  topic?: string;
  activeContext?: string;
  dialect: string;
  language: string;
  messageCount: number;
  userMessage: ChatMessage;
  assistantMessage: ChatMessage;
}): Promise<void> {
  try {
    await authFetch(`/api/conversations/${encodeURIComponent(params.conversationId)}/exchange`, {
      method: 'POST',
      body: JSON.stringify({
        title: params.title,
        topic: params.topic,
        activeContext: params.activeContext,
        dialect: params.dialect,
        language: params.language,
        messageCount: params.messageCount,
        userMessage: {
          id: params.userMessage.id,
          text: params.userMessage.text,
          animation: params.userMessage.animation,
          emotion: params.userMessage.emotion,
        },
        assistantMessage: {
          id: params.assistantMessage.id,
          text: params.assistantMessage.text,
          animation: params.assistantMessage.animation,
          emotion: params.assistantMessage.emotion,
          usedSearch: params.assistantMessage.usedSearch,
          sources: params.assistantMessage.sources,
        },
      }),
    });
  } catch {
    // Firestore + localStorage retain fallback
  }
}

export async function deleteSqlConversation(conversationId: string): Promise<void> {
  try {
    await authFetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
      method: 'DELETE',
    });
  } catch {
    // Ignore fallback error
  }
}

export async function clearSqlConversations(): Promise<void> {
  try {
    await authFetch('/api/conversations', { method: 'DELETE' });
  } catch {
    // Ignore fallback error
  }
}

export async function fetchUserMemoryFacts(): Promise<UserMemoryFact[]> {
  try {
    const res = await authFetch('/api/memory/facts');
    const parsed = await safeParseResponseJson<{ facts?: UserMemoryFact[] }>(res);
    return parsed.ok && parsed.data?.facts ? parsed.data.facts : [];
  } catch {
    return [];
  }
}

export async function addUserMemoryFact(params: {
  category: string;
  factValue: string;
}): Promise<{ ok: boolean; fact?: UserMemoryFact; error?: string }> {
  const res = await authFetch('/api/memory/facts', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const parsed = await safeParseResponseJson<{ fact?: UserMemoryFact; error?: string }>(res);
  if (!parsed.ok) {
    return { ok: false, error: parsed.errorMessage || parsed.data?.error || 'تعذر الحفظ.' };
  }
  return { ok: true, fact: parsed.data?.fact };
}

export async function deleteUserMemoryFact(id: number): Promise<void> {
  await authFetch(`/api/memory/facts/${id}`, { method: 'DELETE' });
}

export async function fetchKnowledgeEntries(q?: string): Promise<KnowledgeEntryItem[]> {
  try {
    const qs = q && q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
    const res = await authFetch(`/api/knowledge${qs}`);
    const parsed = await safeParseResponseJson<{ entries?: KnowledgeEntryItem[] }>(res);
    return parsed.ok && parsed.data?.entries ? parsed.data.entries : [];
  } catch {
    return [];
  }
}

export async function addKnowledgeEntry(params: {
  topic: string;
  title: string;
  content: string;
  keywords?: string;
}): Promise<{ ok: boolean; entry?: KnowledgeEntryItem; error?: string }> {
  const res = await authFetch('/api/knowledge', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  const parsed = await safeParseResponseJson<{ entry?: KnowledgeEntryItem; error?: string }>(res);
  if (!parsed.ok) {
    return { ok: false, error: parsed.errorMessage || parsed.data?.error || 'تعذر الحفظ.' };
  }
  return { ok: true, entry: parsed.data?.entry };
}

export async function deleteKnowledgeEntry(id: number): Promise<void> {
  await authFetch(`/api/knowledge/${id}`, { method: 'DELETE' });
}

export async function fetchSearchHistory(): Promise<SearchLogItem[]> {
  try {
    const res = await authFetch('/api/search-history');
    const parsed = await safeParseResponseJson<{ logs?: SearchLogItem[] }>(res);
    return parsed.ok && parsed.data?.logs ? parsed.data.logs : [];
  } catch {
    return [];
  }
}

