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
import type {
  AnimationState,
  ChatMessage,
  ConversationSummary,
  EmotionState,
  UserSettings,
} from '../shared/types';
import { db, handleFirestoreError, OperationType, type User } from './firebase';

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
