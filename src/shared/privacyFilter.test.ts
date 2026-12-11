import test from 'node:test';
import assert from 'node:assert/strict';
import {
  containsSensitivePersonalData,
  extractSafeMemoryCandidate,
} from './privacyFilter.ts';

test('containsSensitivePersonalData blocks passwords, API keys, JWTs, and card numbers', () => {
  assert.equal(containsSensitivePersonalData('كلمة السر هي 123456'), true);
  assert.equal(containsSensitivePersonalData('password: mySecretPass'), true);
  assert.equal(containsSensitivePersonalData('AIzaSyDummyKeyValue123456789012345'), true);
  assert.equal(containsSensitivePersonalData('4532 1234 5678 9012'), true);
  assert.equal(containsSensitivePersonalData('أحب البرمجة والقهوة العدنية'), false);
});

test('extractSafeMemoryCandidate captures explicit name/preferences and rejects secrets', () => {
  const name = extractSafeMemoryCandidate('اسمي أحمد');
  assert.deepEqual(name, {
    category: 'profile',
    factKey: 'user_name',
    factValue: 'أحمد',
  });

  const pref = extractSafeMemoryCandidate('تذكر أنني أفضل الردود المختصرة باللهجة الصنعانية');
  assert.ok(pref);
  assert.equal(pref?.category, 'custom');

  const blocked = extractSafeMemoryCandidate('تذكر أن رقم البطاقة 4532123456789012');
  assert.equal(blocked, null);
});
