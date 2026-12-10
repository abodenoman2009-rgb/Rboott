import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const rulesText = fs.readFileSync('firestore.rules', 'utf8');

test('firestore.rules contains default-deny catch-all and Eight Pillars guards', () => {
  assert.match(rulesText, /rules_version\s*=\s*'2'/);
  assert.match(rulesText, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;/);
  assert.match(rulesText, /function isValidId\(id\)/);
  assert.match(rulesText, /function isValidUserProfile\(data, userId\)/);
  assert.match(rulesText, /function isValidConversation\(data, userId\)/);
  assert.match(rulesText, /function isValidMessage\(data, userId\)/);
  assert.match(rulesText, /email_verified == true/);
  assert.match(rulesText, /allow list: if false;/);
  assert.match(rulesText, /resource\.data\.ownerId == request\.auth\.uid/);
  assert.match(rulesText, /existsAfter\(/);
  assert.match(rulesText, /affectedKeys\(\)\.hasOnly\(/);
});
