import { relations } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { SearchSource, UserSettings } from '../shared/types.ts';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name').notNull().default('Robo Friend'),
  saveMemory: boolean('save_memory').notNull().default(true),
  voiceId: text('voice_id').notNull().default('young_man'),
  speechRate: real('speech_rate').notNull().default(1.0),
  speechPitch: real('speech_pitch').notNull().default(1.0),
  language: text('language').notNull().default('auto'),
  dialect: text('dialect').notNull().default('auto'),
  persona: text('persona').notNull().default('kid'),
  settingsJson: jsonb('settings_json').$type<UserSettings | null>().default(null),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const conversations = pgTable(
  'conversations',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    title: text('title').notNull(),
    topic: text('topic').notNull().default(''),
    activeContext: text('active_context').notNull().default(''),
    dialect: text('dialect').notNull().default('auto'),
    language: text('language').notNull().default('auto'),
    messageCount: integer('message_count').notNull().default(0),
    lastMessagePreview: text('last_message_preview').notNull().default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('conversations_user_ext_idx').on(table.userId, table.externalId),
    index('conversations_user_updated_idx').on(table.userId, table.updatedAt),
  ]
);

export const messages = pgTable(
  'messages',
  {
    id: serial('id').primaryKey(),
    externalId: text('external_id').notNull(),
    conversationId: integer('conversation_id')
      .references(() => conversations.id, { onDelete: 'cascade' })
      .notNull(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    role: text('role').notNull(),
    text: text('text').notNull(),
    animation: text('animation').notNull().default('idle'),
    emotion: text('emotion').notNull().default('neutral'),
    usedSearch: boolean('used_search').notNull().default(false),
    sourcesJson: jsonb('sources_json').$type<SearchSource[]>().notNull().default([]),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('messages_conv_ext_idx').on(table.conversationId, table.externalId),
    index('messages_conv_created_idx').on(table.conversationId, table.createdAt),
    index('messages_user_idx').on(table.userId),
  ]
);

export const userMemories = pgTable(
  'user_memories',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    category: text('category').notNull().default('preference'),
    factKey: text('fact_key').notNull(),
    factValue: text('fact_value').notNull(),
    isPermitted: boolean('is_permitted').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('user_memories_user_key_idx').on(table.userId, table.factKey),
    index('user_memories_user_cat_idx').on(table.userId, table.category),
  ]
);

export const knowledgeEntries = pgTable(
  'knowledge_entries',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    topic: text('topic').notNull(),
    title: text('title').notNull(),
    content: text('content').notNull(),
    keywords: text('keywords').notNull().default(''),
    sourceUrl: text('source_url').notNull().default(''),
    confidence: integer('confidence').notNull().default(85),
    accessCount: integer('access_count').notNull().default(0),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('knowledge_user_topic_idx').on(table.userId, table.topic),
    index('knowledge_user_updated_idx').on(table.userId, table.updatedAt),
  ]
);

export const searchLogs = pgTable(
  'search_logs',
  {
    id: serial('id').primaryKey(),
    userId: integer('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    queryText: text('query_text').notNull(),
    queryNormalized: text('query_normalized').notNull(),
    summary: text('summary').notNull().default(''),
    sourcesJson: jsonb('sources_json').$type<SearchSource[]>().notNull().default([]),
    hitCount: integer('hit_count').notNull().default(1),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    lastUsedAt: timestamp('last_used_at').defaultNow().notNull(),
  },
  (table) => [
    index('search_logs_user_norm_idx').on(table.userId, table.queryNormalized),
    index('search_logs_user_last_idx').on(table.userId, table.lastUsedAt),
  ]
);

export const usersRelations = relations(users, ({ many }) => ({
  conversations: many(conversations),
  memories: many(userMemories),
  knowledge: many(knowledgeEntries),
  searchLogs: many(searchLogs),
}));

export const conversationsRelations = relations(conversations, ({ one, many }) => ({
  user: one(users, {
    fields: [conversations.userId],
    references: [users.id],
  }),
  messages: many(messages),
}));

export const messagesRelations = relations(messages, ({ one }) => ({
  conversation: one(conversations, {
    fields: [messages.conversationId],
    references: [conversations.id],
  }),
  user: one(users, {
    fields: [messages.userId],
    references: [users.id],
  }),
}));

export const userMemoriesRelations = relations(userMemories, ({ one }) => ({
  user: one(users, {
    fields: [userMemories.userId],
    references: [users.id],
  }),
}));

export const knowledgeEntriesRelations = relations(knowledgeEntries, ({ one }) => ({
  user: one(users, {
    fields: [knowledgeEntries.userId],
    references: [users.id],
  }),
}));

export const searchLogsRelations = relations(searchLogs, ({ one }) => ({
  user: one(users, {
    fields: [searchLogs.userId],
    references: [users.id],
  }),
}));
