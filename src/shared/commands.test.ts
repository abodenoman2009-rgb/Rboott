import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseDialectSwitchCommand,
  parseMovementCommand,
  shouldTriggerWebSearch,
} from './commands';

test('parseMovementCommand triggers exact Arabic and English movement commands', () => {
  assert.equal(parseMovementCommand('امشِ').animation, 'walking');
  assert.equal(parseMovementCommand('اركض').animation, 'running');
  assert.equal(parseMovementCommand('ارقص').animation, 'dancing');
  assert.equal(parseMovementCommand('اجلس').animation, 'sitting');
  assert.equal(parseMovementCommand('قف').animation, 'standing');
  assert.equal(parseMovementCommand('تعال').moveTarget?.z, 1.15);
  assert.equal(parseMovementCommand('لوح بيدك').animation, 'waving');
  assert.equal(parseMovementCommand('اضحك').animation, 'laughing');
  assert.equal(parseMovementCommand('نم').animation, 'sleeping');
  assert.equal(parseMovementCommand('استيقظ').animation, 'standing');
  assert.equal(parseMovementCommand('dance').animation, 'dancing');
});

test('parseMovementCommand never confuses questions with movement commands', () => {
  assert.equal(parseMovementCommand('لماذا يمشي الإنسان على قدمين؟').isCommand, false);
  assert.equal(parseMovementCommand('كيف أستطيع أن أرقص جيداً؟').isCommand, false);
  assert.equal(parseMovementCommand('what does walk mean?').isCommand, false);
  assert.equal(parseMovementCommand('اشرح لي معنى الذكاء الاصطناعي').isCommand, false);
});

test('parseDialectSwitchCommand detects Yemeni and Arab dialects', () => {
  assert.equal(parseDialectSwitchCommand('تكلم باللهجة الصنعانية'), 'yemeni_sanaani');
  assert.equal(parseDialectSwitchCommand('تحدث بالعدني'), 'yemeni_adeni');
  assert.equal(parseDialectSwitchCommand('تكلم باللهجة التعزية'), 'yemeni_taizi');
  assert.equal(parseDialectSwitchCommand('تكلم مصري'), 'egyptian');
  assert.equal(parseDialectSwitchCommand('تكلم باللهجة السعودية'), 'saudi');
  assert.equal(parseDialectSwitchCommand('مرحبا كيف حالك'), null);
});

test('shouldTriggerWebSearch detects search intent accurately', () => {
  assert.equal(shouldTriggerWebSearch('ابحث عن أسعار الذهب اليوم'), true);
  assert.equal(shouldTriggerWebSearch('latest AI news today'), true);
  assert.equal(shouldTriggerWebSearch('احكِ لي قصة قصيرة'), false);
});
