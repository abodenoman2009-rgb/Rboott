import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  conversations,
  knowledgeEntries,
  messages,
  searchLogs,
  userMemories,
  users,
} from './schema.ts';
import { containsSensitivePersonalData } from '../shared/privacyFilter.ts';
import type {
  AnimationState,
  ChatMessage,
  ConversationSummary,
  EmotionState,
  KnowledgeEntryItem,
  SearchLogItem,
  SearchSource,
  UserMemoryFact,
  UserSettings,
} from '../shared/types.ts';

const QUERY_STOP_WORDS = new Set([
  'من',
  'في',
  'على',
  'عن',
  'إلى',
  'الى',
  'ما',
  'ماذا',
  'هل',
  'كيف',
  'لماذا',
  'ليش',
  'متى',
  'أين',
  'وين',
  'هذا',
  'هذه',
  'ذلك',
  'التي',
  'الذي',
  'the',
  'and',
  'for',
  'with',
  'what',
  'how',
  'why',
  'when',
]);

function extractSearchTerms(input: string): string[] {
  const cleaned = (input || '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .trim()
    .toLowerCase();
  if (!cleaned) return [];
  const unique: string[] = [];
  for (const token of cleaned.split(/\s+/)) {
    if (token.length >= 3 && !QUERY_STOP_WORDS.has(token) && !unique.includes(token)) {
      unique.push(token);
      if (unique.length >= 4) break;
    }
  }
  return unique;
}

export function normalizeSearchQuery(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 220);
}

export async function getOrCreateSqlUser(
  uid: string,
  email: string,
  displayName?: string
) {
  try {
    const safeEmail = (email || `${uid}@firebase.local`).slice(0, 150);
    const safeName = (displayName || safeEmail.split('@')[0] || 'Robo Friend').slice(0, 100);
    const result = await db
      .insert(users)
      .values({
        uid,
        email: safeEmail,
        displayName: safeName,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: safeEmail,
          ...(displayName ? { displayName: safeName } : {}),
          updatedAt: new Date(),
        },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getUserPreferencesSql(uid: string) {
  try {
    const rows = await db
      .select()
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);
    return rows[0] ?? null;
  } catch (error) {
    console.error('Database user fetch failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function updateUserPreferencesSql(params: {
  uid: string;
  email: string;
  displayName?: string;
  settings?: UserSettings;
  saveMemory?: boolean;
  persona?: string;
}) {
  try {
    const userRow = await getOrCreateSqlUser(params.uid, params.email, params.displayName);
    const updatePatch: Partial<typeof users.$inferInsert> = {
      updatedAt: new Date(),
    };
    if (params.settings) {
      updatePatch.settingsJson = params.settings;
      updatePatch.voiceId = params.settings.voiceId;
      updatePatch.speechRate = params.settings.speechRate;
      updatePatch.speechPitch = params.settings.speechPitch;
      updatePatch.language = params.settings.language;
      updatePatch.dialect = params.settings.dialect;
    }
    if (typeof params.saveMemory === 'boolean') {
      updatePatch.saveMemory = params.saveMemory;
    }
    if (params.persona === 'kid' || params.persona === 'man') {
      updatePatch.persona = params.persona;
    }
    const [updated] = await db
      .update(users)
      .set(updatePatch)
      .where(eq(users.id, userRow.id))
      .returning();
    return updated;
  } catch (error) {
    console.error('Database preferences update failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listConversationsSql(uid: string): Promise<ConversationSummary[]> {
  try {
    const rows = await db
      .select({
        externalId: conversations.externalId,
        title: conversations.title,
        topic: conversations.topic,
        activeContext: conversations.activeContext,
        dialect: conversations.dialect,
        language: conversations.language,
        messageCount: conversations.messageCount,
        lastMessagePreview: conversations.lastMessagePreview,
        updatedAt: conversations.updatedAt,
      })
      .from(conversations)
      .innerJoin(users, eq(conversations.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(conversations.updatedAt))
      .limit(50);

    return rows.map((r) => ({
      id: r.externalId,
      title: r.title,
      topic: r.topic || undefined,
      activeContext: r.activeContext || undefined,
      dialect: r.dialect,
      language: r.language,
      messageCount: r.messageCount,
      lastMessagePreview: r.lastMessagePreview,
      updatedAt: r.updatedAt.getTime(),
    }));
  } catch (error) {
    console.error('Database conversations list failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function getConversationMessagesSql(
  uid: string,
  conversationExternalId: string
): Promise<ChatMessage[]> {
  try {
    const rows = await db
      .select({
        externalId: messages.externalId,
        role: messages.role,
        text: messages.text,
        animation: messages.animation,
        emotion: messages.emotion,
        usedSearch: messages.usedSearch,
        sourcesJson: messages.sourcesJson,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .innerJoin(users, eq(conversations.userId, users.id))
      .where(
        and(
          eq(users.uid, uid),
          eq(conversations.externalId, conversationExternalId)
        )
      )
      .orderBy(messages.createdAt)
      .limit(200);

    return rows.map((r) => ({
      id: r.externalId,
      role: r.role === 'user' ? 'user' : 'assistant',
      text: r.text,
      animation: (r.animation || 'idle') as AnimationState,
      emotion: (r.emotion || 'neutral') as EmotionState,
      usedSearch: r.usedSearch,
      sources: Array.isArray(r.sourcesJson) ? r.sourcesJson : [],
      timestamp: r.createdAt.getTime(),
    }));
  } catch (error) {
    console.error('Database messages fetch failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function upsertConversationExchangeSql(params: {
  uid: string;
  email: string;
  displayName?: string;
  conversationId: string;
  title: string;
  topic?: string;
  activeContext?: string;
  dialect: string;
  language: string;
  messageCount: number;
  userMessage: {
    id: string;
    text: string;
    animation: string;
    emotion: string;
  };
  assistantMessage: {
    id: string;
    text: string;
    animation: string;
    emotion: string;
    usedSearch?: boolean;
    sources?: SearchSource[];
  };
}): Promise<void> {
  try {
    const userRow = await getOrCreateSqlUser(params.uid, params.email, params.displayName);
    if (!userRow.saveMemory) return;

    const safeTitle = params.title.trim().slice(0, 160) || 'محادثة جديدة';
    const safeTopic = (params.topic || safeTitle).trim().slice(0, 160);
    const safePreview = params.assistantMessage.text.trim().slice(0, 300) || '...';
    const safeContext = (
      params.activeContext ||
      `آخر سؤال: ${params.userMessage.text.slice(0, 140)} | آخر رد: ${params.assistantMessage.text.slice(0, 180)}`
    ).slice(0, 600);

    const [conv] = await db
      .insert(conversations)
      .values({
        externalId: params.conversationId,
        userId: userRow.id,
        title: safeTitle,
        topic: safeTopic,
        activeContext: safeContext,
        dialect: params.dialect.slice(0, 40),
        language: params.language.slice(0, 20),
        messageCount: Math.min(500, Math.max(2, params.messageCount)),
        lastMessagePreview: safePreview,
      })
      .onConflictDoUpdate({
        target: [conversations.userId, conversations.externalId],
        set: {
          title: safeTitle,
          topic: safeTopic,
          activeContext: safeContext,
          dialect: params.dialect.slice(0, 40),
          language: params.language.slice(0, 20),
          messageCount: Math.min(500, Math.max(2, params.messageCount)),
          lastMessagePreview: safePreview,
          updatedAt: new Date(),
        },
      })
      .returning();

    const safeSources = (params.assistantMessage.sources ?? [])
      .slice(0, 10)
      .map((s) => ({
        title: String(s.title || s.url).slice(0, 200),
        url: String(s.url).slice(0, 500),
      }));

    await db
      .insert(messages)
      .values([
        {
          externalId: params.userMessage.id,
          conversationId: conv.id,
          userId: userRow.id,
          role: 'user',
          text: params.userMessage.text.slice(0, 8000) || '...',
          animation: params.userMessage.animation.slice(0, 40),
          emotion: params.userMessage.emotion.slice(0, 40),
          usedSearch: false,
          sourcesJson: [],
        },
        {
          externalId: params.assistantMessage.id,
          conversationId: conv.id,
          userId: userRow.id,
          role: 'assistant',
          text: params.assistantMessage.text.slice(0, 8000) || '...',
          animation: params.assistantMessage.animation.slice(0, 40),
          emotion: params.assistantMessage.emotion.slice(0, 40),
          usedSearch: Boolean(params.assistantMessage.usedSearch),
          sourcesJson: safeSources,
        },
      ])
      .onConflictDoNothing();
  } catch (error) {
    console.error('Database conversation exchange upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteConversationSql(uid: string, conversationExternalId: string) {
  try {
    const userRow = await getUserPreferencesSql(uid);
    if (!userRow) return;
    await db
      .delete(conversations)
      .where(
        and(
          eq(conversations.userId, userRow.id),
          eq(conversations.externalId, conversationExternalId)
        )
      );
  } catch (error) {
    console.error('Database delete conversation failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function clearAllConversationsSql(uid: string) {
  try {
    const userRow = await getUserPreferencesSql(uid);
    if (!userRow) return;
    await db.delete(conversations).where(eq(conversations.userId, userRow.id));
  } catch (error) {
    console.error('Database clear conversations failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listUserMemoriesSql(uid: string): Promise<UserMemoryFact[]> {
  try {
    const rows = await db
      .select({
        id: userMemories.id,
        category: userMemories.category,
        factKey: userMemories.factKey,
        factValue: userMemories.factValue,
        isPermitted: userMemories.isPermitted,
        updatedAt: userMemories.updatedAt,
      })
      .from(userMemories)
      .innerJoin(users, eq(userMemories.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(userMemories.updatedAt))
      .limit(60);

    return rows.map((r) => ({
      id: r.id,
      category: r.category,
      factKey: r.factKey,
      factValue: r.factValue,
      isPermitted: r.isPermitted,
      updatedAt: r.updatedAt.getTime(),
    }));
  } catch (error) {
    console.error('Database list memories failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function saveUserMemoryFactSql(params: {
  uid: string;
  email: string;
  displayName?: string;
  category: string;
  factKey: string;
  factValue: string;
  isPermitted?: boolean;
}): Promise<UserMemoryFact | null> {
  if (
    containsSensitivePersonalData(params.factValue) ||
    containsSensitivePersonalData(params.factKey)
  ) {
    return null;
  }

  try {
    const userRow = await getOrCreateSqlUser(params.uid, params.email, params.displayName);
    if (!userRow.saveMemory) return null;

    const cleanKey = params.factKey.trim().slice(0, 80);
    const cleanVal = params.factValue.trim().slice(0, 400);
    if (!cleanKey || !cleanVal) return null;

    const [saved] = await db
      .insert(userMemories)
      .values({
        userId: userRow.id,
        category: params.category.slice(0, 40) || 'preference',
        factKey: cleanKey,
        factValue: cleanVal,
        isPermitted: params.isPermitted ?? true,
      })
      .onConflictDoUpdate({
        target: [userMemories.userId, userMemories.factKey],
        set: {
          category: params.category.slice(0, 40) || 'preference',
          factValue: cleanVal,
          isPermitted: params.isPermitted ?? true,
          updatedAt: new Date(),
        },
      })
      .returning();

    return {
      id: saved.id,
      category: saved.category,
      factKey: saved.factKey,
      factValue: saved.factValue,
      isPermitted: saved.isPermitted,
      updatedAt: saved.updatedAt.getTime(),
    };
  } catch (error) {
    console.error('Database save memory failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteUserMemorySql(uid: string, memoryId: number) {
  try {
    const userRow = await getUserPreferencesSql(uid);
    if (!userRow) return;
    await db
      .delete(userMemories)
      .where(and(eq(userMemories.id, memoryId), eq(userMemories.userId, userRow.id)));
  } catch (error) {
    console.error('Database delete memory failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listKnowledgeEntriesSql(
  uid: string,
  searchQuery?: string
): Promise<KnowledgeEntryItem[]> {
  try {
    const userRow = await getUserPreferencesSql(uid);
    if (!userRow) return [];

    const terms = searchQuery ? extractSearchTerms(searchQuery) : [];
    const whereClause =
      terms.length > 0
        ? and(
            eq(knowledgeEntries.userId, userRow.id),
            or(
              ...terms.flatMap((t) => [
                ilike(knowledgeEntries.topic, `%${t}%`),
                ilike(knowledgeEntries.title, `%${t}%`),
                ilike(knowledgeEntries.keywords, `%${t}%`),
                ilike(knowledgeEntries.content, `%${t}%`),
              ])
            )
          )
        : eq(knowledgeEntries.userId, userRow.id);

    const rows = await db
      .select()
      .from(knowledgeEntries)
      .where(whereClause)
      .orderBy(desc(knowledgeEntries.updatedAt))
      .limit(40);

    return rows.map((r) => ({
      id: r.id,
      topic: r.topic,
      title: r.title,
      content: r.content,
      keywords: r.keywords,
      sourceUrl: r.sourceUrl || undefined,
      confidence: r.confidence,
      accessCount: r.accessCount,
      updatedAt: r.updatedAt.getTime(),
    }));
  } catch (error) {
    console.error('Database knowledge list failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function saveKnowledgeEntrySql(params: {
  uid: string;
  email: string;
  displayName?: string;
  topic: string;
  title: string;
  content: string;
  keywords?: string;
  sourceUrl?: string;
  confidence?: number;
}): Promise<KnowledgeEntryItem | null> {
  if (
    containsSensitivePersonalData(params.content) ||
    containsSensitivePersonalData(params.title)
  ) {
    return null;
  }

  try {
    const userRow = await getOrCreateSqlUser(params.uid, params.email, params.displayName);
    if (!userRow.saveMemory) return null;

    const cleanTitle = params.title.trim().slice(0, 160);
    const cleanContent = params.content.trim().slice(0, 2000);
    const cleanTopic = (params.topic || 'عام').trim().slice(0, 80);
    if (!cleanTitle || !cleanContent) return null;

    const [created] = await db
      .insert(knowledgeEntries)
      .values({
        userId: userRow.id,
        topic: cleanTopic,
        title: cleanTitle,
        content: cleanContent,
        keywords: (params.keywords || '').trim().slice(0, 250),
        sourceUrl: (params.sourceUrl || '').trim().slice(0, 500),
        confidence: Math.min(100, Math.max(10, Math.round(params.confidence ?? 85))),
      })
      .returning();

    return {
      id: created.id,
      topic: created.topic,
      title: created.title,
      content: created.content,
      keywords: created.keywords,
      sourceUrl: created.sourceUrl || undefined,
      confidence: created.confidence,
      accessCount: created.accessCount,
      updatedAt: created.updatedAt.getTime(),
    };
  } catch (error) {
    console.error('Database knowledge save failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function deleteKnowledgeEntrySql(uid: string, entryId: number) {
  try {
    const userRow = await getUserPreferencesSql(uid);
    if (!userRow) return;
    await db
      .delete(knowledgeEntries)
      .where(
        and(eq(knowledgeEntries.id, entryId), eq(knowledgeEntries.userId, userRow.id))
      );
  } catch (error) {
    console.error('Database knowledge delete failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function listSearchLogsSql(uid: string): Promise<SearchLogItem[]> {
  try {
    const rows = await db
      .select({
        id: searchLogs.id,
        queryText: searchLogs.queryText,
        summary: searchLogs.summary,
        sourcesJson: searchLogs.sourcesJson,
        hitCount: searchLogs.hitCount,
        lastUsedAt: searchLogs.lastUsedAt,
      })
      .from(searchLogs)
      .innerJoin(users, eq(searchLogs.userId, users.id))
      .where(eq(users.uid, uid))
      .orderBy(desc(searchLogs.lastUsedAt))
      .limit(30);

    return rows.map((r) => ({
      id: r.id,
      queryText: r.queryText,
      summary: r.summary,
      sources: Array.isArray(r.sourcesJson) ? r.sourcesJson : [],
      hitCount: r.hitCount,
      lastUsedAt: r.lastUsedAt.getTime(),
    }));
  } catch (error) {
    console.error('Database search logs list failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

export async function recordSearchLogSql(params: {
  uid: string;
  email: string;
  displayName?: string;
  queryText: string;
  summary: string;
  sources: SearchSource[];
}): Promise<void> {
  if (containsSensitivePersonalData(params.queryText)) return;
  try {
    const userRow = await getOrCreateSqlUser(params.uid, params.email, params.displayName);
    if (!userRow.saveMemory) return;

    const normalized = normalizeSearchQuery(params.queryText);
    if (!normalized) return;

    const existing = await db
      .select()
      .from(searchLogs)
      .where(
        and(
          eq(searchLogs.userId, userRow.id),
          eq(searchLogs.queryNormalized, normalized)
        )
      )
      .limit(1);

    const safeSources = params.sources.slice(0, 8).map((s) => ({
      title: String(s.title || s.url).slice(0, 200),
      url: String(s.url).slice(0, 500),
    }));

    if (existing[0]) {
      await db
        .update(searchLogs)
        .set({
          summary: params.summary.trim().slice(0, 900) || existing[0].summary,
          sourcesJson: safeSources.length > 0 ? safeSources : existing[0].sourcesJson,
          hitCount: existing[0].hitCount + 1,
          lastUsedAt: new Date(),
        })
        .where(eq(searchLogs.id, existing[0].id));
    } else {
      await db.insert(searchLogs).values({
        userId: userRow.id,
        queryText: params.queryText.trim().slice(0, 300),
        queryNormalized: normalized,
        summary: params.summary.trim().slice(0, 900),
        sourcesJson: safeSources,
      });
    }
  } catch (error) {
    console.error('Database search log upsert failed:', error);
  }
}

export async function buildBrainContextForUser(params: {
  uid: string;
  queryText: string;
  conversationId?: string;
}): Promise<{
  memoryBlock: string;
  knowledgeBlock: string;
  activeContextBlock: string;
  saveMemory: boolean;
}> {
  try {
    const userRow = await getUserPreferencesSql(params.uid);
    if (!userRow) {
      return {
        memoryBlock: '',
        knowledgeBlock: '',
        activeContextBlock: '',
        saveMemory: true,
      };
    }

    const terms = extractSearchTerms(params.queryText);

    const [memoriesRows, knowledgeRows, activeConvRows] = await Promise.all([
      db
        .select({
          category: userMemories.category,
          factKey: userMemories.factKey,
          factValue: userMemories.factValue,
        })
        .from(userMemories)
        .where(
          and(eq(userMemories.userId, userRow.id), eq(userMemories.isPermitted, true))
        )
        .orderBy(desc(userMemories.updatedAt))
        .limit(12),

      terms.length > 0
        ? db
            .select()
            .from(knowledgeEntries)
            .where(
              and(
                eq(knowledgeEntries.userId, userRow.id),
                or(
                  ...terms.flatMap((t) => [
                    ilike(knowledgeEntries.topic, `%${t}%`),
                    ilike(knowledgeEntries.title, `%${t}%`),
                    ilike(knowledgeEntries.keywords, `%${t}%`),
                    ilike(knowledgeEntries.content, `%${t}%`),
                  ])
                )
              )
            )
            .orderBy(desc(knowledgeEntries.confidence), desc(knowledgeEntries.updatedAt))
            .limit(5)
        : db
            .select()
            .from(knowledgeEntries)
            .where(eq(knowledgeEntries.userId, userRow.id))
            .orderBy(desc(knowledgeEntries.accessCount), desc(knowledgeEntries.updatedAt))
            .limit(4),

      params.conversationId
        ? db
            .select({
              topic: conversations.topic,
              activeContext: conversations.activeContext,
            })
            .from(conversations)
            .where(
              and(
                eq(conversations.userId, userRow.id),
                eq(conversations.externalId, params.conversationId)
              )
            )
            .limit(1)
        : Promise.resolve([]),
    ]);

    if (knowledgeRows.length > 0) {
      const ids = knowledgeRows.map((k) => k.id);
      await db
        .update(knowledgeEntries)
        .set({ accessCount: sql`${knowledgeEntries.accessCount} + 1` })
        .where(
          and(
            eq(knowledgeEntries.userId, userRow.id),
            or(...ids.map((id) => eq(knowledgeEntries.id, id)))
          )
        )
        .catch(() => {});
    }

    const memoryBlock =
      memoriesRows.length > 0
        ? `User-permitted personal memory:\n${memoriesRows
            .map((m) => `- [${m.category}] ${m.factValue}`)
            .join('\n')}`
        : '';

    const knowledgeBlock =
      knowledgeRows.length > 0
        ? `Relevant saved knowledge & references:\n${knowledgeRows
            .map((k) => `- (${k.topic}) ${k.title}: ${k.content.slice(0, 260)}`)
            .join('\n')}`
        : '';

    const activeConv = activeConvRows[0];
    const activeContextBlock = activeConv?.activeContext
      ? `Active topic: ${activeConv.topic || 'general'}. ${activeConv.activeContext}`
      : '';

    return {
      memoryBlock,
      knowledgeBlock,
      activeContextBlock,
      saveMemory: userRow.saveMemory,
    };
  } catch (error) {
    console.error('Database brain context load failed:', error);
    return {
      memoryBlock: '',
      knowledgeBlock: '',
      activeContextBlock: '',
      saveMemory: true,
    };
  }
}
