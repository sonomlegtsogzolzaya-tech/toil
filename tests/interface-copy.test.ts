import test from 'node:test';
import assert from 'node:assert/strict';
import { en, mn } from '../packages/design-system/i18n.js';

test('English evidence-panel copy covers every Mongolian key without untranslated Cyrillic', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(mn).sort());
  for (const [key, value] of Object.entries(en)) {
    assert.equal(/[А-Яа-яӨөҮү]/.test(value), false, `English copy is missing for ${key}`);
    assert.ok(value.trim().length > 0, key);
  }
});
