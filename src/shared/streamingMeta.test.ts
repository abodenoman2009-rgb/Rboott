import test from 'node:test';
import assert from 'node:assert/strict';
import { createMetaTagStripper, extractSpeakablePhrase } from './streamingMeta';

test('createMetaTagStripper strips split ROBO_META tags cleanly without leaking brackets', () => {
  const stripper = createMetaTagStripper();
  let visible = '';
  const chunks = [
    'أهلاً يا صديقي! ',
    'الجو اليوم مشمس وجميل.\n[ROBO_',
    'META:{"animation":"happy","emotion":"happy"}]',
  ];
  for (const c of chunks) {
    visible += stripper.push(c);
  }
  const done = stripper.finish();
  visible += done.remainder;

  assert.equal(visible.trim(), 'أهلاً يا صديقي! الجو اليوم مشمس وجميل.');
  assert.equal(done.meta.animation, 'happy');
  assert.equal(done.meta.emotion, 'happy');
});

test('createMetaTagStripper preserves normal brackets that are not ROBO_META', () => {
  const stripper = createMetaTagStripper();
  let visible = '';
  visible += stripper.push('مثال [تجريبي] ');
  visible += stripper.push('لتوضيح الفكرة.');
  const done = stripper.finish();
  visible += done.remainder;

  assert.equal(visible, 'مثال [تجريبي] لتوضيح الفكرة.');
  assert.equal(done.meta.animation, 'talking');
});

test('extractSpeakablePhrase splits at natural sentence endings for low-latency TTS', () => {
  const first = extractSpeakablePhrase('أهلاً بك يا صديقي العزيز! كيف حالك اليوم', false);
  assert.equal(first.phrase, 'أهلاً بك يا صديقي العزيز!');
  assert.equal(first.rest, 'كيف حالك اليوم');

  const tooShort = extractSpeakablePhrase('أهلاً!', false);
  assert.equal(tooShort.phrase, null);

  const finalFlush = extractSpeakablePhrase('تمام والحمد لله', true);
  assert.equal(finalFlush.phrase, 'تمام والحمد لله');
  assert.equal(finalFlush.rest, '');
});
