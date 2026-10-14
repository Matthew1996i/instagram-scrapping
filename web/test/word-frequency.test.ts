import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wordFrequency } from '../src/shared/word-frequency';
test('cloud counts accents together and excludes URLs, mentions and common words', () => {
  const result = wordFrequency([{ text: 'Você quer informação e informacao? @usuario https://example.com preço preço' }]);
  assert.deepEqual(result, [{ word: 'informação', count: 2 }, { word: 'preço', count: 2 }, { word: 'quer', count: 1 }]);
});
