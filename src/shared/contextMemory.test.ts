import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAdaptiveContextPayload } from './contextMemory';

test('buildAdaptiveContextPayload keeps recent messages and summarizes older ones', () => {
  const msgs = Array.from({ length: 12 }, (_, i) => ({
    role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
    text: `Message number ${i + 1} with useful discussion topic`,
  }));

  const slowCtx = buildAdaptiveContextPayload(msgs, 'slow');
  assert.equal(slowCtx.history.length, 4);
  assert.equal(slowCtx.history[0].text, 'Message number 9 with useful discussion topic');
  assert.ok(slowCtx.contextSummary.includes('Earlier user topics:'));
  assert.ok(slowCtx.contextSummary.includes('Previous assistant point:'));

  const fastCtx = buildAdaptiveContextPayload(msgs, 'fast');
  assert.equal(fastCtx.history.length, 10);
});

test('buildAdaptiveContextPayload returns empty summary for short conversations', () => {
  const shortMsgs = [
    { role: 'user' as const, text: 'مرحبا' },
    { role: 'assistant' as const, text: 'أهلاً بك!' },
  ];
  const ctx = buildAdaptiveContextPayload(shortMsgs, 'fast');
  assert.equal(ctx.history.length, 2);
  assert.equal(ctx.contextSummary, '');
});
